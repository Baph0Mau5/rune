// Phone portal: a short-lived Wi-Fi hotspot on the dongle so a phone can send Rune a photo (Avicide:
// confirming a Flock / ALPR camera) without the computer's own Wi-Fi or any setup on it.
//
// Rune turns it on ({"c":"portal","on":true,"ssid":..,"pass":..,"title":..,"sub":..}) and off again.
// While it is on: a WPA2 access point at 192.168.4.1, a DNS server that answers every name with that
// address, and a web server with one page. The phones' "is there internet?" checks are answered
// "yes" so no captive pop-up opens (iOS's closes when the camera opens); the phone opens the page in
// its browser from Rune's second QR. The page shrinks the photo on the phone (to about 1600 px) and
// posts it; the dongle streams it to Rune over USB as base64 lines and waits for Rune's answer:
//   {"t":"portal_up","n":N,"kind":"photo"|"flag","size":S,"note":".."}
//   {"t":"portal_data","n":N,"off":O,"b":"<base64>"}   (repeated)
//   {"t":"portal_end","n":N,"len":L,"crc":C}           (CRC-32 of the bytes)
//   Rune -> {"c":"portal_ack","n":N,"ok":true|false,"msg":".."}
// Wi-Fi and Bluetooth share the radio while it runs, so board links may slow down for that minute.
//
// Second page (0.5.0), "mode":"keys" with "slots":[..]: Settings > API Keys > Add API keys in Rune.
// The phone types its upload services' keys (Rune's desktop/keys-page.html,
// built in) and posts them to /keys; the dongle hands the body to Rune unread:
//   {"t":"portal_keys","n":N,"body":"<the page's JSON>"}   Rune -> {"c":"portal_ack",..} as above
// Rune checks the page's one-time code, saves the keys in its keyring and turns the hotspot off.
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "esp_event.h"
#include "esp_heap_caps.h"
#include "esp_http_server.h"
#include "esp_netif.h"
#include "esp_wifi.h"
#include "esp_rom_crc.h"
#include "lwip/sockets.h"
#include "link.h"

#define MAX_UPLOAD (4 * 1024 * 1024)
#define MAX_KEYS 4096                    // the keys page's JSON
#define CHUNK 768                        // bytes per USB line (1 KB of base64)

static bool s_inited, s_on;
static httpd_handle_t s_http;
static TaskHandle_t s_dns_task;
static volatile bool s_dns_run;
static int s_dns_sock = -1;
static esp_netif_t *s_netif;
static char s_ssid[33], s_pass[65], s_title[64], s_sub[96];
static int s_sta;                        // phones connected
static SemaphoreHandle_t s_ack;
static volatile int s_ack_n, s_ack_ok;
static char s_ack_msg[160];
static bool s_keys;                      // mode "keys": the API keys page
static char s_slots[1800];               // its list of services, as Rune sent it (JSON). A fixed
                                         // buffer: the web server reads it while the USB task may write it.
static int s_n;                          // upload number
static SemaphoreHandle_t s_busy;         // one upload at a time

void portal_get_status(portal_status_t *out) {
    memset(out, 0, sizeof *out);
    out->on = s_on; out->sta = s_sta;
    snprintf(out->ssid, sizeof out->ssid, "%s", s_ssid);
    snprintf(out->pass, sizeof out->pass, "%s", s_pass);
}

static void report(void) {
    cJSON *o = cJSON_CreateObject();
    cJSON_AddBoolToObject(o, "on", s_on);
    if (s_on) { cJSON_AddStringToObject(o, "ssid", s_ssid); cJSON_AddStringToObject(o, "ip", "192.168.4.1"); }
    cJSON_AddNumberToObject(o, "sta", s_sta);
    cJSON_AddNumberToObject(o, "heap", (double)heap_caps_get_free_size(MALLOC_CAP_INTERNAL));
    cJSON_AddNumberToObject(o, "heap_min", (double)heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL));
    cJSON_AddNumberToObject(o, "psram", (double)heap_caps_get_free_size(MALLOC_CAP_SPIRAM));
    proto_event("portal", o);
}

// ---------- DNS: every name is us ----------

