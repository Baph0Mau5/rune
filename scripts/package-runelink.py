#!/usr/bin/env python3
"""Package the built Rune Link firmware for the Sigil flasher (the public web flasher and the one
in Rune both read the same manifest.json on the flasher site).

    scripts/package-runelink.py --out DIR

Takes firmware/rune-link/build/<board>/ (./build.sh all) and firmware/tdongle-bundle/out/<c5|s3>/
(./build.sh all), and writes <out>/rune-link/<id>/*.bin plus <out>/rune-link-manifest.json:

  {"version": "0.5.0", "built": "...", "boards": [
     {"id": "rune-link-t-dongle-c5", "name": "...", "chip": "esp32c5", "console": "usbjtag",
      "firmware": "rune-link", "link": "lilygo-t-dongle-c5", "hardware": ["lilygo-t-dongle-c5"],
      "bundle": false, "minFlash": 4194304, "version": "0.5.0",
      "files": [{"address": 8192, "path": "rune-link/rune-link-t-dongle-c5/bootloader.bin", ...}]}]}

sigil-sense's flasher/publish.sh adds these boards to the site's manifest. `link` is the board name
the firmware reports in its hello, `hardware` the sigil-sense board IDs of the same hardware (so a
board already on Sigil is recognised). Anything not built is left out (and listed on stderr).
"""
import argparse, hashlib, json, os, shutil, sys
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
FW = os.path.join(HERE, "..", "firmware")
MB = 1024 * 1024

# id, name, chip, Rune Link board, sigil-sense boards of the same hardware, build folder, bundle
BOARDS = [
    ("rune-link-t-dongle-c5", "Rune Link: LilyGo T-Dongle C5", "esp32c5", "lilygo-t-dongle-c5", ["lilygo-t-dongle-c5"], "rune-link/build/lilygo-t-dongle-c5", False),
    ("rune-link-t-dongle-s3", "Rune Link: LilyGo T-Dongle S3", "esp32s3", "lilygo-t-dongle-s3", ["lilygo-t-dongle-s3"], "rune-link/build/lilygo-t-dongle-s3", False),
    ("rune-link-xiao-c5", "Rune Link: Seeed XIAO ESP32-C5", "esp32c5", "xiao-esp32c5", ["xiao-c5-node"], "rune-link/build/xiao-esp32c5", False),
    ("rune-link-xiao-s3", "Rune Link: Seeed XIAO ESP32-S3", "esp32s3", "xiao-esp32s3", [], "rune-link/build/xiao-esp32s3", False),
    ("rune-link-bundle-t-dongle-c5", "Rune Link + Sigil bundle: LilyGo T-Dongle C5", "esp32c5", "lilygo-t-dongle-c5", ["lilygo-t-dongle-c5"], "tdongle-bundle/out/c5", True),
    ("rune-link-bundle-t-dongle-s3", "Rune Link + Sigil bundle: LilyGo T-Dongle S3", "esp32s3", "lilygo-t-dongle-s3", ["lilygo-t-dongle-s3"], "tdongle-bundle/out/s3", True),
]
NOTES = {
    False: "Holds your boards' Bluetooth links for Rune and raises the phone hotspot. Rune Link only.",
    True: "Rune Link and sigil-sense in one image; Rune switches the dongle between them. Starts as Rune Link. Needs 16 MB of flash.",
}


def kind_of(rel):
    if "bootloader" in rel: return "bootloader"
    if "partition" in rel: return "partition"
    if "ota_data" in rel: return "otadata"
    return "app"


def flash_args(path):
    """(flash options, [(address, relative file)]) from an idf.py or tdongle-bundle flash_args."""
    words = open(path).read().split()
    opt = lambda k: words[words.index(k) + 1]
    flash = {"mode": opt("--flash_mode"), "freq": opt("--flash_freq"), "size": opt("--flash_size")}
    pairs = [w for w in words if not w.startswith("--")][3:]          # skip the three option values
    return flash, list(zip(pairs[0::2], pairs[1::2]))


def size_bytes(s):
    return int(s[:-2]) * MB if s.upper().endswith("MB") else 4 * MB


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    version = open(os.path.join(FW, "rune-link", "VERSION")).read().strip()
    sigil = open(os.path.join(FW, "sigil-sense", "VERSION")).read().strip()

    top = os.path.join(a.out, "rune-link")
    if os.path.exists(top):
        shutil.rmtree(top)
    os.makedirs(top)
    out, missing = [], []
    for bid, name, chip, link, hardware, folder, bundle in BOARDS:
        bd = os.path.join(FW, folder)
        fa = os.path.join(bd, "flash_args")
        if not os.path.exists(fa):
            missing.append(bid)
            continue
        flash, pairs = flash_args(fa)
        os.makedirs(os.path.join(top, bid))
        files = []
        for addr, rel in pairs:
            data = open(os.path.join(bd, rel), "rb").read()
            fname = os.path.basename(rel)
            open(os.path.join(top, bid, fname), "wb").write(data)
            files.append({"address": int(addr, 16), "path": f"rune-link/{bid}/{fname}", "kind": kind_of(fname),
                          "size": len(data), "sha256": hashlib.sha256(data).hexdigest()})
        files.sort(key=lambda f: f["address"])
        out.append({"id": bid, "name": name, "chip": chip, "console": "usbjtag", "untested": False,
                    "screen": bid.startswith("rune-link-t-dongle") or bundle, "sd": False, "gps": False,
                    "role": "rune-link", "notes": NOTES[bundle],
                    "firmware": "rune-link", "link": link, "hardware": hardware, "bundle": bundle,
                    "minFlash": size_bytes(flash["size"]),
                    "version": f"{version} + sigil-sense {sigil}" if bundle else version,
                    "flash": flash, "files": files})
    man = {"version": version, "built": datetime.now(timezone.utc).isoformat(timespec="seconds"), "boards": out}
    json.dump(man, open(os.path.join(a.out, "rune-link-manifest.json"), "w"), indent=1)
    print(f"Rune Link {version}: {len(out)} boards packaged into {a.out}")
    if missing:
        print("not built, left out: " + ", ".join(missing), file=sys.stderr)
    if not out:
        sys.exit(1)


if __name__ == "__main__":
    main()
