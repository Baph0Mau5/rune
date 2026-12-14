#!/usr/bin/env python3
"""Rune's LoRa receiver on the uConsole: LoRa Tunnel's capture engine, headless.

Runs ValleyTech's LORA Tunnel engine (MIT) on the HackerGadgets AIO v2 SX1262
(LORA_TUNNEL_BOARD=uconsole-aiov2), with its position from gpsd. LoRa Tunnel
writes its own session folders (observations.jsonl, capture.sqlite3, lora.pcap)
under its data dir; this runner adds two things for Rune:

    <data dir>/rune-status.json   state, current preset, counters, GPS, nodes, messages
    <data dir>/rune-control.sock  local socket (mode 0600): send a channel message,
                                  read and change the messaging settings

Settings live in LoRa Tunnel's config (~/.config/lora-tunnel/config.json) and are
validated by LoRa Tunnel's own config module. Transmit follows the config's tx_enabled,
which Rune shows and switches (SIGINT > Mesh; off by default). Even on, nothing goes out
unless a message is sent from Rune: LoRa Tunnel's engine never transmits on its own (its
node announcement only rides along with a message), and it enforces the region power cap,
airtime budget and send interval.
"""

import argparse
import base64
import json
import os
import signal
import socket
import sys
import threading
import time
from pathlib import Path

STATUS_NAME = "rune-status.json"
CONTROL_NAME = "rune-control.sock"
# Settings Rune may change over the socket; anything else in the config is left alone.
SETTABLE = ("mode", "preset", "tx_enabled", "tx_power_dbm", "hop_limit", "node_name", "node_short",
            "meshtastic_keys", "meshcore_keys", "meshcore_hashtags", "decode_public")
# Changing these retunes the radio or the decoder, so the engine restarts.
RESTART_ON = ("mode", "preset", "meshtastic_keys", "meshcore_keys", "meshcore_hashtags", "decode_public")
AIO_STATE = Path("/run/uconsole-aio/state.json")
NODE_FIELDS = ("protocol", "id", "name", "short_name", "node_type", "hardware_name", "count", "rssi", "snr",
               "best_rssi", "first_seen", "last_seen", "profile", "best_fix", "position", "hops", "telemetry")
MAX_NODES = 300
RETRY_SECONDS = 15


def lora_rail_on():
    """None when unknown (no AIO helper), else whether the AIO LoRa rail is powered."""
    try:
        return bool(json.loads(AIO_STATE.read_text()).get("lora"))
    except (OSError, ValueError):
        return None


def atomic_write(path, data):
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, default=str, separators=(",", ":")))
    os.replace(tmp, path)


def node_summary(n):
    out = {k: n[k] for k in NODE_FIELDS if n.get(k) is not None}
    if n.get("texts"):
        out["last_text"] = n["texts"][0]
    return out


def status(engine, cfg, board, error=None):
    active = engine.active
    counters = dict(engine.counters)
    nodes = engine.node_list()
    by_protocol = {}
    for n in nodes:
        by_protocol[n["protocol"]] = by_protocol.get(n["protocol"], 0) + 1
    return {
        "v": 1, "updated": time.time(), "pid": os.getpid(),
        "state": "error" if error else engine.state, "error": error or engine.error or None,
        "board": board, "region": cfg.get("region"), "mode": cfg.get("mode"),
        "profile": active.to_dict() if active is not None else None,
        "plan": [p.label for p in engine.plan], "dwell_remaining": engine.dwell_remaining(),
        "elapsed": engine.elapsed(), "session": str(engine.directory) if engine.directory else None,
        "counters": counters, "radio": dict(getattr(engine.radio, "diagnostics", {}) or {}),
        "gps": engine.gps.snapshot(), "node_count": len(nodes), "by_protocol": by_protocol,
        "nodes": [node_summary(n) for n in nodes[:MAX_NODES]],
        "transmit": bool(cfg.get("tx_enabled")),
        "messages": [{k: m.get(k) for k in ("time", "protocol", "channel", "from", "text", "rssi", "outgoing",
                                            "status", "heard", "error")}
                     for m in list(engine.messages)],
    }