static void dns_task(void *arg) {
    uint8_t buf[512];
    while (s_dns_run) {
        struct sockaddr_in from; socklen_t fl = sizeof from;
        int n = recvfrom(s_dns_sock, buf, sizeof buf - 16, 0, (struct sockaddr *)&from, &fl);
        if (n < 12) continue;
        // Answer only plain queries with one question: copy it and append one A record.
        if ((buf[2] & 0x80) || buf[4] != 0 || buf[5] != 1) continue;
        int q = 12;
        while (q < n && buf[q]) q += buf[q] + 1;
        q += 5;                                     // zero byte, QTYPE, QCLASS
        if (q > n) continue;
        bool want_a = buf[q - 4] == 0 && buf[q - 3] == 1;
        buf[2] = 0x84; buf[3] = 0x80;               // response, authoritative, recursion available
        buf[6] = 0; buf[7] = want_a ? 1 : 0;         // answers
        buf[8] = buf[9] = buf[10] = buf[11] = 0;
        int len = q;
        if (want_a) {
            const uint8_t ans[] = { 0xC0, 0x0C, 0, 1, 0, 1, 0, 0, 0, 30, 0, 4, 192, 168, 4, 1 };
            memcpy(buf + len, ans, sizeof ans); len += sizeof ans;
        }
        sendto(s_dns_sock, buf, len, 0, (struct sockaddr *)&from, fl);
    }
    close(s_dns_sock); s_dns_sock = -1;
    s_dns_task = NULL;
    vTaskDelete(NULL);
}

// Every request the phone makes, for Rune's log: {"t":"portal_req","uri":".."}.
static void note_req(httpd_req_t *r) {
    cJSON *o = cJSON_CreateObject();
    char host[64] = "";
    httpd_req_get_hdr_value_str(r, "Host", host, sizeof host);
    cJSON_AddStringToObject(o, "host", host);
    cJSON_AddStringToObject(o, "uri", r->uri);
    proto_event("portal_req", o);
}

// ---------- the page ----------

static const char PAGE[] =
"<!DOCTYPE html><html><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
"<title>Rune</title><style>"
"body{margin:0;background:#07080b;color:#e8ffe0;font:16px ui-monospace,Menlo,monospace;min-height:100vh}"
"body:before{content:'';position:fixed;inset:0;z-index:-2;background:#07080b url(/bg.jpg) center top/cover no-repeat}"
"body:after{content:'';position:fixed;inset:0;z-index:-1;background:linear-gradient(rgba(7,8,11,.1),rgba(7,8,11,.45) 50%,rgba(7,8,11,.7))}"
"[hidden]{display:none!important}.sub,h1{text-shadow:0 1px 4px #000,0 0 2px #000}textarea{background:rgba(14,17,24,.85)!important}"
"header{background:#92fb00;color:#000;padding:10px 14px;font-weight:700;letter-spacing:2px}"
"main{padding:16px;display:flex;flex-direction:column;gap:14px}"
"h1{font-size:20px;margin:0}.sub{color:#9aa}"
"button,label.b{display:block;text-align:center;font:700 17px ui-monospace,monospace;padding:16px;border:2px solid #92fb00;background:#92fb00;color:#000;border-radius:0}"
"button.alt{background:rgba(7,8,11,.78);color:#ff246e;border-color:#ff246e}button.plain{background:#1a1f2a;color:#e8ffe0;border-color:#1a1f2a}"
"img{max-width:100%;border:2px solid #92fb00}textarea{font:15px ui-monospace,monospace;background:#0e1118;color:#e8ffe0;border:1px solid #333;padding:8px;min-height:60px}"
"label.pick{background:rgba(7,8,11,.78);color:#92fb00}#msg{min-height:22px}.ok{color:#92fb00}.bad{color:#ff246e}input{display:none}"
"</style></head><body><header>RUNE / AVICIDE</header><main>"
"<h1 id=t>Camera check</h1><div class=sub id=s></div>"
"<label class=b for=f>TAKE A PHOTO</label><input id=f type=file accept='image/*' capture=environment><label class='b pick' for=g>CHOOSE A PHOTO YOU TOOK</label><input id=g type=file accept='image/*'>"
"<img id=p hidden><textarea id=note placeholder='Note (optional): pole, direction it faces...'></textarea>"
"<button id=c hidden>CONFIRM CAMERA</button>"
"<button id=x class=alt>NO CAMERA HERE (FALSE FLAG)</button>"
"<div id=msg></div>"
"<div class=sub>If this opened in a pop-up window that closes on its own, open the page in Safari or Chrome instead: scan the second code in Rune.</div>"
"</main><script>"
"var B=null,$=function(i){return document.getElementById(i)};"
"fetch('/info').then(function(r){return r.json()}).then(function(j){if(j.title)$('t').textContent=j.title;$('s').textContent=j.sub||''}).catch(function(){});"
"function say(t,ok){var m=$('msg');m.textContent=t;m.className=ok?'ok':'bad'}"
"$('f').onchange=$('g').onchange=function(e){var f=e.target.files[0];if(!f)return;say('Shrinking the photo...',1);"
"var u=URL.createObjectURL(f),im=new Image();im.onload=function(){var s=Math.min(1,1600/Math.max(im.width,im.height)),c=document.createElement('canvas');"
"c.width=Math.round(im.width*s);c.height=Math.round(im.height*s);c.getContext('2d').drawImage(im,0,0,c.width,c.height);"
"c.toBlob(function(b){B=b;$('p').src=URL.createObjectURL(b);$('p').hidden=false;$('c').hidden=false;say('Ready: '+Math.round(b.size/1024)+' KB',1)},'image/jpeg',0.82)};im.src=u};"
"function send(path,body){say('Sending to Rune...',1);$('c').disabled=$('x').disabled=true;"
"fetch(path+'?note='+encodeURIComponent($('note').value),{method:'POST',body:body||'',headers:{'Content-Type':body?'image/jpeg':'text/plain'}})"
".then(function(r){return r.json()}).then(function(j){say(j.msg||(j.ok?'Saved':'Rune did not take it'),j.ok)})"
".catch(function(){say('Could not reach Rune. Try again.',0)}).then(function(){$('c').disabled=$('x').disabled=false})}"
"$('c').onclick=function(){if(B)send('/photo',B)};$('x').onclick=function(){send('/flag',null)};"
"</script></body></html>";

