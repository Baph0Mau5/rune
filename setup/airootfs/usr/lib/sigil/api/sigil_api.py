#!/usr/bin/env python3
"""sigil-api: control plane for the SIGIL wardriving appliance.

Wraps Kismet's REST API, runs wideband spectrum sweeps (hackrf_sweep / rtl_power),
logs a GPS track, and serves the phone web app. Plain REST + WebSocket so a native
app can be built against the same endpoints later.
"""
import asyncio
import base64
import csv
import hmac
import json
import os
import re
import shlex
import ssl
import time
from pathlib import Path

from aiohttp import ClientSession, ClientTimeout, WSMsgType, web

CONF_PATH = os.environ.get("SIGIL_CONF", "/etc/sigil/sigil.conf")
WWW = Path(os.environ.get("SIGIL_WWW", "/usr/share/sigil/www"))
KISMET_URL = os.environ.get("SIGIL_KISMET_URL", "http://127.0.0.1:2501")
KISMET_CREDS = Path(os.environ.get("SIGIL_KISMET_CREDS", "/root/.kismet/kismet_httpd.conf"))


def load_conf(path):
    conf = {}
    try:
        for line in Path(path).read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            parts = shlex.split(v, comments=True)
            conf[k.strip()] = parts[0] if parts else ""
    except FileNotFoundError:
        pass
    return conf


CONF = load_conf(CONF_PATH)
DATA = Path(CONF.get("DATA_DIR", "/var/lib/sigil"))
API_KEY = CONF.get("API_KEY", "")


# --------------------------------------------------------------------------- kismet
class Kismet:
    def __init__(self):
        self.session = None

    def _auth(self):
        creds = load_conf(KISMET_CREDS)
        token = f'{creds.get("httpd_username", "sigil")}:{creds.get("httpd_password", "")}'
        return {"Authorization": "Basic " + base64.b64encode(token.encode()).decode()}

    async def start(self):
        self.session = ClientSession(timeout=ClientTimeout(total=8))

    async def get(self, path):
        async with self.session.get(KISMET_URL + path, headers=self._auth()) as r:
            r.raise_for_status()
            return await r.json(content_type=None)

    async def post(self, path, payload=None):
        data = {"json": json.dumps(payload or {})}
        async with self.session.post(KISMET_URL + path, data=data, headers=self._auth()) as r:
            text = await r.text()
            if r.status >= 400:
                raise web.HTTPBadGateway(text=f"kismet {r.status}: {text[:300]}")
            try:
                return json.loads(text)
            except ValueError:
                return {"result": text.strip()}


KISMET = Kismet()


def k(obj, *keys, default=None):
    for key in keys:
        if not isinstance(obj, dict) or key not in obj:
            return default
        obj = obj[key]
    return obj


# --------------------------------------------------------------------------- helpers
async def run(*cmd, timeout=30):
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout)
    except asyncio.TimeoutError:
        proc.kill()
        return 124, "timeout"
    return proc.returncode, out.decode(errors="replace")


def stamp():
    return time.strftime("%Y%m%d-%H%M%S")


def safe_data_path(rel):
    p = (DATA / rel).resolve()
    if DATA.resolve() not in p.parents or p.name.startswith("."):
        raise web.HTTPForbidden()
    return p