# ------------------------------------------------------------------ control socket
def channels(cfg):
    """The channels a message can go to, per protocol, with what Rune needs to manage them."""
    from lora_tunnel_zero import mesh_tx
    from lora_tunnel_zero.profiles import PRESETS
    preset = PRESETS.get(cfg.get("preset", "LONG_FAST"))
    mt = []
    if cfg.get("decode_public", True):
        mt.append({"name": preset.name if preset else "LongFast", "builtin": True, "key": "AQ=="})
    mt += [{"name": k["name"], "key": k["key"]} for k in cfg.get("meshtastic_keys", [])]
    mc = []
    if cfg.get("decode_public", True):
        mc.append({"name": "Public", "builtin": True, "key": base64.b64encode(mesh_tx.PUBLIC_MESHCORE_KEY).decode()})
    mc += [{"name": k["name"], "key": k["key"]} for k in cfg.get("meshcore_keys", [])]
    mc += [{"name": t, "hashtag": True} for t in cfg.get("meshcore_hashtags", [])]
    return {"meshtastic": mt, "meshcore": mc}


def settings(cfg, engine):
    from lora_tunnel_zero import mesh_tx, profiles
    number, name, short = engine.identity()
    power_cap, duty = mesh_tx.region_limits(cfg.get("region"))
    return {
        "region": cfg.get("region"), "mode": cfg.get("mode"), "modes": sorted(profiles.MODES),
        "preset": cfg.get("preset"), "presets": sorted(profiles.PRESETS),
        "tx_enabled": bool(cfg.get("tx_enabled")), "tx_power_dbm": cfg.get("tx_power_dbm"),
        "power_cap": power_cap, "duty": duty, "hop_limit": cfg.get("hop_limit"),
        "node_name": cfg.get("node_name"), "node_short": cfg.get("node_short"), "node_number": number,
        "shown_name": name, "shown_short": short, "decode_public": cfg.get("decode_public", True),
        "channels": channels(cfg), "airtime_used": engine.airtime_used(),
        "text_max": {"meshtastic": mesh_tx.MESHTASTIC_TEXT_MAX, "meshcore": mesh_tx.MESHCORE_TEXT_MAX},
    }