// In 1 KB pieces: one 4 KB send stalled with ~5 KB of internal RAM free (20 BLE links), so the
// iPhone's captive sheet span forever (2026-12-02). Reports how it went: {"t":"portal_page","err":..}.
static esp_err_t send_pieces(httpd_req_t *r, const char *d, size_t len) {
    esp_err_t e = ESP_OK;
    for (size_t off = 0; off < len && e == ESP_OK; off += 1024) e = httpd_resp_send_chunk(r, d + off, len - off < 1024 ? len - off : 1024);
    return e == ESP_OK ? httpd_resp_send_chunk(r, NULL, 0) : e;
}
// The API keys page (desktop/keys-page.html, built in).
extern const char keys_start[] asm("_binary_keys_page_html_start");
extern const char keys_end[] asm("_binary_keys_page_html_end");
static esp_err_t page(httpd_req_t *r) {
    httpd_resp_set_type(r, "text/html");
    httpd_resp_set_hdr(r, "Cache-Control", "no-store");
    httpd_resp_set_hdr(r, "Connection", "close");
    esp_err_t e = s_keys ? send_pieces(r, keys_start, keys_end - keys_start) : send_pieces(r, PAGE, sizeof PAGE - 1);
    cJSON *o = cJSON_CreateObject();
    cJSON_AddStringToObject(o, "err", esp_err_to_name(e));
    cJSON_AddNumberToObject(o, "heap", (double)heap_caps_get_free_size(MALLOC_CAP_INTERNAL));
    proto_event("portal_page", o);
    return e;
}
// The background picture (desktop/portal-bg.jpg, built in): the phone keeps it for a day.
extern const char bg_start[] asm("_binary_portal_bg_jpg_start");
extern const char bg_end[] asm("_binary_portal_bg_jpg_end");
static esp_err_t bg(httpd_req_t *r) {
    httpd_resp_set_type(r, "image/jpeg");
    httpd_resp_set_hdr(r, "Cache-Control", "max-age=86400");
    httpd_resp_set_hdr(r, "Connection", "close");
    return send_pieces(r, bg_start, bg_end - bg_start);
}
// The page, the phones' internet checks (answered "online"), and anything else: sent to the page.
static esp_err_t anything(httpd_req_t *r) {
    note_req(r);
    if (!strcmp(r->uri, "/") || !strncmp(r->uri, "/?", 2)) return page(r);
    // The phones' "is there internet?" checks get the answer that means yes, so no captive pop-up opens:
    // iOS's pop-up is a cut-down browser that closes when the camera or photo library opens (2026-12-02).
    // The phone stays on the network and the page is opened in Safari/Chrome (Rune shows its QR).
    if (strstr(r->uri, "hotspot-detect") || strstr(r->uri, "/library/test/success")) {
        httpd_resp_set_type(r, "text/html");
        httpd_resp_set_hdr(r, "Connection", "close");
        return httpd_resp_sendstr(r, "<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>");
    }
    if (strstr(r->uri, "generate_204") || strstr(r->uri, "gen_204")) {
        httpd_resp_set_status(r, "204 No Content");
        httpd_resp_set_hdr(r, "Connection", "close");
        return httpd_resp_send(r, NULL, 0);
    }
    if (strstr(r->uri, "connecttest.txt")) { httpd_resp_set_hdr(r, "Connection", "close"); return httpd_resp_sendstr(r, "Microsoft Connect Test"); }
    if (strstr(r->uri, "ncsi.txt")) { httpd_resp_set_hdr(r, "Connection", "close"); return httpd_resp_sendstr(r, "Microsoft NCSI"); }
    httpd_resp_set_status(r, "302 Found");
    httpd_resp_set_hdr(r, "Location", "http://192.168.4.1/");
    httpd_resp_set_hdr(r, "Connection", "close");   // captive checks: free the socket (only 4)
    return httpd_resp_send(r, "", 0);
}
static esp_err_t info(httpd_req_t *r) {
    note_req(r);
    cJSON *o = cJSON_CreateObject();
    cJSON_AddStringToObject(o, "title", s_title);
    cJSON_AddStringToObject(o, "sub", s_sub);
    if (s_keys) {
        cJSON_AddStringToObject(o, "mode", "keys");
        cJSON *sl = s_slots[0] ? cJSON_Parse(s_slots) : NULL;   // garbled mid-change: an empty list
        cJSON_AddItemToObject(o, "slots", sl ? sl : cJSON_CreateArray());
    }
    char *t = cJSON_PrintUnformatted(o); cJSON_Delete(o);
    httpd_resp_set_type(r, "application/json");
    esp_err_t e = httpd_resp_sendstr(r, t ? t : "{}");
    cJSON_free(t);
    return e;
}

