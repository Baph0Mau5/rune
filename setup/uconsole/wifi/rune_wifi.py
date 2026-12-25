#!/usr/bin/env python3
"""Rune's Wi-Fi capture helper: monitor mode on a USB adapter, channel hopping, beacon parsing.

Runs as root (rune-wifi@<user>.service) because monitor mode and raw sockets need it. It:
  1. picks the capture adapter: a USB Wi-Fi card with monitor mode that is NOT the network link
     (the interface carrying the default route is never touched), or --iface;
  2. tells NetworkManager to leave it alone for now, adds a monitor interface (runemon0);
  3. hops every channel the card can tune on 2.4 / 5 / 6 GHz;
  4. parses beacons and probe responses (radiotap signal + frequency; BSSID, SSID, security);
  5. streams JSON lines to Rune over a unix socket owned by the user:
       {"t":"ap","bssid":..,"ssid":..,"auth":"[WPA2-PSK-CCMP][ESS]","ch":6,"mhz":2437,"rssi":-61,"at":..}
       {"t":"status",...} every 2 s
  6. on stop, removes runemon0 and gives the card back as it was.
Receive only: it never transmits (no probes, no deauth). Standard library only.
"""

import argparse
import json
import os
import pwd
import re
import select
import signal
import socket
import struct
import subprocess
import sys
import threading
import time

MON = "runemon0"
ETH_P_ALL = 0x0003
REPORT_EVERY = 2.0   # per BSSID: strongest sighting at most this often


def sh(*args, check=False):
    r = subprocess.run(args, capture_output=True, text=True)
    if check and r.returncode:
        raise RuntimeError("%s: %s" % (" ".join(args), (r.stderr or r.stdout).strip()))
    return r


def log(*a):
    print("rune-wifi:", *a, file=sys.stderr, flush=True)


# ---------------------------------------------------------------- adapter choice

def uplink():
    try:
        for line in open("/proc/net/route").read().splitlines()[1:]:
            f = line.split()
            if len(f) > 1 and f[1] == "00000000":
                return f[0]
    except OSError:
        pass
    return None


def wifi_ifaces():
    out = []
    for name in sorted(os.listdir("/sys/class/net")):
        if os.path.exists("/sys/class/net/%s/phy80211" % name):
            phy = os.path.basename(os.path.realpath("/sys/class/net/%s/phy80211" % name))
            usb = "/usb" in os.path.realpath("/sys/class/net/%s/device" % name)
            out.append((name, phy, usb))
    return out


def phy_info(phy):
    return sh("iw", "phy", phy, "info").stdout


def can_monitor(phy):
    modes = phy_info(phy).split("Supported interface modes:")[-1].split("Band")[0]
    return "* monitor" in modes


def pick(iface_arg):
    link = uplink()
    for name, phy, usb in wifi_ifaces():
        if name == MON or name.endswith("mon"):
            continue
        if iface_arg and name != iface_arg:
            continue
        if name == link:
            if iface_arg:
                raise RuntimeError("%s carries the network connection; refusing to capture on it" % name)
            continue
        if not iface_arg and not usb:
            continue
        if can_monitor(phy):
            return name, phy
    raise RuntimeError("no USB Wi-Fi adapter with monitor mode (is the AIO USB rail on?)")


