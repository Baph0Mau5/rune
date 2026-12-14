# MochiNet and Umbravox in Rune

Notes for adding MochiNet (by 0S3NSE) and Umbravox (slickrick773's fork) to Rune. Each gets its own
tab under War Rig, in this order: Biscuit, Umbravox, MochiNet. Both act as a core for their own
nodes, so the tabs follow the Biscuit tab's layout (the core board, its nodes, and the controls the
firmware exposes).

What is below was read from the Umbravox source (github.com/slickrick773/umbravox, GPL-3.0) and, for
MochiNet, which has no public source, from the text strings in the released binaries
(0s3nse.github.io/MochiNet, manifest-mochi.json 1.0.0-alpha and manifest-mochibridge.json 0.9.0) on
2026-12-10. Nothing here was tested against hardware. The MochiNet parts in particular are a best
reading of a binary: 0S3NSE knows the firmware, so trust the source over this file.

## Umbravox in Rune mode (Sigil protocol)

Umbravox firmware 2.0 (UMBRAVOX, the dual-band ESP32-C5 wardriver by Em3ritus, a separate project from the
fork above) has a third bridge app, RUNE, next to WARDRIVEGO and BISCUIT. In it the board is a plain Sigil board.
It does not use GhostLink or the Biscuit path.

- **Over Bluetooth** it advertises as `UMBRAVOX-XXXX` (XXXX is its ID, upper case) with the Sigil service UUID, so
  `desktop/ble.js` sees a `sigil` board. The GhostLink name match is `/^Umbravox-/` and is case-sensitive, and the
  Sigil check comes first, so the two never overlap. Pairing is the passkey flow every Sigil board uses.
- **Over USB** it answers the Sigil commands on its Espressif USB serial port.
- Its `info` line has `fw` `umbravox/2.0.0`, `board` `umbravox-ws-c5-35`, `umbravox-core-xiao` or
  `umbravox-core-devkit`, `id`, `ota:false`, and `screen` and `sd` flags. Rune names the board `UMBRAVOX-<id>` when
  `fw` starts with `umbravox/` (`onLine` in `app/src/boards/link.web.ts`) and lists it on the Umbravox tab with the
  mode "Rune link".
- Nodes come as `cluster` records (`cnodes`; `node_join` and `node_lost` events). The tab's "Let nodes join" button
  sends `cluster accept`, which opens node enrollment.
- **Screenless core** (XIAO ESP32-C5 or the C5 dev kit): no screen, Rune is its only interface. A short BOOT press
  opens the pairing window and node enrollment for 2 minutes; holding BOOT for 5 seconds forgets every bonded host.
  It keeps up to 3 bonded hosts. Plugging it into USB needs no pairing.

A scan result and a board card for the same Umbravox are listed once: the tab skips a scan result when Rune has a
card for its address, or a card whose `info.id` matches the name.

## Working on Rune

Fork the repo, make a branch, and open a pull request against `main`. To run it on Linux:

```sh
cd app && npm ci && cd ../desktop && npm ci
node node_modules/electron/install.js   # only if npm skipped Electron's download (arm64)
npm run web                              # builds the app into desktop/web
./node_modules/.bin/electron .
```

Typecheck with `npx tsc --noEmit` in `app/`. There is no linter; do not run `npx expo lint`, it
rewrites package.json. Keep logs, tracks, keys and your own MAC addresses out of commits.

## Where a board plugs in

- `desktop/ble.js` finds and connects boards over BlueZ (D-Bus). A board's kind is decided from its
  advertised service UUIDs and name (see `B_SVC` and the `biscuit` checks), then the command and
  response characteristics are looked up by UUID and every response line goes to the page.
- `app/src/boards/types.ts` has the board kinds (`FoundBoard.kind`, `BoardLive.kind`).
- `app/src/biscuit/` is the model for a core tab: `fleet.ts` (commands and the manager/node state),
  `snapshot.ts` (parsing the node roster), `views.tsx` (the tab).
- `app/src/hud.tsx` lists War Rig's pages (the `rig` section, `biscuit` entry) and maps each page id
  to its view.
- Wi-Fi sightings reach the map, the logs and uploads through the same path the Biscuit `DATA:AP`
  lines take, so a new board only has to turn its lines into those sightings.
- `desktop/ghostlink.js` already speaks GhostLink: it finds boards by the GhostLink service or by an
  `Umbravox-` or `MochiBridge` name, reassembles framed notifications into lines, and turns them into
  Biscuit lines (`WD:AP` into `DATA:AP`, `WD:BT` into `DATA:BT`, `WD:CAPS` into the board info).
  Rune's wardrive commands go back out as `wdstream start` and `wdstream stop`. Other commands, such as
  MochiBridge's `nodes`, pass through as they are, and lines with no Biscuit equivalent reach the page
  unchanged (`BoardLive.ghost` keeps CAPS, PLAN, STATUS and HEALTH; `BoardLive.log` the rest). The
  Rune Link dongle path (`desktop/runelink.js`) uses the same module.
- `app/src/umbravox/views.tsx` is a working GhostLink core tab (list, connect, wardrive, CAPS and PLAN).
- `app/src/mochinet/views.tsx` is the MochiNet tab, a "Coming soon" placeholder to replace. It is
  already listed in `hud.tsx` just below Umbravox. `otherMaker()` in `app/src/biscuit/views.tsx`
  keeps MochiNet boards (`bmfr === 'MochiNet'`) off the Biscuit tab.

## GhostLink (WarDriveGo's BLE protocol)

Both MochiBridge and Umbravox (in its WarDriveGo mode) speak it. It comes from slickrick773's
ESP32Marauder PR #1671.