static void reply(httpd_req_t *r, bool ok, const char *msg) {
    cJSON *o = cJSON_CreateObject();
    cJSON_AddBoolToObject(o, "ok", ok); cJSON_AddStringToObject(o, "msg", msg);
    char *t = cJSON_PrintUnformatted(o); cJSON_Delete(o);
    httpd_resp_set_type(r, "application/json");
    httpd_resp_sendstr(r, t ? t : "{}");
    cJSON_free(t);
}

static void note_of(httpd_req_t *r, char *out, size_t n) {
    out[0] = 0;
    char q[300];
    if (httpd_req_get_url_query_str(r, q, sizeof q) != ESP_OK) return;
    char raw[200];
    if (httpd_query_key_value(q, "note", raw, sizeof raw) != ESP_OK) return;
    // %XX and + decoding.
    size_t o = 0;
    for (size_t i = 0; raw[i] && o + 1 < n; i++) {
        if (raw[i] == '+') out[o++] = ' ';
        else if (raw[i] == '%' && raw[i + 1] && raw[i + 2]) { char h[3] = { raw[i + 1], raw[i + 2], 0 }; out[o++] = (char)strtol(h, NULL, 16); i += 2; }
        else out[o++] = raw[i];
    }
    out[o] = 0;
}

static bool wait_ack(int n, char *msg, size_t msgn) {
    for (int i = 0; i < 30; i++) {                  // up to 15 s
        if (xSemaphoreTake(s_ack, pdMS_TO_TICKS(500)) == pdTRUE && s_ack_n == n) { snprintf(msg, msgn, "%s", s_ack_msg); return s_ack_ok; }
    }
    snprintf(msg, msgn, "Rune did not answer: is it running?");
    return false;
}

