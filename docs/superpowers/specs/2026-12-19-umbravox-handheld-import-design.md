# UMBRAVOX handheld in Rune: the whole node tree, and logs over Bluetooth

## Why

The owner drives with the UMBRAVOX handheld (Waveshare 3.5") plus coordinators and XIAO nodes, and wants Rune to
(1) see every node in that setup, including the ones behind a coordinator, and (2) pull the handheld's scans and logs
off its SD card over Bluetooth, without pulling the card or plugging in USB.

The owner said "just go for it": the calls below are Claude's, stated so they can be corrected.

## Today

- In RUNE bridge mode the handheld speaks the Sigil protocol (`@SIGIL {json}` lines, `technomancer/device/sigil_wire.h`,
  `rune_session.h`). Rune asks `cluster`; the reply's `list` comes from `meshcore` (nodes the handheld runs itself).
  In the three-tier mesh (handheld <- coordinators <- nodes) the coordinators and their nodes are not in it.
- Sigil's `logs` / `log N` report upload status only; no Sigil command moves file contents. UMBRAVOX answers both
  "unsupported".
- The handheld writes `/umbravox/sessions/WD-*.csv` (WiGLE CSV) and `/umbravox/captures/capture####.pcap`.
- Rune already pulls files over a Bluetooth link from a Flipper (`app/src/subghz/pull.ts`): list, then chunks keyed by
  byte offset, resume from the gap, `{name: size}` of what is already on disk. This design copies that shape.

## Goals

- The UMBRAVOX tab lists coordinators, and each node under the coordinator it reports through.
- One button imports every log that is new or has grown since the last import; progress shows; a dropped link resumes.
- Imported WiGLE CSVs show up on SIGINT > Uploads like Rune's own drives.

## Non-goals

- Deleting files on the card from Rune (the handheld's own UI does that).
- Theme packs, fonts and other SD content: only `/umbravox/sessions` and `/umbravox/captures`.
- Anything that makes UMBRAVOX transmit to targets (it stays passive; this is own-fleet BLE control only).

## Protocol additions (firmware implements, Rune consumes)

All are `@SIGIL ` lines, one JSON object each, at most `MAX_LINE` (384) bytes.

### Node tree: `cluster`

The reply gains optional fields; old Rune ignores them, so this is backwards compatible.

```
{"t":"cluster","id":"180E","role":"core",...,"nodes":5,"list":[
   {"id":"A1B2","rx":120,"age":3},                       // a node the handheld runs itself (as today)
   {"id":"C3D4","rx":80,"age":4,"via":"9F00"}],          // a node behind coordinator 9F00
 "coords":[{"id":"9F00","nodes":2,"rx":200,"age":1}]}
```

- `via`: the short id (last two MAC bytes, as `id`) of the coordinator the node reports through. Absent = direct.
- `coords`: one entry per live coordinator. `nodes` = its live node count, `rx` = records it delivered, `age` = seconds
  since it was last heard. `nodes` at the top stays the true total of nodes (direct + behind coordinators).
- If the full list does not fit one line, the firmware keeps the totals true and lists as many as fit (as today).
- `node_join` / `node_lost` events also fire for nodes behind a coordinator, and `{"t":"cluster","ev":"coord_join"|
  "coord_lost","node":"<id>"}` for coordinators. Rune asks `cluster` again on any of them.

### Files

- `files` lists the importable files, newest first:
  `{"t":"vfile","n":"sessions/WD-0012.csv","b":48211}` per file, then `{"t":"vfiles","count":2}`.
  `n` is the path under `/umbravox/` (only `sessions/` and `captures/`); `b` is the size in bytes.
  No card: `{"t":"vfiles","count":0,"err":"no card"}`.
- `file get <n> [offset]` sends the file from `offset` (default 0):
  `{"t":"vchunk","n":"sessions/WD-0012.csv","o":0,"e":192,"d":"<base64 of bytes o..e>"}` lines (at most 192 raw bytes
  each, so a line stays under 384), then `{"t":"vdone","n":"sessions/WD-0012.csv","b":48211}`.
  Errors: `{"t":"vdone","n":"...","err":"no such file"}`. The firmware paces chunks through its outbox (a full outbox
  holds the next chunk; it never drops one) and reads the card in the loop task, not the BLE host task.
- `file stop` ends a transfer in progress (`vdone` with `"err":"stopped"`).
- A file still being written (the live session) may grow; `b` in `vdone` is the size at the end of that send.
- The firmware refuses any `n` outside `sessions/` and `captures/`, and any `..`.

Base64 because captures are binary. Prefix `v` so these never collide with Sigil's own `log`/`logs` or the Flipper's
`sg*` lines.

## Rune side

- `app/src/umbravox/pullcore.ts` (pure, `node --test`ed): file list merging, the chunk ledger (in-order offsets, gap ->
  resume from `got`, repeats ignored), base64 assembly, "what needs importing" from `{name: size}` on disk.
- `app/src/umbravox/pull.ts`: the store and `sendTo` calls, mirroring `subghz/pull.ts` (stall timer 8 s, 5 retries).
- `link.web.ts`: lines with `t` starting `v` go to `onUmbravoxFileLine`; `cluster` keeps `via` on each node and a
  `ccoords` map of coordinators.
- `desktop/main.js`: `umbravox-save(core, name, base64)` writes `Documents/Rune/umbravox/<core id>/<sessions|captures>/
  <file>` (atomic `.tmp` + rename, names sanitised, only those two folders), `umbravox-pulled(core)` returns `{name: size}`.
- `desktop/uploads.js`: also lists `Documents/Rune/umbravox/*/sessions/*.csv` ("UMBRAVOX import").
- UMBRAVOX tab, per Sigil core: "FILES" section (Import new, per-file state, progress, last error); "NODES" grouped
  under each coordinator, direct nodes first.
- Rune works with firmware that lacks these commands: `files` answered "unsupported" shows "This firmware cannot send
  its logs yet" and hides the button.

## Approaches considered

1. **Extend the Sigil link with list + offset-chunk commands (chosen).** Same link, same pairing, same shape Rune
   already uses for the Flipper; resumable; small firmware surface.
2. Reuse sigil-sense's `logs`/`upload` (the board uploads to WiGLE itself over Wi-Fi). Does not get the files into
   Rune, and UMBRAVOX's Wi-Fi is busy sniffing.
3. A separate BLE GATT file service (OTA-style characteristic). Faster, but a second protocol to pair, test and keep
   in step, for files that are tens of kB.

## Left to the builder

- Firmware: where the coordinator registry lives on the handheld (CYD-as-Core, `meshcore` / coordinator hook) and how to
  read the card from the loop task without hurting frame timing (the hardware gate in technomancer's CLAUDE.md applies).
- Rune: exact layout of the FILES section, within the tab's existing style.