class Control:
    """One JSON request line in, one JSON reply line out, on a socket only this user can open."""

    def __init__(self, path, engine, cfg, configuration, restart):
        self.path, self.engine, self.cfg, self.configuration, self.restart = path, engine, cfg, configuration, restart
        self.lock = threading.Lock()
        try:
            path.unlink()
        except FileNotFoundError:
            pass
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        old = os.umask(0o177)
        try:
            self.sock.bind(str(path))
        finally:
            os.umask(old)
        self.sock.listen(4)
        threading.Thread(target=self._serve, daemon=True, name="control").start()

    def close(self):
        try:
            self.sock.close()
            self.path.unlink()
        except OSError:
            pass

    def _serve(self):
        while True:
            try:
                conn, _ = self.sock.accept()
            except OSError:
                return
            threading.Thread(target=self._client, args=(conn,), daemon=True).start()

    def _client(self, conn):
        with conn:
            conn.settimeout(10)
            buf = b""
            try:
                while b"\n" not in buf and len(buf) < 65536:
                    chunk = conn.recv(4096)
                    if not chunk:
                        break
                    buf += chunk
                req = json.loads(buf.split(b"\n", 1)[0] or b"{}")
                with self.lock:
                    reply = self.handle(req if isinstance(req, dict) else {})
            except Exception as exc:  # a reply, never a crash of the runner
                reply = {"ok": False, "error": str(exc) or type(exc).__name__}
            try:
                conn.sendall((json.dumps(reply, default=str) + "\n").encode())
            except OSError:
                pass

    def handle(self, req):
        from lora_tunnel_zero import mesh_tx
        cmd = req.get("cmd")
        if cmd == "settings":
            return {"ok": True, "settings": settings(self.cfg, self.engine)}
        if cmd == "send":
            protocol = req.get("protocol")
            text = req.get("text")
            if protocol not in ("meshtastic", "meshcore") or not isinstance(text, str) or not text.strip():
                return {"ok": False, "error": "Nothing to send"}
            limit = mesh_tx.MESHTASTIC_TEXT_MAX if protocol == "meshtastic" else mesh_tx.MESHCORE_TEXT_MAX
            if len(text.encode("utf-8")) > limit:
                return {"ok": False, "error": "Too long: %d bytes at most" % limit}
            try:
                msg = self.engine.send(protocol, str(req.get("channel", "")), text.strip())
            except mesh_tx.SendError as exc:
                return {"ok": False, "error": str(exc)}
            return {"ok": True, "message": {k: msg.get(k) for k in ("time", "protocol", "channel", "from", "text", "status")}}
        if cmd == "set":
            patch = req.get("patch") if isinstance(req.get("patch"), dict) else {}
            if any(k not in SETTABLE for k in patch):
                return {"ok": False, "error": "Rune can't change that setting"}
            try:
                stored = self.configuration.load()
            except self.configuration.ConfigError:
                stored = dict(self.configuration.DEFAULTS)
            merged = dict(stored, **patch)
            # A Meshtastic sender needs a node number: make one the first time a name is set.
            if not merged.get("node_number") and (merged.get("node_name") or merged.get("tx_enabled")):
                merged["node_number"] = mesh_tx.new_node_number()
            try:
                clean = self.configuration.save(merged)
            except self.configuration.ConfigError as exc:
                return {"ok": False, "error": str(exc)}
            restart = any(clean.get(k) != self.cfg.get(k) for k in RESTART_ON)
            for k in SETTABLE + ("node_number",):
                self.cfg[k] = clean[k]
            if self.engine.radio is not None and hasattr(self.engine.radio, "allow_tx"):
                self.engine.radio.allow_tx = bool(self.cfg.get("tx_enabled"))
            if restart:
                self.restart()
            return {"ok": True, "settings": settings(self.cfg, self.engine)}
        return {"ok": False, "error": "Unknown command"}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--source", required=True, help="LORA Tunnel's cardputer-zero folder (holds lora_tunnel_zero)")
    ap.add_argument("--board", default=os.environ.get("LORA_TUNNEL_BOARD", "uconsole-aiov2"))
    ap.add_argument("--interval", type=float, default=2.0, help="seconds between status writes")
    ap.add_argument("--demo", action="store_true", help="LoRa Tunnel's synthetic receiver, for testing without the radio")
    args = ap.parse_args(argv)

    os.environ["LORA_TUNNEL_BOARD"] = args.board  # read by cap.py at import
    sys.path.insert(0, str(Path(args.source).resolve()))
    os.umask(0o077)
    from lora_tunnel_zero import config as configuration
    from lora_tunnel_zero.engine import Engine
    from lora_tunnel_zero.gnss import GPS

    try:
        cfg = configuration.load()
    except configuration.ConfigError as exc:
        print("rune-lora: config problem (%s), using defaults" % exc, file=sys.stderr, flush=True)
        cfg = dict(configuration.DEFAULTS)
    cfg["backend"] = "demo" if args.demo else "cap"
    data = configuration.data_dir(cfg)
    data.mkdir(parents=True, exist_ok=True)
    status_path = data / STATUS_NAME

    # gpsd only: on the uConsole gpsd owns the GPS UART, so never open it directly.
    engine = Engine(cfg, gps=GPS(use_uart=False))
    cfg = engine.cfg  # the engine keeps its own copy: settings changes must land in that one
    engine.start_gps()

    stopping = threading.Event()
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, lambda *_: stopping.set())

    retry_at, error = 0.0, None
    # New channels or listening mode: the control thread only asks; this loop stops the engine and
    # starts it again with the new settings, so starting and stopping only ever happen on one thread.
    # (engine.send from the control thread is fine: it only queues, and the radio thread transmits.)
    want_restart = threading.Event()

    def restart():
        want_restart.set()

    control = Control(data / CONTROL_NAME, engine, cfg, configuration, restart)
    try:
        while not stopping.is_set():
            if want_restart.is_set():
                want_restart.clear()
                if engine.state not in ("idle", "error"):
                    engine.stop()
                retry_at = 0.0
            now = time.monotonic()
            if engine.state in ("idle", "error") and now >= retry_at:
                if engine.state == "error":
                    engine.stop()
                rail = lora_rail_on()
                if not cfg.get("region"):
                    error = "Choose a LoRa region in ~/.config/lora-tunnel/config.json"
                elif rail is False and not args.demo:
                    error = "The AIO LoRa rail is off: turn LORA on in the top bar"
                else:
                    try:
                        engine.start(None)
                        error = None
                        print("rune-lora: capturing on %s (%s)" % (engine.active.label, args.board), flush=True)
                    except Exception as exc:  # engine.start already recorded it
                        error = engine.error or str(exc)
                if error:
                    print("rune-lora: %s; retrying in %ds" % (error, RETRY_SECONDS), file=sys.stderr, flush=True)
                    retry_at = now + RETRY_SECONDS
            elif engine.state == "error":
                error = engine.error
            try:
                atomic_write(status_path, status(engine, cfg, args.board, error))
            except OSError as exc:
                print("rune-lora: cannot write %s: %s" % (status_path, exc), file=sys.stderr, flush=True)
            stopping.wait(args.interval)
    finally:
        control.close()
        engine.shutdown()
        try:
            final = status(engine, cfg, args.board)
            final["state"] = "stopped"
            atomic_write(status_path, final)
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