static esp_err_t upload(httpd_req_t *r, const char *kind) {
    if (xSemaphoreTake(s_busy, 0) != pdTRUE) { reply(r, false, "Another upload is going: wait a moment."); return ESP_OK; }
    int n = ++s_n;
    size_t size = r->content_len;
    if (size > MAX_UPLOAD) { xSemaphoreGive(s_busy); reply(r, false, "Photo too big."); return ESP_OK; }
    char note[160]; note_of(r, note, sizeof note);
    cJSON *o = cJSON_CreateObject();
    cJSON_AddNumberToObject(o, "n", n); cJSON_AddStringToObject(o, "kind", kind);
    cJSON_AddNumberToObject(o, "size", (double)size); cJSON_AddStringToObject(o, "note", note);
    proto_event("portal_up", o);
    static uint8_t buf[CHUNK];
    size_t off = 0; uint32_t crc = 0; bool ok = true;
    while (off < size) {
        int got = httpd_req_recv(r, (char *)buf, size - off < CHUNK ? size - off : CHUNK);
        if (got == HTTPD_SOCK_ERR_TIMEOUT) continue;
        if (got <= 0) { ok = false; break; }
        crc = esp_rom_crc32_le(crc, buf, got);
        char *b = b64_encode(buf, got);
        if (!b) { ok = false; break; }
        cJSON *d = cJSON_CreateObject();
        cJSON_AddNumberToObject(d, "n", n); cJSON_AddNumberToObject(d, "off", (double)off); cJSON_AddStringToObject(d, "b", b);
        free(b);
        cJSON_AddStringToObject(d, "t", "portal_data");
        if (!proto_send_wait(d, pdMS_TO_TICKS(2000))) { ok = false; break; }
        off += got;
    }
    char msg[64];
    cJSON *e = cJSON_CreateObject();
    cJSON_AddNumberToObject(e, "n", n); cJSON_AddNumberToObject(e, "len", (double)off); cJSON_AddNumberToObject(e, "crc", (double)crc);
    cJSON_AddBoolToObject(e, "ok", ok);
    proto_event("portal_end", e);
    if (ok) ok = wait_ack(n, msg, sizeof msg); else snprintf(msg, sizeof msg, "The upload broke off: try again.");
    xSemaphoreGive(s_busy);
    reply(r, ok, msg);
    return ESP_OK;
}
static esp_err_t photo(httpd_req_t *r) { return upload(r, "photo"); }

// The keys page's Save: the body goes to Rune as it is, in one line; Rune's answer goes back.
static esp_err_t keys_post(httpd_req_t *r) {
    note_req(r);
    if (!s_keys) { reply(r, false, "Rune is not waiting for keys: press Add API keys in Rune again."); return ESP_OK; }
    size_t size = r->content_len;
    if (size == 0 || size > MAX_KEYS) { reply(r, false, "Too much to send at once."); return ESP_OK; }
    if (xSemaphoreTake(s_busy, 0) != pdTRUE) { reply(r, false, "Rune is busy: wait a moment."); return ESP_OK; }
    char *body = malloc(size + 1);
    size_t off = 0;
    while (body && off < size) {
        int got = httpd_req_recv(r, body + off, size - off);
        if (got == HTTPD_SOCK_ERR_TIMEOUT) continue;
        if (got <= 0) break;
        off += got;
    }
    char msg[160];
    bool ok = false;
    if (!body) snprintf(msg, sizeof msg, "The Rune Link is out of memory: try again.");
    else if (off < size) snprintf(msg, sizeof msg, "The keys did not all arrive: try again.");
    else {
        body[size] = 0;
        int n = ++s_n;
        cJSON *o = cJSON_CreateObject();
        cJSON_AddNumberToObject(o, "n", n); cJSON_AddStringToObject(o, "body", body);
        proto_event("portal_keys", o);
        ok = wait_ack(n, msg, sizeof msg);
    }
    if (body) { memset(body, 0, size); free(body); }  // keys: not left in RAM
    xSemaphoreGive(s_busy);
    reply(r, ok, msg);
    return ESP_OK;
}
static esp_err_t flag(httpd_req_t *r) { return upload(r, "flag"); }

