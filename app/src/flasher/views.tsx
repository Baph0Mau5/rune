// Flasher work views shown in the HUD's centre: Flash a board, Backups (and restore), Releases, Other firmware.
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Bar, Body, Check, Heading, HudButton, Leader, Panel, Rule, Tag, useDense } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import {
  BRIDGE, FIRMWARE_NAME, FLASHER_SITE, OTHER_FIRMWARE, Board, backupMeta, bestMatch, boardTraits, firmwaresFor, fwOf, hex4,
  keepsSettings, rank, runningNow, tooSmall as tooSmallFor, warnings,
} from './core';
import {
  BackupFile, FLASH_SUPPORTED, FlashState, Step, choose, connect, files, flash, getFlash, loadManifest,
  pickPort, reset, restore, setBackup, setConfirmed, setFirmware, startRestore, subscribeFlash,
} from './session';
import { mac } from '../privacy';

export function useFlash(): FlashState {
  const [s, setS] = useState<FlashState>(getFlash());
  useEffect(() => subscribeFlash(setS), []);
  useEffect(() => { if (!getFlash().manifest) loadManifest(); }, []);
  return s;
}

const openUrl = (u: string) => { if (typeof window !== 'undefined') window.open(u, '_blank'); };

// ---------- Flash a board ----------

const STEP_IDS: Step[][] = [['start', 'connect'], ['listen', 'chip'], ['choose'], ['flash'], ['done']];
const FLASH_STEPS = ['Connect', 'Detect', 'Choose', 'Flash', 'Done'];
const RESTORE_STEPS = ['Connect', 'Detect', 'Check', 'Restore', 'Done'];

function Steps({ step, labels = FLASH_STEPS }: { step: Step; labels?: string[] }) {
  const t = useTheme();
  const at = STEP_IDS.findIndex((ids) => ids.includes(step));
  return (
    <View style={v.steps}>
      {labels.map((label, i) => {
        const active = i === at, done = i < at;
        return (
          <Text key={label} style={[v.step, { backgroundColor: active ? t.acc : 'transparent', color: active ? '#000' : done ? t.acc : t.mute, borderColor: active ? t.acc : done ? t.acc : t.line }]}>
            {String(i + 1)} {label.toUpperCase()}
          </Text>
        );
      })}
    </View>
  );
}

function PortPicker({ s }: { s: FlashState }) {
  const t = useTheme();
  if (!s.ports) return null;
  return (
    <View style={{ gap: 8 }}>
      <Body>Pick the board's serial port:</Body>
      {s.ports.length ? s.ports.map((p) => (
        <Pressable key={p.portId} onPress={() => pickPort(p.portId)} accessibilityRole="button">
          {({ hovered, focused }: any) => (
            <View style={[v.choice, { borderColor: hovered || focused ? t.acc : t.line }]}>
              <Text style={[v.choiceTitle, { color: t.fg }]}>{p.displayName || p.portName || 'Serial port'}</Text>
              <Body mute small>{p.portName ?? ''}{p.vendorId ? `  ·  ${BRIDGE[Number(p.vendorId)] ?? 'USB'} ${hex4(Number(p.vendorId))}:${hex4(Number(p.productId))}` : ''}</Body>
            </View>
          )}
        </Pressable>
      )) : <Body mute>No boards found. Check the cable carries data, or hold BOOT while plugging in.</Body>}
      <View style={v.row}><HudButton label="Cancel" onPress={() => pickPort('')} /></View>
    </View>
  );
}

function DetectedBlock({ s }: { s: FlashState }) {
  const t = useTheme();
  if (!s.det?.chipName) return null;
  return (
    <View style={{ gap: 4 }}>
      <Rule />
      <Text style={[v.sub, { color: t.acc2 }]}>DETECTED</Text>
      <Leader label="Chip" value={s.det.desc || s.det.chipName} />
      <Leader label="MAC" value={s.det.mac ? mac(s.det.mac) : '—'} />
      <Leader label="Flash" value={s.det.flashSize || 'unknown'} />
      <Leader label="USB" value={BRIDGE[s.det.usbVendorId ?? -1] || hex4(s.det.usbVendorId)} />
      <Leader label="Running now" value={runningNow(s.det)} />
    </View>
  );
}