| Role | UUID |
|---|---|
| Service | `47686F73-7445-5350-4272-696467655376` |
| RX (write, app to board) | `0147686F-7374-4553-5042-726964675852` |
| TX (notify, board to app) | `0247686F-7374-4553-5042-726964675854` |
| CTRL | `0347686F-7374-4553-5042-72694C525443` |
| OTA (MochiBridge only) | `0447686F-7374-4553-5042-72694F544144` |

Every notification starts with a 12-byte header: `'G' 'B'`, version 1, type, status, flags, a
32-bit message id (little endian) and a 16-bit payload length (little endian), then the payload.
Lines can be split across notifications, so reassemble by message id and split on `\n`. Writes can
be a plain text line, or framed the same way with type 1 (flags bit 0 first part, bit 1 more parts).

Lines the boards send:

- `WD:CAPS fw=… chip=… bands=2g,5g ota=0 bt=0|1 gps=0 cap=0 usb=0 board_name=… link=ble` (MochiBridge
  adds `board=`, `batt=` and `chans=`)
- `WD:MODE mode=wifi`, `WD:BEGIN type=wifi interval=0 channel=auto`, `WD:PLAN chans=1,6,11,…`
- `WD:AP ts=<ms> bssid=<MAC> ssid_hex=<hex> rssi=<dBm> ch=<n> auth=<OPEN|WPA2|…> hidden=0|1`
- `WD:BT ts=<ms> mac=<MAC> type=<…> rssi=<dBm> name_hex=<hex> mfg= conn=0` (MochiBridge)
- `WD:STATUS aps=<n> scans=<n>`, `WD:HEALTH …`, `WD:LINK …`, `WD:END reason=stop`, `WD:ERR reason=…`

Commands: `wdstream start`, `wdstream start -wifi`, `wdstream start -wifi -ch 1,6,11,36` (filters
what is exported, it does not retune anything), `wdstream stop`. Umbravox also takes `iam a <name>`.
The board sends Wi-Fi only after it has been subscribed for about 3 s. Neither board sends a GPS
position: the app positions each sighting with its own fix (in Rune, `bestFix()`).

## MochiNet

MochiNet S3 (the handheld) has no link a computer can use, as far as the 1.0.0-alpha binary shows.
It has no GATT service (NimBLE is used for scanning only), and its USB serial console (115200) is a
GPIO monitor (`PIN:`, `MODULE:CC1101/NRF24`, `WATCH:ON`, `STATUS`). As the "JCMK Core" it collects
from Piglet ESP32-C5 nodes over ESP-NOW and writes WiGLE CSVs to its SD card under `/wardrive/`.
Its File Manager serves the SD card over its own access point (`MochiNet_Files`, 192.168.10.1).

MochiBridge 0.9.0 (M5StickC Plus2) is the ESP-NOW to BLE relay for the same Piglet and C5 nodes, and
it speaks GhostLink with a fleet command set on top:

`caps`, `info`, `status`, `link`, `nodes`, `stats`, `split on|off`, `reassign`, `ch`,
`scan [on|off|ble on|off]`, `threats`, `watch [add|del|list] <ssid>`, `bt on|off`, `reboot`
(plus `portal`, `theme`, `page`, `imu` for the stick's own screen).

`nodes` answers one line per node: `node <n> mac=<MAC> ch=<a>-<b> wifi=<n> ble=<n> rssi=<dBm> seen=<s>s`.
`status` answers `scanning=… mode=… nodes=… split=… mtu=… queued=… sent=… dropped=… enow_rx=… enow_drop=…`.

So a MochiNet tab that works with today's firmware would be built on MochiBridge: the bridge as the
core, `nodes` as the roster, and `split`, `reassign` and `ch` as the controls, with `WD:AP` and
`WD:BT` feeding Rune's sightings. If the S3 handheld gets a host link of its own (a GhostLink
service, or the same commands over USB serial), the tab can talk to it the same way. Importing the
S3's SD-card CSVs is a third option.

## Umbravox

Umbravox's BLE bridge runs one mode at a time, chosen on the handheld (Settings, page 3, BRIDGE APP):

- Biscuit mode advertises as `Biscuit` with the Biscuit UUIDs (service
  `4fafc201-1fb5-459e-8fcc-c5c9c331914b`), Device Information model `Biscuit DIY` and manufacturer
  `Umbravox`. It accepts `CMD:wardriveall`, `CMD:scanap`, `CMD:wardrive` (2.4 GHz),
  `CMD:wardrive5g`, `CMD:stopscan` and `TIME:SYNC:`, and answers anything else with
  `RSP:<name>:ERROR:unsupported`. It sends `DATA:AP:<ssid>,<MAC>,<ch>,<rssi>,[<auth>]`. Rune's
  Biscuit code already reads this; the manufacturer string is how to tell it from a real Biscuit,
  which matters because the Biscuit node commands do not exist here.
- WarDriveGo mode is GhostLink, advertised as `Umbravox-XXXXXX`, with `WD:CAPS fw=99.99.99`. That
  version is a compatibility sentinel, not the Umbravox release.

Either mode exports Wi-Fi access points only, and only ones seen in the last 60 s. Its XIAO C5 nodes
(ESP-NOW mesh v4) are enrolled and tuned on the handheld; neither BLE nor the USB console can manage
them. The USB console (115200) does report `BRIDGE` state, `MESHSTAT` counters, `GPS`/`GPSFIX`,
`DISCOVERY`, `DWELL`, and can dump the SD (`SDLS`, `SDCAT`, `WIGLE`).