// ---------- Wi-Fi ----------

// A phone joined or left. A phone that gives up mid-join (wrong password, handshake timeout) shows as
// a leave with a reason, so Rune can say why: {"t":"portal_sta","ev":"join"|"leave","reason":R}.
static void on_ip(void *arg, esp_event_base_t base, int32_t id, void *data) {
    const ip_event_ap_staipassigned_t *e = data;
    cJSON *o = cJSON_CreateObject();
    cJSON_AddStringToObject(o, "ev", "ip");
    char ip[16]; esp_ip4addr_ntoa(&e->ip, ip, sizeof ip);
    cJSON_AddStringToObject(o, "ip", ip);
    proto_event("portal_sta", o);
}
static void on_wifi(void *arg, esp_event_base_t base, int32_t id, void *data) {
    if (id != WIFI_EVENT_AP_STACONNECTED && id != WIFI_EVENT_AP_STADISCONNECTED && id != WIFI_EVENT_AP_WRONG_PASSWORD) return;
    cJSON *o = cJSON_CreateObject();
    if (id == WIFI_EVENT_AP_WRONG_PASSWORD) { cJSON_AddStringToObject(o, "ev", "badpass"); proto_event("portal_sta", o); return; }
    if (id == WIFI_EVENT_AP_STACONNECTED) { s_sta++; cJSON_AddStringToObject(o, "ev", "join"); }
    else {
        const wifi_event_ap_stadisconnected_t *d = data;
        if (s_sta > 0) s_sta--;
        cJSON_AddStringToObject(o, "ev", "leave");
        if (d) cJSON_AddNumberToObject(o, "reason", d->reason);
    }
    proto_event("portal_sta", o);
    report();
}

static void start(void) {
    if (!s_inited) {
        esp_netif_init();
        esp_event_loop_create_default();
        s_netif = esp_netif_create_default_wifi_ap();
        wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
        if (esp_wifi_init(&cfg) != ESP_OK) { proto_event("portal_err", NULL); return; }
        esp_wifi_set_storage(WIFI_STORAGE_RAM);
        esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, on_wifi, NULL);
        esp_event_handler_register(IP_EVENT, IP_EVENT_AP_STAIPASSIGNED, on_ip, NULL);

        s_ack = xSemaphoreCreateBinary();
        s_busy = xSemaphoreCreateMutex();
        s_inited = true;
    }
    wifi_config_t ap = { 0 };
    size_t sl = strnlen(s_ssid, sizeof ap.ap.ssid), pl = strnlen(s_pass, sizeof ap.ap.password - 1);
    memcpy(ap.ap.ssid, s_ssid, sl);
    ap.ap.ssid_len = sl;
    memcpy(ap.ap.password, s_pass, pl);
    ap.ap.channel = 6;                              // 2.4 GHz: every phone joins it
    ap.ap.max_connection = 2;
    ap.ap.authmode = strlen(s_pass) >= 8 ? WIFI_AUTH_WPA2_PSK : WIFI_AUTH_OPEN;
    esp_wifi_set_mode(WIFI_MODE_AP);
    esp_wifi_set_config(WIFI_IF_AP, &ap);
    if (esp_wifi_start() != ESP_OK) { proto_event("portal_err", NULL); return; }
    link_ble_quiet(true);
    s_sta = 0;
    // DNS
    s_dns_sock = socket(AF_INET, SOCK_DGRAM, 0);
    struct sockaddr_in a = { .sin_family = AF_INET, .sin_port = htons(53), .sin_addr.s_addr = htonl(INADDR_ANY) };
    struct timeval tv = { .tv_sec = 0, .tv_usec = 500000 };
    setsockopt(s_dns_sock, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
    bind(s_dns_sock, (struct sockaddr *)&a, sizeof a);
    s_dns_run = true;
    xTaskCreate(dns_task, "portal_dns", 3072, NULL, 4, &s_dns_task);
    // HTTP
    httpd_config_t hc = HTTPD_DEFAULT_CONFIG();
    hc.uri_match_fn = httpd_uri_match_wildcard;
    hc.stack_size = 6144;
    hc.max_open_sockets = 4;
    hc.lru_purge_enable = true;
    hc.recv_wait_timeout = 10;
    esp_err_t he = httpd_start(&s_http, &hc);
    if (he != ESP_OK) { cJSON *o = cJSON_CreateObject(); cJSON_AddStringToObject(o, "err", esp_err_to_name(he)); proto_event("portal_http_err", o); }
    if (he == ESP_OK) {
        const httpd_uri_t u[] = {
            { .uri = "/info", .method = HTTP_GET, .handler = info },
            { .uri = "/bg.jpg", .method = HTTP_GET, .handler = bg },
            { .uri = "/photo", .method = HTTP_POST, .handler = photo },
            { .uri = "/flag", .method = HTTP_POST, .handler = flag },
            { .uri = "/keys", .method = HTTP_POST, .handler = keys_post },
            { .uri = "/*", .method = HTTP_GET, .handler = anything },
        };
        for (size_t i = 0; i < sizeof u / sizeof u[0]; i++) httpd_register_uri_handler(s_http, &u[i]);
    }
    s_on = true;
    report();
}