/** Progress bar, result, error, the follow-up button and the log. */
function Outcome({ s, again }: { s: FlashState; again: string }) {
  const t = useTheme();
  return (
    <>
      {s.progress && (s.step === 'flash' || s.step === 'done') ? (
        <View style={{ gap: 6 }}>
          <Rule />
          <View style={v.progHead}><Body mute small>{s.progress.label.toUpperCase()}</Body><Body mute small>{s.progress.pct}%</Body></View>
          <Bar pct={s.progress.pct} />
        </View>
      ) : null}

      {s.result ? (
        <View style={[v.warn, { borderLeftColor: s.result.ok ? t.acc : t.bad }]}>
          <Body>{s.result.text}</Body>
          {s.backupPath ? <Body mute small>Backup: {s.backupPath}</Body> : null}
        </View>
      ) : null}

      {s.error ? (
        <View style={[v.warn, { borderLeftColor: t.bad }]}>
          <Body bad>{s.error}</Body>
          <Body mute small>Unplug and replug the board, then start over. If it won't connect, hold BOOT while plugging it in.</Body>
        </View>
      ) : null}

      {s.step === 'done' || s.error ? <View style={v.row}><HudButton primary={s.step === 'done'} label={s.step === 'done' ? again : 'Start over'} onPress={reset} /></View> : null}

      {s.log.length ? (
        <View style={{ gap: 4 }}>
          <Rule />
          <Text style={[v.sub, { color: t.mute }]}>LOG</Text>
          <ScrollView style={[v.log, { borderColor: t.line }]} contentContainerStyle={{ padding: 10 }}>
            {s.log.map((l, i) => (
              <Text key={i} style={[v.logLine, { color: l.kind === 'good' ? t.acc : l.kind === 'bad' ? t.bad : l.kind === 'dim' ? t.mute : t.fg }]}>{l.text}</Text>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </>
  );
}

export function FlashView() {
  const t = useTheme();
  const s = useFlash();
  const [showAll, setShowAll] = useState(false);

  const ranked = useMemo(() => (s.manifest && s.det?.chip ? rank(s.manifest.boards, s.det, s.firmware) : []), [s.manifest, s.det, s.firmware]);
  const firmwares = useMemo(() => (s.manifest && s.det?.chip ? firmwaresFor(s.manifest.boards, s.det.chip) : []), [s.manifest, s.det]);
  const best = bestMatch(ranked);
  const shown = showAll ? ranked : ranked.filter((r) => r.score > 0).slice(0, 6);
  const list = shown.length ? shown : ranked;

  // Pre-select the best match once the chip is read.
  useEffect(() => {
    if (s.step === 'choose' && !s.choice && best) choose(ranked.find((r) => r.b.id === best)!.b);
  }, [s.step, best, s.firmware]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!FLASH_SUPPORTED) {
    return (
      <Panel>
        <Heading>FLASH A BOARD</Heading>
        <Body>This needs USB serial access, which the Linux desktop app has. Phones come later.</Body>
      </Panel>
    );
  }

  if (s.mode === 'restore') {
    return (
      <Panel>
        <Heading>FLASH A BOARD</Heading>
        <Body>A backup restore is set up on the Backups page. Finish or cancel it there first.</Body>
        <View style={v.row}><HudButton label="Cancel the restore" onPress={reset} disabled={s.busy} /></View>
      </Panel>
    );
  }

  const tooSmall = tooSmallFor(s.det, s.choice);
  const rl = !!s.choice && fwOf(s.choice) === 'rune-link';
  const keep = !!s.det && keepsSettings(s.det);
  const warn = s.choice && s.det ? warnings(s.det, s.choice) : [];
  const locked = s.step === 'flash' || s.step === 'done';

  return (
    <Panel style={{ gap: 12 }}>
      <Heading>FLASH A BOARD</Heading>
      <Steps step={s.step} />

      {s.manifestError ? <Body bad>Couldn't load the firmware list: {s.manifestError}</Body> : null}

      {s.step === 'start' ? (
        <View style={{ gap: 12 }}>
          <Body>Plug the board in with a USB data cable, then connect. Rune listens to its current firmware, reads the chip, and suggests the matching board.</Body>
          <View style={v.row}>
            <HudButton primary label="Connect a board" trailing="→" onPress={connect} disabled={s.busy || !s.manifest} />
          </View>
          <Body mute small>Nothing is written until you confirm the board and press Flash.</Body>
        </View>
      ) : null}

      <PortPicker s={s} />
      <DetectedBlock s={s} />

      {(s.step === 'choose' || locked) && firmwares.length > 1 ? (
        <View style={{ gap: 8 }}>
          <Rule />
          <Text style={[v.sub, { color: t.acc2 }]}>WHAT GOES ON IT?</Text>
          <View style={v.row}>
            {firmwares.map((f) => (
              <HudButton key={f} primary={s.firmware === f} label={FIRMWARE_NAME[f]} onPress={() => setFirmware(f)} disabled={locked && s.firmware !== f} />
            ))}
          </View>
          <Body mute small>{s.firmware === 'rune-link'
            ? 'Rune Link: the USB dongle that holds your boards\' Bluetooth links for Rune and raises the phone hotspot. The T-Dongle bundle also carries Sigil, and Rune switches between the two.'
            : 'Sigil (sigil-sense): the passive wardriving firmware.'}</Body>
        </View>
      ) : null}

      {(s.step === 'choose' || locked) && ranked.length ? (
        <View style={{ gap: 8 }}>
          <Rule />
          <Text style={[v.sub, { color: t.acc2 }]}>WHICH BOARD IS IT?</Text>
          {list.map((r) => {
            const sel = s.choice?.id === r.b.id;
            return (
              <Pressable key={r.b.id} onPress={() => choose(r.b)} disabled={locked} accessibilityRole="radio" accessibilityState={{ checked: sel, disabled: locked }}>
                {({ hovered, focused }: any) => (
                  <View style={[v.choice, { borderColor: sel ? t.acc : hovered || focused ? t.hi : t.line, borderLeftWidth: sel ? 6 : 2, opacity: locked && !sel ? 0.45 : 1 }]}>
                    <View style={v.choiceHead}>
                      <Text style={[v.choiceTitle, { color: sel ? t.acc : t.fg }]}>{r.b.name}</Text>
                      {r.b.id === best ? <Tag kind="lime">BEST MATCH</Tag> : null}
                      {r.b.untested ? <Tag kind="pink">UNTESTED</Tag> : null}
                    </View>
                    <Body mute small>{boardTraits(r.b)}</Body>
                    {r.why.map((w) => <Body key={w} small good>{w}</Body>)}
                  </View>
                )}
              </Pressable>
            );
          })}
          {!locked ? <Check checked={showAll} onChange={setShowAll} label={`Show every ${s.det?.chipName} board${s.firmware === 'rune-link' ? ' for Rune Link' : ''} (${ranked.length})`} /> : null}
        </View>
      ) : null}

      {s.choice && s.step === 'choose' ? (
        <View style={{ gap: 10 }}>
          <Rule />
          <Text style={[v.sub, { color: t.acc2 }]}>CONFIRM</Text>
          {warn.map((w) => <View key={w} style={[v.warn, { borderLeftColor: t.bad }]}><Body>{w}</Body></View>)}
          <Leader label="Board" value={s.choice.name} />
          <Leader label="Firmware" value={rl ? `Rune Link ${s.choice.version ?? '?'}` : `Sigil v${s.manifest?.version ?? '?'}`} />
          <Leader label="Settings" value={keep ? 'kept' : 'cleared'} />
          <Body mute small>{keep
            ? `It already runs ${s.det?.link ? 'Rune Link' : 'Sigil'}, so its settings and Bluetooth pairings stay.`
            : `The old firmware's saved data would confuse ${rl ? 'Rune Link' : 'Sigil'}, so it is cleared.`}</Body>
          <Check checked={s.backup} onChange={setBackup} label="Back up the current firmware first (recommended; it is the only way back)" />
          <Check checked={s.confirmed} onChange={setConfirmed} label={`I checked: this board is the ${s.choice.name}`} disabled={tooSmall} />
          <View style={v.row}>
            <HudButton primary label="Flash" trailing="→" onPress={flash} disabled={!s.confirmed || tooSmall || s.busy} />
            <HudButton label="Cancel" onPress={reset} disabled={s.busy} />
          </View>
        </View>
      ) : null}

      <Outcome s={s} again="Flash another board" />
    </Panel>
  );
}

// ---------- Backups ----------

const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

function RestoreView({ s }: { s: FlashState }) {
  const t = useTheme();
  const rf = s.restoreFile!, rc = s.restoreCheck;
  const meta = backupMeta(rf.name);
  return (
    <Panel style={{ gap: 12 }}>
      <Heading>RESTORE A BACKUP</Heading>
      <Steps step={s.step} labels={RESTORE_STEPS} />
      <View style={{ gap: 4 }}>
        <Leader label="Backup" value={rf.name} />
        <Leader label="Size" value={fmtSize(rf.size)} />
        <Leader label="Made from" value={meta.board ?? 'unknown board'} />
        <Leader label="Its MAC" value={meta.mac ? mac(meta.mac) : 'not in the name'} />
      </View>

      {s.step === 'start' ? (
        <View style={{ gap: 12 }}>
          <Body>Plug in the board this backup goes on, then connect. Rune reads the chip and checks the backup fits before anything is written.</Body>
          <View style={v.row}>
            <HudButton primary label="Connect a board" trailing="→" onPress={connect} disabled={s.busy} />
            <HudButton label="Cancel" onPress={reset} disabled={s.busy} />
          </View>
        </View>
      ) : null}

      <PortPicker s={s} />
      <DetectedBlock s={s} />

      {rc && s.step === 'choose' ? (
        <View style={{ gap: 10 }}>
          <Rule />
          <Text style={[v.sub, { color: t.acc2 }]}>CHECK</Text>
          {rc.problem ? (
            <View style={[v.warn, { borderLeftColor: t.bad }]}><Body bad>{rc.problem}</Body><Body mute small>Rune won't write this backup to this board.</Body></View>
          ) : (
            <>
              <Body good>The backup was made on this kind of chip and fits its flash.</Body>
              {rc.otherBoard ? (
                <View style={[v.warn, { borderLeftColor: t.bad }]}>
                  <Body>This backup came from a different board (MAC {mac(rc.mac)}); this one is {mac(s.det?.mac)}. Restoring copies that board's firmware, settings and pairings onto this one.</Body>
                </View>
              ) : rc.mac ? <Body mute small>Same board: the MAC matches.</Body> : null}
              <Body mute small>Everything on the board is replaced by the backup, including its settings.</Body>
              <Check checked={s.backup} onChange={setBackup} label="Back up what is on the board now first (recommended)" />
              <Check checked={s.confirmed} onChange={setConfirmed} label={rc.otherBoard ? 'I want to copy the other board\'s backup onto this one' : 'I checked: this is the board to restore'} />
            </>
          )}
          <View style={v.row}>
            {!rc.problem ? <HudButton primary label="Restore" trailing="→" onPress={restore} disabled={!s.confirmed || s.busy} /> : null}
            <HudButton label="Cancel" onPress={reset} disabled={s.busy} />
          </View>
        </View>
      ) : null}

      <Outcome s={s} again="Back to backups" />
    </Panel>
  );
}

export function BackupsView() {
  const s = useFlash();
  const f = files();
  const [list, setList] = useState<BackupFile[] | null>(null);
  const [dir, setDir] = useState('');
  const refresh = () => { f?.listBackups().then(setList); f?.backupDir().then(setDir); };
  useEffect(refresh, [s.mode, s.step === 'done']); // eslint-disable-line react-hooks/exhaustive-deps

  if (s.mode === 'restore' && s.restoreFile) return <RestoreView s={s} />;
  const flashing = s.step !== 'start' && s.step !== 'done';

  return (
    <Panel>
      <Heading>BACKUPS</Heading>
      <Body>Firmware read off a board before Rune flashed it. Each file is the whole flash chip, so writing it back restores the board exactly.</Body>
      {!f ? <Body mute>Backups are saved to this computer's Downloads folder in the browser version.</Body> : (
        <>
          <Body mute small>{dir}</Body>
          <Rule />
          {list === null ? <Body mute>Loading…</Body> : list.length === 0 ? <Body mute>No backups yet. They appear here after you flash a board with "Back up first" on.</Body> :
            list.map((b) => (
              <View key={b.name} style={[v.otherRow, { marginBottom: 6 }]}>
                <View style={{ flex: 1, minWidth: 220, gap: 2 }}>
                  <Body>{b.name}</Body>
                  <Body mute small>{fmtSize(b.size)} · {new Date(b.mtime).toLocaleString()}</Body>
                </View>
                {FLASH_SUPPORTED ? <HudButton label="Restore" trailing="→" onPress={() => startRestore(b)} disabled={s.busy || flashing} /> : null}
              </View>
            ))}
          {flashing ? <Body mute small>A board is being flashed; restore is available when that finishes.</Body> : null}
          <Rule />
          <View style={v.row}>
            <HudButton label="Open folder" trailing="↗" onPress={() => f.openBackups()} />
            <HudButton label="Refresh" onPress={refresh} />
          </View>
        </>
      )}
    </Panel>
  );
}

// ---------- Releases ----------

export function ReleasesView() {
  const t = useTheme();
  const dense = useDense();
  const s = useFlash();
  const m = s.manifest;
  const byChip = useMemo(() => {
    const g: Record<string, Board[]> = {};
    for (const b of m?.boards ?? []) if (fwOf(b) === 'sigil-sense') (g[b.chip.toUpperCase().replace('ESP32', 'ESP32-').replace(/-$/, '')] ||= []).push(b);
    const links = (m?.boards ?? []).filter((b) => fwOf(b) === 'rune-link');
    return [...Object.entries(g), ...(links.length ? [[`RUNE LINK v${links.find((b) => !b.bundle)?.version ?? links[0].version ?? '?'}`, links] as [string, Board[]]] : [])];
  }, [m]);
  const sigilCount = (m?.boards ?? []).filter((b) => fwOf(b) === 'sigil-sense').length;
  return (
    <Panel>
      <Heading>RELEASES</Heading>
      {s.manifestError ? <Body bad>Couldn't load the firmware list: {s.manifestError}</Body> : !m ? <Body mute>Loading…</Body> : (
        <>
          <Leader label="Version" value={`v${m.version}`} />
          {m.built ? <Leader label="Built" value={new Date(m.built).toLocaleString()} /> : null}
          <Leader label="Board profiles" value={String(sigilCount)} />
          {m.boards.length > sigilCount ? <Leader label="Rune Link boards" value={String(m.boards.length - sigilCount)} /> : null}
          {byChip.map(([chip, boards]) => (
            <View key={chip} style={{ gap: 6 }}>
              <Rule />
              <Text style={[v.sub, { color: t.acc2 }]}>{chip}</Text>
              <View style={dense ? v.grid : { gap: 6 }}>
                {boards.map((b) => (
                  <View key={b.id} style={[{ gap: 1 }, dense && v.gridCell]}>
                    <View style={v.choiceHead}><Body>{b.name}</Body>{b.untested ? <Tag kind="pink">UNTESTED</Tag> : null}</View>
                    <Body mute small>{boardTraits(b)}</Body>
                  </View>
                ))}
              </View>
            </View>
          ))}
          <Rule />
          <View style={v.row}><HudButton label="Open public flasher" trailing="↗" onPress={() => openUrl(FLASHER_SITE)} /></View>
        </>
      )}
    </Panel>
  );
}

// ---------- Other firmware ----------

export function OtherFirmwareView() {
  const t = useTheme();
  const dense = useDense();
  return (
    <Panel>
      <Heading>OTHER FIRMWARE</Heading>
      <Body>Want to run something other than Sigil? These are all the firmware that currently have compatibility with Rune. You will need Chrome, Edge or Brave in order for the flasher to work.</Body>
      <View style={dense ? v.grid : { gap: 6 }}>
      {OTHER_FIRMWARE.map((o) => (
        <View key={o.name} style={[{ gap: 6 }, dense && v.gridCell]}>
          <Rule />
          <View style={v.otherRow}>
            <View style={{ flex: 1, minWidth: 220, gap: 2 }}>
              <Text style={[v.choiceTitle, { color: t.fg }]}>{o.name.toUpperCase()}</Text>
              <Body mute small>{o.by} · {o.boards}</Body>
              <Body small>{o.note}</Body>
              {o.links?.length ? (
                <View style={[v.row, { marginTop: 4 }]}>
                  {o.links.map((l) => <HudButton key={l.label} label={l.label} trailing="↗" onPress={() => openUrl(l.url)} />)}
                </View>
              ) : null}
            </View>
            {o.url ? <HudButton label={o.urlLabel ?? 'Flasher'} trailing="↗" onPress={() => openUrl(o.url!)} /> : <Tag>NO LINK YET</Tag>}
          </View>
        </View>
      ))}
      </View>
    </Panel>
  );
}

const v = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6 },
  gridCell: { flexGrow: 1, flexBasis: 300, maxWidth: 520 },
  steps: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  step: { fontFamily: MONO_MED, fontSize: 12, letterSpacing: 0.8, paddingHorizontal: 9, paddingVertical: 3, borderWidth: 2, overflow: 'hidden' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  sub: { fontFamily: MONO_MED, fontSize: 14, letterSpacing: 0.8 },
  choice: { borderWidth: 2, paddingHorizontal: 14, paddingVertical: 10, gap: 3, backgroundColor: 'rgba(0,0,0,0.35)' },
  choiceHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  choiceTitle: { fontFamily: MONO_MED, fontSize: 15, letterSpacing: 0.4 },
  warn: { borderLeftWidth: 4, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: 'rgba(255,36,110,0.07)', gap: 4 },
  progHead: { flexDirection: 'row', justifyContent: 'space-between' },
  log: { maxHeight: 200, borderWidth: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  logLine: { fontFamily: MONO, fontSize: 12, lineHeight: 17 },
  otherRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
});