def frequencies(phy, bands):
    """Tunable frequencies from `iw phy info`, by band; disabled ones left out."""
    out = []
    for m in re.finditer(r"\*\s+(\d+)(?:\.\d+)?\s+MHz\s+\[(\d+)\](.*)", phy_info(phy)):
        mhz, rest = int(m.group(1)), m.group(3)
        if "disabled" in rest:
            continue
        band = "2.4" if mhz < 3000 else "5" if mhz < 5925 else "6"
        if band in bands:
            out.append(mhz)
    # 6 GHz: only the preferred scanning channels (PSC, every 4th) — APs beacon there.
    six = [f for f in out if f >= 5925]
    psc = [f for f in six if (f - 5950) // 5 % 16 == 5]
    return sorted(set([f for f in out if f < 5925] + (psc or six)))


# 2.4 GHz 1 / 6 / 11: most APs sit there (2026-12-24 drive: 59% of finds from 24% of the airtime).
PRIMARY = (2412, 2437, 2462)


def schedule(freqs, every):
    """Hop order: every channel once, with the next of 1 / 6 / 11 put in after each `every` others,
    so those three come round every ~3 s instead of once a cycle. every=0: plain order."""
    prim = [f for f in PRIMARY if f in freqs]
    if every <= 0 or not prim:
        return list(freqs)
    others = [f for f in freqs if f not in prim]
    out, k = list(prim), 0
    for n, f in enumerate(others, 1):
        out.append(f)
        if n % every == 0:
            out.append(prim[k % len(prim)]); k += 1
    return out


def channel(mhz):
    if mhz == 2484:
        return 14
    if 2412 <= mhz <= 2472:
        return (mhz - 2407) // 5
    if 5000 <= mhz < 5925:
        return (mhz - 5000) // 5
    if 5925 <= mhz <= 7125:
        return (mhz - 5950) // 5
    return 0


# ---------------------------------------------------------------- frame parsing

# radiotap fields in bit order: (alignment, size)
_RT = {0: (8, 8), 1: (1, 1), 2: (1, 1), 3: (2, 4), 4: (1, 2), 5: (1, 1)}


def radiotap(pkt):
    """Return (header length, dBm signal or None, MHz or None, FCS-at-end flag)."""
    if len(pkt) < 8 or pkt[0] != 0:
        return None
    rt_len = struct.unpack_from("<H", pkt, 2)[0]
    present = struct.unpack_from("<I", pkt, 4)[0]
    off = 8
    p = present
    while p & 0x80000000:                      # extended present bitmaps
        p = struct.unpack_from("<I", pkt, off)[0]
        off += 4
    sig = mhz = None
    fcs = False
    for bit in range(6):
        if not present & (1 << bit):
            continue
        align, size = _RT[bit]
        off = (off + align - 1) & ~(align - 1)
        if off + size > rt_len:
            break
        if bit == 1:
            fcs = bool(pkt[off] & 0x10)
        elif bit == 3:
            mhz = struct.unpack_from("<H", pkt, off)[0]
        elif bit == 5:
            sig = struct.unpack_from("<b", pkt, off)[0]
        off += size
    return rt_len, sig, mhz, fcs


_AKM = {1: "EAP", 2: "PSK", 3: "EAP", 4: "PSK", 5: "EAP", 6: "PSK", 8: "SAE", 9: "SAE", 12: "EAP", 13: "EAP", 18: "OWE", 24: "SAE", 25: "SAE"}
_CIPHER = {1: "WEP", 2: "TKIP", 4: "CCMP", 5: "WEP", 8: "GCMP", 9: "GCMP-256", 10: "CCMP-256"}


def _suites(body, off, count):
    out = []
    for i in range(count):
        if off + 4 > len(body):
            break
        out.append(body[off + 3])
        off += 4
    return out, off


def _rsn(ie, wpa=False):
    """(akm names, pairwise cipher names) from an RSN IE body (or WPA vendor IE after the OUI+type)."""
    try:
        off = 2                                # version
        off += 4                               # group cipher
        n = struct.unpack_from("<H", ie, off)[0]; off += 2
        pair, off = _suites(ie, off, n)
        n = struct.unpack_from("<H", ie, off)[0]; off += 2
        akm, off = _suites(ie, off, n)
    except struct.error:
        return [], []
    return [_AKM.get(a, "?") for a in akm], [_CIPHER.get(c, "?") for c in pair]


def auth_text(cap, rsn, wpa):
    """WiGLE / Android style capabilities, e.g. [WPA2-PSK-CCMP][ESS]."""
    out = []
    if wpa is not None:
        akm, pair = _rsn(wpa, True)
        for a in akm or ["?"]:
            out.append("[WPA-%s%s]" % (a, "-" + "+".join(pair) if pair else ""))
    if rsn is not None:
        akm, pair = _rsn(rsn)
        for a in akm or ["?"]:
            kind = "WPA3" if a == "SAE" else "OWE" if a == "OWE" else "WPA2"
            out.append("[OWE]" if a == "OWE" else "[%s-%s%s]" % (kind, a, "-" + "+".join(pair) if pair else ""))
    if not out and cap & 0x0010:
        out.append("[WEP]")
    if cap & 0x0001:
        out.append("[ESS]")
    return "".join(out) or "[ESS]"


def beacon(frame):
    """(bssid, ssid, auth, ie channel) for a beacon / probe response, else None."""
    if len(frame) < 36:
        return None
    fc = frame[0]
    if (fc >> 2) & 3 != 0 or (fc >> 4) not in (8, 5):
        return None
    bssid = ":".join("%02X" % b for b in frame[16:22])
    cap = struct.unpack_from("<H", frame, 34)[0]
    ssid, rsn, wpa, ch = "", None, None, 0
    off = 36
    while off + 2 <= len(frame):
        eid, ln = frame[off], frame[off + 1]
        body = frame[off + 2: off + 2 + ln]
        if len(body) < ln:
            break
        if eid == 0:
            ssid = "" if not body.strip(b"\x00") else body.decode("utf-8", "replace")
        elif eid == 3 and ln == 1:
            ch = body[0]
        elif eid == 48:
            rsn = body
        elif eid == 221 and body[:4] == b"\x00\x50\xf2\x01":
            wpa = body[4:]
        off += 2 + ln
    return bssid, ssid, auth_text(cap, rsn, wpa), ch


# ---------------------------------------------------------------- helper

class Helper:
    def __init__(self, args):
        self.args = args
        self.stop = threading.Event()
        self.clients = []
        self.lock = threading.Lock()
        self.last = {}                      # bssid -> (sent_at, best rssi in window, record)
        self.stats = dict(frames=0, beacons=0, aps=0, hop_errors=0, mhz=0)
        self.restore = []
        self.failed = False                 # stopped by an error (not a signal): exit non-zero

    # -- setup / teardown
    def setup(self):
        self.iface, self.phy = pick(self.args.iface)
        nm = sh("nmcli", "-g", "GENERAL.STATE", "device", "show", self.iface).stdout.strip()
        if nm and "unmanaged" not in nm:
            sh("nmcli", "device", "set", self.iface, "managed", "no")
            self.restore.append(("nmcli", "device", "set", self.iface, "managed", "yes"))
        # Leftover monitor interfaces on this card (Kismet keeps its <iface>mon after it stops; it
        # cannot be running now, the units conflict) would keep runemon0 from being created.
        for name, phy, _usb in wifi_ifaces():
            if phy == self.phy and name != self.iface and "type monitor" in sh("iw", "dev", name, "info").stdout:
                sh("iw", "dev", name, "del")
        was_up = "UP" in sh("ip", "-o", "link", "show", self.iface).stdout.split(">")[0]
        sh("ip", "link", "set", self.iface, "down")
        if was_up:
            self.restore.append(("ip", "link", "set", self.iface, "up"))
        sh("iw", "phy", self.phy, "interface", "add", MON, "type", "monitor", check=True)
        self.restore.insert(0, ("iw", "dev", MON, "del"))
        sh("ip", "link", "set", MON, "up", check=True)
        self.freqs = frequencies(self.phy, self.args.bands.split(","))
        if not self.freqs:
            raise RuntimeError("no tunable channels on %s" % self.phy)
        self.order = schedule(self.freqs, self.args.primary_every)
        log("capturing on %s (%s) via %s: %d channels, %d hops a cycle" % (self.iface, self.phy, MON, len(self.freqs), len(self.order)))

    def teardown(self):
        for cmd in self.restore:
            sh(*cmd)
        self.restore = []

    # -- workers
    def hop(self):
        bad = set()
        i = 0
        while not self.stop.is_set():
            mhz = self.order[i % len(self.order)]
            i += 1
            if mhz in bad:
                continue
            r = sh("iw", "dev", MON, "set", "freq", str(mhz))
            if r.returncode:
                # The card reset (combo-chip firmware): runemon0 is gone. Exit now so we restart,
                # instead of marking every channel bad one by one.
                if not os.path.exists("/sys/class/net/%s" % MON) or "No such device" in (r.stderr or ""):
                    log("monitor interface went away (adapter reset)"); self.failed = True; self.stop.set(); break
                bad.add(mhz)
                self.stats["hop_errors"] += 1
                if len(bad) == len(self.freqs):
                    log("no channel could be tuned"); self.failed = True; self.stop.set()
                continue
            self.stats["mhz"] = mhz
            # 6 GHz PSC: few APs, short beacon interval: a shorter stop there pays for 1 / 6 / 11.
            self.stop.wait((self.args.dwell_6g if mhz >= 5925 else self.args.dwell) / 1000)

    def capture(self):
        s = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.htons(ETH_P_ALL))
        s.bind((MON, 0))
        s.settimeout(0.5)
        while not self.stop.is_set():
            try:
                pkt = s.recv(4096)
            except socket.timeout:
                continue
            except OSError as e:
                log("capture stopped:", e); self.failed = True; self.stop.set(); break
            self.stats["frames"] += 1
            rt = radiotap(pkt)
            if not rt:
                continue
            rt_len, sig, mhz, fcs = rt
            frame = pkt[rt_len: len(pkt) - 4 if fcs else len(pkt)]
            b = beacon(frame)
            if not b or sig is None:
                continue
            self.stats["beacons"] += 1
            bssid, ssid, auth, ie_ch = b
            mhz = mhz or self.stats["mhz"]
            ch = ie_ch if ie_ch and mhz < 5925 else channel(mhz)
            rec = {"t": "ap", "bssid": bssid, "ssid": ssid, "auth": auth, "ch": ch, "mhz": mhz, "rssi": sig}
            now = time.time()
            prev = self.last.get(bssid)
            if prev is None:
                self.stats["aps"] += 1
            if prev is None or now - prev[0] >= REPORT_EVERY:
                best = rec if prev is None or prev[2] is None or sig >= prev[1] else prev[2]
                best = dict(best, at=now)
                self.last[bssid] = (now, -999, None)
                self.send(best)
            elif sig > prev[1]:
                self.last[bssid] = (prev[0], sig, rec)

    def send(self, obj):
        line = (json.dumps(obj, separators=(",", ":")) + "\n").encode()
        with self.lock:
            for c in list(self.clients):
                try:
                    c.sendall(line)
                except OSError:
                    self.clients.remove(c)
                    c.close()

    def serve(self):
        path = self.args.socket
        try:
            os.unlink(path)
        except FileNotFoundError:
            pass
        srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        # Created private (0600): no moment where another user could connect before the chown.
        old = os.umask(0o177)
        try:
            srv.bind(path)
        finally:
            os.umask(old)
        if self.args.owner:
            pw = pwd.getpwnam(self.args.owner)
            os.chown(path, pw.pw_uid, pw.pw_gid)
        os.chmod(path, 0o600)
        srv.listen(4)
        srv.settimeout(0.5)
        next_status = 0.0
        while not self.stop.is_set():
            try:
                c, _ = srv.accept()
                c.setblocking(True)
                c.settimeout(2)
                with self.lock:
                    self.clients.append(c)
            except socket.timeout:
                pass
            if time.time() >= next_status:
                next_status = time.time() + 2
                self.send(dict(t="status", iface=self.iface, phy=self.phy, mon=MON, ch=channel(self.stats["mhz"]),
                               channels=len(self.freqs), dwell_ms=self.args.dwell, **self.stats))
        srv.close()
        try:
            os.unlink(path)
        except OSError:
            pass


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--iface", help="capture interface (default: the USB adapter that is not the network link)")
    ap.add_argument("--bands", default="2.4,5,6")
    ap.add_argument("--dwell", type=int, default=200, help="ms per channel")
    ap.add_argument("--dwell-6g", type=int, default=120, help="ms per 6 GHz channel")
    ap.add_argument("--primary-every", type=int, default=4, help="visit 2.4 GHz 1/6/11 after this many other channels (0: off)")
    ap.add_argument("--socket", default="/run/rune-wifi/wifi.sock")
    ap.add_argument("--owner", help="user that may read the socket")
    args = ap.parse_args()
    h = Helper(args)
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, lambda *_: h.stop.set())
    try:
        h.setup()
        threads = [threading.Thread(target=f, daemon=True) for f in (h.hop, h.capture)]
        for t in threads:
            t.start()
        h.serve()
        for t in threads:
            t.join(2)
        if h.failed:
            return 1                            # systemd restarts us (Restart=on-failure)
    except Exception as e:
        log(str(e))
        return 1
    finally:
        h.teardown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