static void stop(void) {
    if (!s_on) return;
    if (s_http) { httpd_stop(s_http); s_http = NULL; }
    s_dns_run = false;
    for (int i = 0; i < 20 && s_dns_task; i++) vTaskDelay(pdMS_TO_TICKS(50));
    esp_wifi_stop();
    link_ble_quiet(false);
    s_on = false; s_sta = 0;
    report();
}

void portal_cmd(const cJSON *msg) {
    const char *c = cJSON_GetStringValue(cJSON_GetObjectItem(msg, "c"));
    if (!c) return;
    if (!strcmp(c, "portal_ack")) {
        cJSON *n = cJSON_GetObjectItem(msg, "n");
        s_ack_n = cJSON_IsNumber(n) ? n->valueint : -1;
        s_ack_ok = cJSON_IsTrue(cJSON_GetObjectItem(msg, "ok"));
        const char *m = cJSON_GetStringValue(cJSON_GetObjectItem(msg, "msg"));
        snprintf(s_ack_msg, sizeof s_ack_msg, "%s", m ? m : (s_ack_ok ? "Saved in Rune." : "Rune did not take it."));
        if (s_ack) xSemaphoreGive(s_ack);
        return;
    }
    // "portal": on/off, plus what the page shows.
    const char *t = cJSON_GetStringValue(cJSON_GetObjectItem(msg, "title"));
    const char *s = cJSON_GetStringValue(cJSON_GetObjectItem(msg, "sub"));
    if (t) snprintf(s_title, sizeof s_title, "%s", t);
    if (s) snprintf(s_sub, sizeof s_sub, "%s", s);
    // Which page: "keys" (with "slots") or the photo page. Rune sends it on every change.
    const char *mode = cJSON_GetStringValue(cJSON_GetObjectItem(msg, "mode"));
    if (mode) {
        s_keys = !strcmp(mode, "keys");
        s_slots[0] = 0;
        cJSON *sl = cJSON_GetObjectItem(msg, "slots");
        char *j = s_keys && cJSON_IsArray(sl) ? cJSON_PrintUnformatted(sl) : NULL;
        if (j && strlen(j) < sizeof s_slots) memcpy(s_slots, j, strlen(j) + 1);
        cJSON_free(j);
    }
    cJSON *on = cJSON_GetObjectItem(msg, "on");
    if (cJSON_IsTrue(on)) {
        const char *id = cJSON_GetStringValue(cJSON_GetObjectItem(msg, "ssid"));
        const char *pw = cJSON_GetStringValue(cJSON_GetObjectItem(msg, "pass"));
        if (s_on && ((id && strcmp(id, s_ssid)) || (pw && strcmp(pw, s_pass)))) stop();   // a new name or password: start over
        if (id) snprintf(s_ssid, sizeof s_ssid, "%s", id);
        if (pw) snprintf(s_pass, sizeof s_pass, "%s", pw);
        if (!s_on && s_ssid[0]) start(); else report();
    } else if (cJSON_IsFalse(on)) stop();
    else report();
}