# --------------------------------------------------------------------------- sweeps
class Sweeper:
    """Wideband power sweeps written as CSV (hackrf_sweep / rtl_power format)."""

    def __init__(self):
        self.proc = None
        self.file = None
        self.params = None
        self.started = None
        self.last_error = None

    @property
    def running(self):
        return self.proc is not None and self.proc.returncode is None

    async def start(self, device="hackrf", lo=None, hi=None, bin_hz=None, rtl_index=0):
        if self.running:
            await self.stop()
        pick = lambda v, key, dflt: int(v if v is not None else CONF.get(key, dflt))
        lo = pick(lo, "SWEEP_DEFAULT_LO_MHZ", 1)
        hi = pick(hi, "SWEEP_DEFAULT_HI_MHZ", 6000)
        bin_hz = pick(bin_hz, "SWEEP_DEFAULT_BIN_HZ", 1_000_000)
        if not 0 <= lo < hi <= 7250:
            raise web.HTTPBadRequest(text="bad frequency range")
        (DATA / "sweeps").mkdir(parents=True, exist_ok=True)
        self.file = DATA / "sweeps" / f"{stamp()}-{device}-{lo}-{hi}MHz.csv"
        if device == "hackrf":
            cmd = ["hackrf_sweep", "-f", f"{lo}:{hi}", "-w", str(max(bin_hz, 2445)), "-r", str(self.file)]
        elif device == "rtl":
            hi = min(hi, 1766)
            cmd = ["rtl_power", "-d", str(int(rtl_index)), "-f", f"{lo}M:{hi}M:{bin_hz}",
                   "-i", "5", "-g", "40", str(self.file)]
        else:
            raise web.HTTPBadRequest(text="device must be hackrf or rtl")
        self.params = {"device": device, "lo_mhz": lo, "hi_mhz": hi, "bin_hz": bin_hz}
        self.last_error = None
        self.started = time.time()
        log = open(DATA / "sweeps" / "sweep.log", "ab")
        try:
            self.proc = await asyncio.create_subprocess_exec(*cmd, stdout=log, stderr=log)
        except FileNotFoundError:
            self.proc, self.last_error = None, f"{cmd[0]} is not installed"
            raise web.HTTPBadGateway(text=self.last_error)
        finally:
            log.close()
        await asyncio.sleep(1.5)
        if not self.running:
            self.last_error = f"{cmd[0]} exited with {self.proc.returncode} (see sweeps/sweep.log)"
            raise web.HTTPBadGateway(text=self.last_error)

    async def stop(self):
        if self.running:
            self.proc.terminate()
            try:
                await asyncio.wait_for(self.proc.wait(), 5)
            except asyncio.TimeoutError:
                self.proc.kill()

    def status(self):
        return {"running": self.running, "file": self.file and self.file.name, "params": self.params,
                "started": self.started, "error": self.last_error,
                "bytes": self.file.stat().st_size if self.file and self.file.exists() else 0}

    def latest(self, max_points=600):
        """Most recent power per frequency from the tail of the CSV, decimated by max-hold."""
        if not self.file or not self.file.exists():
            return {"freqs": [], "power": []}
        size = self.file.stat().st_size
        with open(self.file, "rb") as f:
            f.seek(max(0, size - 2_000_000))
            lines = f.read().decode(errors="replace").splitlines()[1:]
        latest = {}
        for row in csv.reader(lines):
            try:
                lo, step = float(row[2]), float(row[4])
                for i, db in enumerate(row[6:]):
                    latest[lo + step * (i + 0.5)] = float(db)
            except (IndexError, ValueError):
                continue
        if not latest:
            return {"freqs": [], "power": []}
        freqs = sorted(latest)
        chunk = max(1, len(freqs) // max_points)
        out_f, out_p = [], []
        for i in range(0, len(freqs), chunk):
            group = freqs[i:i + chunk]
            out_f.append(round(group[0] / 1e6, 3))
            out_p.append(round(max(latest[g] for g in group), 1))
        return {"freqs": out_f, "power": out_p}


SWEEP = Sweeper()


# --------------------------------------------------------------------------- gps track
STATE = {"gps": None, "kismet_ok": False}


async def gps_tracker():
    track_file = None
    writer = None
    last_write = 0
    while True:
        try:
            loc = await KISMET.get("/gps/location.json")
            fix = k(loc, "kismet.common.location.fix", default=0)
            geo = k(loc, "kismet.common.location.geopoint", default=[0, 0])
            gps = {"fix": fix, "lon": geo[0], "lat": geo[1],
                   "alt": k(loc, "kismet.common.location.alt"),
                   "speed": k(loc, "kismet.common.location.speed"),
                   "time": k(loc, "kismet.common.location.time_sec")}
            STATE["gps"] = gps
            if fix >= 2 and time.time() - last_write >= 2:
                if writer is None:
                    (DATA / "tracks").mkdir(parents=True, exist_ok=True)
                    track_file = open(DATA / "tracks" / f"{stamp()}-track.csv", "a", newline="")
                    writer = csv.writer(track_file)
                    writer.writerow(["unix_time", "lat", "lon", "alt_m", "speed_kmh", "fix"])
                writer.writerow([int(time.time()), gps["lat"], gps["lon"], gps["alt"], gps["speed"], fix])
                track_file.flush()
                last_write = time.time()
        except Exception:
            STATE["gps"] = None
        await asyncio.sleep(1)


# --------------------------------------------------------------------------- status
def wifi_hw():
    out = []
    for p in sorted(Path("/sys/class/net").glob("*/phy80211")):
        dev = p.parent
        drv = dev / "device" / "driver"
        out.append({"iface": dev.name,
                    "driver": os.path.basename(os.readlink(drv)) if drv.exists() else "?",
                    "usb": "/usb" in os.path.realpath(dev / "device")})
    return out


async def collect_status():
    st = {"time": time.time(), "gps": STATE["gps"], "sweep": SWEEP.status()}
    try:
        st["storage"] = (Path("/run/sigil/storage").read_text().strip())
    except OSError:
        st["storage"] = "unknown"
    try:
        st["control_iface"] = Path("/run/sigil/control_iface").read_text().strip()
    except OSError:
        st["control_iface"] = None
    try:
        sv = os.statvfs(DATA)
        st["disk"] = {"free": sv.f_bavail * sv.f_frsize, "total": sv.f_blocks * sv.f_frsize}
    except OSError:
        st["disk"] = None
    st["wifi_hw"] = wifi_hw()
    try:                                       # companion ESP32 boards (sigil-esp daemon)
        st["companions"] = json.loads(Path("/run/sigil/esp.json").read_text())
    except (OSError, ValueError):
        st["companions"] = None
    try:
        sysst = await KISMET.get("/system/status.json")
        srcs = await KISMET.get("/datasource/all_sources.json")
        phys = await KISMET.get("/phy/all_phys.json")
        st["kismet"] = {"ok": True,
                        "devices": k(sysst, "kismet.system.devices.count"),
                        "uptime": time.time() - (k(sysst, "kismet.system.timestamp.start_sec") or time.time())}
        st["sources"] = [{
            "uuid": k(s, "kismet.datasource.uuid"),
            "name": k(s, "kismet.datasource.name"),
            "iface": k(s, "kismet.datasource.interface"),
            "type": k(s, "kismet.datasource.type_driver", "kismet.datasource.driver.type"),
            "running": bool(k(s, "kismet.datasource.running")),
            "packets": k(s, "kismet.datasource.num_packets"),
            "channel": k(s, "kismet.datasource.channel"),
            "hopping": bool(k(s, "kismet.datasource.hopping")),
            "error": k(s, "kismet.datasource.error_reason") if k(s, "kismet.datasource.error") else None,
        } for s in srcs]
        st["phys"] = [{"phy": k(p, "kismet.phy.phy_name"), "devices": k(p, "kismet.phy.device_count"),
                       "packets": k(p, "kismet.phy.packet_count")}
                      for p in phys if k(p, "kismet.phy.device_count")]
    except Exception as e:
        st["kismet"] = {"ok": False, "error": str(e)[:200]}
        st["sources"], st["phys"] = [], []
    return st


# --------------------------------------------------------------------------- routes
routes = web.RouteTableDef()

DEVICE_FIELDS = [
    ["kismet.device.base.macaddr", "mac"],
    ["kismet.device.base.commonname", "name"],
    ["kismet.device.base.phyname", "phy"],
    ["kismet.device.base.type", "type"],
    ["kismet.device.base.manuf", "manuf"],
    ["kismet.device.base.channel", "channel"],
    ["kismet.device.base.frequency", "freq"],
    ["kismet.device.base.crypt", "crypt"],
    ["kismet.device.base.first_time", "first"],
    ["kismet.device.base.last_time", "last"],
    ["kismet.device.base.packets.total", "packets"],
    ["kismet.device.base.signal/kismet.common.signal.last_signal", "signal"],
    ["kismet.device.base.signal/kismet.common.signal.max_signal", "max_signal"],
    ["kismet.device.base.location/kismet.common.location.avg_loc/kismet.common.location.geopoint", "loc"],
]


@routes.get("/api/status")
async def status(_):
    return web.json_response(await collect_status())


@routes.get("/api/devices")
async def devices(req):
    since = max(10, min(int(req.query.get("since", 300)), 86400 * 7))
    rows = await KISMET.post(f"/devices/last-time/-{since}/devices.json", {"fields": DEVICE_FIELDS})
    phy = req.query.get("phy")
    if phy:
        rows = [r for r in rows if r.get("phy") == phy]
    rows.sort(key=lambda r: r.get("last") or 0, reverse=True)
    return web.json_response(rows[: int(req.query.get("limit", 500))])


@routes.post("/api/kismet/{action:start|stop|restart}")
async def kismet_ctl(req):
    rc, out = await run("systemctl", req.match_info["action"], "sigil-kismet.service")
    return web.json_response({"rc": rc, "out": out})


@routes.post("/api/sources/{uuid}/{action:open|close}")
async def source_ctl(req):
    uuid = req.match_info["uuid"]
    if not re.fullmatch(r"[0-9A-Fa-f-]{36}", uuid):
        raise web.HTTPBadRequest()
    return web.json_response(
        await KISMET.post(f"/datasource/by-uuid/{uuid}/{req.match_info['action']}_source.cmd"))


@routes.post("/api/sources/rescan")
async def sources_rescan(_):
    rc, out = await run("/usr/lib/sigil/kismet-prep", "--sources")
    have = {s["iface"] for s in (await collect_status())["sources"]}
    added = []
    for line in out.splitlines():
        iface = line.split(":", 1)[0]
        if line and iface not in have:
            try:
                await KISMET.post("/datasource/add_source.cmd", {"definition": line})
                added.append(line)
            except web.HTTPException as e:
                added.append(f"{line} (failed: {e.text})")
    return web.json_response({"added": added})


@routes.post("/api/sweep/start")
async def sweep_start(req):
    body = await req.json() if req.can_read_body else {}
    await SWEEP.start(body.get("device", "hackrf"), body.get("lo_mhz"), body.get("hi_mhz"),
                      body.get("bin_hz"), body.get("rtl_index", 0))
    return web.json_response(SWEEP.status())


@routes.post("/api/sweep/stop")
async def sweep_stop(_):
    await SWEEP.stop()
    return web.json_response(SWEEP.status())


@routes.get("/api/sweep/latest")
async def sweep_latest(req):
    return web.json_response(SWEEP.latest(int(req.query.get("points", 600))))


@routes.post("/api/gps")
async def gps_push(req):
    """Phone pushes its own position; Kismet's 'web' GPS source receives it."""
    b = await req.json()
    payload = {"lat": float(b["lat"]), "lon": float(b["lon"])}
    if b.get("alt") is not None:
        payload["alt"] = float(b["alt"])
    if b.get("speed") is not None:
        payload["spd"] = float(b["speed"]) * 3.6  # m/s -> km/h
    return web.json_response(await KISMET.post("/gps/web/update.cmd", payload))


@routes.get("/api/logs")
async def logs(_):
    files = []
    for p in DATA.rglob("*"):
        if p.is_file() and not any(part.startswith(".") for part in p.relative_to(DATA).parts):
            s = p.stat()
            files.append({"path": str(p.relative_to(DATA)), "size": s.st_size, "mtime": s.st_mtime})
    files.sort(key=lambda f: f["mtime"], reverse=True)
    return web.json_response(files)


@routes.get("/api/logs/{path:.+}")
async def log_download(req):
    p = safe_data_path(req.match_info["path"])
    if not p.is_file():
        raise web.HTTPNotFound()
    return web.FileResponse(p, headers={"Content-Disposition": f'attachment; filename="{p.name}"'})


@routes.post("/api/export/wigle")
async def export_wigle(req):
    p = safe_data_path((await req.json())["path"])
    if p.suffix != ".kismet":
        raise web.HTTPBadRequest(text="expected a .kismet log")
    out = p.with_suffix(".wigle.csv")
    rc, msg = await run("kismetdb_to_wiglecsv", "--in", str(p), "--out", str(out), "--force", timeout=600)
    return web.json_response({"rc": rc, "out": msg[-2000:], "file": str(out.relative_to(DATA))})


@routes.post("/api/system/{action:reboot|poweroff}")
async def system_ctl(req):
    await SWEEP.stop()
    await run("systemctl", "stop", "sigil-kismet.service", timeout=40)  # flush logs cleanly
    asyncio.get_running_loop().call_later(1, lambda: os.system(f"systemctl {req.match_info['action']}"))
    return web.json_response({"ok": True})


@routes.get("/api/ws")
async def ws(req):
    sock = web.WebSocketResponse(heartbeat=20)
    await sock.prepare(req)

    async def pump():
        while not sock.closed:
            await sock.send_json(await collect_status())
            await asyncio.sleep(2)

    task = asyncio.create_task(pump())
    try:
        async for msg in sock:
            if msg.type == WSMsgType.ERROR:
                break
    finally:
        task.cancel()
    return sock


@routes.get("/")
async def index(_):
    return web.FileResponse(WWW / "index.html")


# --------------------------------------------------------------------------- app
CORS = {
    # Lets the desktop app (served from 127.0.0.1) call the device. Auth is a bearer key,
    # not cookies, so a wildcard origin grants nothing to a page that lacks the key.
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "600",
}


@web.middleware
async def cors(req, handler):
    if not req.path.startswith("/api/"):
        return await handler(req)
    if req.method == "OPTIONS":
        return web.Response(status=204, headers=CORS)
    try:
        resp = await handler(req)
    except web.HTTPException as e:
        e.headers.update(CORS)
        raise
    if not resp.prepared:  # WebSocket / file responses already sent their headers
        resp.headers.update(CORS)
    return resp


@web.middleware
async def auth(req, handler):
    if req.path.startswith("/api/") and API_KEY:
        given = req.headers.get("Authorization", "").removeprefix("Bearer ") or req.query.get("key", "")
        if not hmac.compare_digest(given, API_KEY):
            raise web.HTTPUnauthorized(text="bad or missing API key")
    return await handler(req)


async def on_startup(app):
    await KISMET.start()
    app["tracker"] = asyncio.create_task(gps_tracker())
    if CONF.get("HACKRF_AUTOSWEEP") == "yes":
        try:
            await SWEEP.start("hackrf")
        except web.HTTPException as e:
            print("autosweep failed:", e.text, flush=True)


async def on_cleanup(app):
    app["tracker"].cancel()
    await SWEEP.stop()
    await KISMET.session.close()


def make_app():
    app = web.Application(middlewares=[cors, auth])
    app.add_routes(routes)
    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)
    return app


async def main():
    runner = web.AppRunner(make_app())
    await runner.setup()
    host = os.environ.get("SIGIL_BIND", "0.0.0.0")
    await web.TCPSite(runner, host, int(CONF.get("API_HTTP_PORT", 80))).start()
    cert, key = DATA / ".tls" / "cert.pem", DATA / ".tls" / "key.pem"
    if cert.exists() and key.exists():
        ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        ctx.load_cert_chain(cert, key)
        await web.TCPSite(runner, host, int(CONF.get("API_HTTPS_PORT", 443)), ssl_context=ctx).start()
    print("sigil-api listening", flush=True)
    await asyncio.Event().wait()


if __name__ == "__main__":
    asyncio.run(main())
