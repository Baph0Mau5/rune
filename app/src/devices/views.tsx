// Drive > Devices (notes per device) and Drive > Runs (how each device did, with a .txt export).
import { operatorName } from '../cells/store';
import { replayDebrief } from './debrief';
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Cell, Col, Heading, HudButton, Leader, Panel, Rule, Screen, Tag, useDense, useWindowed } from '../hudkit';
import { RunMap } from './runmap';
import { distM, useUnits } from '../units';
import { MONO, MONO_MED, useTheme } from '../ui';
import { useLink } from '../boards/views';
import { DeviceEntry, NotesState, deviceKey, forgetNotes, reportedFw, setNotes, subscribeNotes } from './notes';
import {
  DeviceRun, Run, RunsState, channelText, deleteRun, endRunNow, exportRun, openRunsFolder, pct, perKm, runLength, subghzText, subscribeRuns,
} from './runs';
import { logDir } from '../logroot';

export function useNotes(): NotesState {
  const [s, setS] = useState<NotesState>({ loaded: false, devices: {} });
  useEffect(() => subscribeNotes(setS), []);
  return s;
}
export function useRuns(): RunsState {
  const [s, setS] = useState<RunsState>({ current: null, past: [], loaded: false });
  useEffect(() => subscribeRuns(setS), []);
  return s;
}

const ANTENNAS = ['Stock PCB', 'Stock whip', 'Dipole', 'Omni', 'Panel / patch', 'Yagi'];
const KIND_NAME: Record<string, string> = { sigil: 'Sigil', biscuit: 'Biscuit', flipper: 'Sigil via Flipper', usb: 'Sigil on USB', dragon: 'Dragon Detector' };
const pad = (n: number) => String(n).padStart(2, '0');
const when = (t: number) => { const d = new Date(t); return `${d.toLocaleDateString()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dur = (ms: number) => { const s = Math.round(ms / 1000); return s < 3600 ? `${Math.floor(s / 60)}m ${pad(s % 60)}s` : `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`; };
const n = (v: number) => Math.round(v).toLocaleString();

// ---------- Devices ----------

function Field({ label, value, onChange, placeholder, multiline }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean }) {
  const t = useTheme();
  const dense = useDense();
  return (
    <View style={{ gap: 4 }}>
      <Text style={[v.label, { color: t.mute }]}>{label}</Text>
      <TextInput
        value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={t.mute} multiline={multiline}
        numberOfLines={multiline ? (dense ? 2 : 4) : 1} accessibilityLabel={label} autoCorrect={false}
        style={[v.input, multiline && v.area, multiline && dense && { minHeight: 48 }, { color: t.fg, borderColor: t.line }]}
      />
    </View>
  );
}

function NotesCard({ k, d, online, fw }: { k: string; d: DeviceEntry; online: boolean; fw: string }) {
  const t = useTheme();
  const [sure, setSure] = useState(false);
  const flipperRig = d.kind === 'flipper';
  return (
    <View style={[v.card, { borderColor: online ? t.acc : t.line }]}>
      <View style={v.head}>
        <Text style={[v.title, { color: t.fg }]}>{d.name || k}</Text>
        <Tag kind={online ? 'lime' : 'plain'}>{online ? 'CONNECTED' : 'OFF'}</Tag>
        <Body mute small>{KIND_NAME[d.kind] ?? d.kind}{d.board ? ` · ${d.board}` : ''}</Body>
      </View>
      <Field label="ANTENNA" value={d.antenna} onChange={(x) => setNotes(k, { antenna: x })}
        placeholder={flipperRig ? 'e.g. C5: stock PCB, CC1101: 433 whip' : 'e.g. 5 dBi dual-band dipole'} />
      <View style={v.row}>
        {ANTENNAS.map((a) => <HudButton key={a} label={a} primary={d.antenna === a} onPress={() => setNotes(k, { antenna: a })} />)}
      </View>
      <Field label="FIRMWARE" value={d.firmware} onChange={(x) => setNotes(k, { firmware: x })} placeholder={fw ? `reports ${fw}` : 'e.g. sigil-sense hop test 4c7daa0'} />
      {fw && d.firmware !== fw ? <View style={v.row}><HudButton label="Use reported" onPress={() => setNotes(k, { firmware: fw })} /><Body mute small>{`The board reports ${fw}`}</Body></View> : null}
      <Field label="COMMENTS" value={d.comments} onChange={(x) => setNotes(k, { comments: x })} multiline
        placeholder="Mounting, cable, case, power, anything else worth knowing" />
      <View style={v.row}>
        {sure
          ? <><HudButton danger label="Remove notes" onPress={() => forgetNotes(k)} /><HudButton label="Keep" onPress={() => setSure(false)} /></>
          : <HudButton label="Remove from list" onPress={() => setSure(true)} />}
      </View>
    </View>
  );
}

export function DevicesView() {
  const dense = useDense();
  const l = useLink();
  const s = useNotes();
  const live = Object.values(l.boards).filter((b) => b.status === 'connected');
  const onlineFw: Record<string, string> = {};
  for (const b of live) { const k = deviceKey(b); if (k) onlineFw[k] = reportedFw(b); }
  const keys = Object.keys(s.devices).sort((a, b) => Number(b in onlineFw) - Number(a in onlineFw) || (s.devices[a].name || a).localeCompare(s.devices[b].name || b));
  return (
    <Panel style={{ gap: 12 }}>
      <Heading>DEVICES</Heading>
      <Body>Notes for each device: which antenna it has, what firmware it runs, and anything else. They are saved on this PC ({logDir('devices')}) and go into each run report. Devices show up here once they have connected.</Body>
      {s.error ? <Body bad>{s.error}</Body> : null}
      {!s.loaded ? <Body mute>Loading…</Body> : keys.length === 0 ? <Body mute>No devices yet. Pair and connect one on War Rig &gt; Rune Link.</Body> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: dense ? 6 : 10 }}>
        {keys.map((k) => <View key={k} style={{ flexGrow: 1, flexBasis: dense ? 300 : 340, maxWidth: 560 }}><NotesCard k={k} d={s.devices[k]} online={k in onlineFw} fw={onlineFw[k] ?? s.devices[k].fw} /></View>)}
      </View>
    </Panel>
  );
}

// ---------- Runs ----------

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  const t = useTheme();
  return (
    <View style={[v.stat, { borderColor: 'rgba(255,255,255,0.08)' }]}>
      <Text style={[v.label, { color: t.mute }]}>{label}</Text>
      <Text style={[v.value, { color: t.fg }]} numberOfLines={1}>{value}</Text>
      <Text style={[v.label, { color: t.acc }]} numberOfLines={1}>{sub || ' '}</Text>
    </View>
  );
}

function DeviceStats({ d, r }: { d: DeviceRun; r: Run }) {
  const t = useTheme();
  useUnits();
  const sg = subghzText(d), ch = channelText(d);
  return (
    <View style={[v.card, { borderColor: t.line }]}>
      <View style={v.head}>
        <Text style={[v.title, { color: t.fg }]}>{d.name}</Text>
        <Body mute small>{[d.board, d.notes.antenna && `antenna ${d.notes.antenna}`, d.notes.firmware || d.fw].filter(Boolean).join(' · ')}</Body>
      </View>
      {d.fw.startsWith('sigil-scope/') ? (
      // A cell scanner (sigil-scope): it has no Wi-Fi or Bluetooth counts to show.
      <View style={v.stats}>
        <Stat label="CELLS" value={n(d.cells ?? 0)} sub="sightings" />
        <Stat label="GPS FIX" value={d.runMs ? pct(d.fixMs, d.runMs) : '-'} sub={d.satsN ? `${(d.satsSum / d.satsN).toFixed(1)} sats avg` : 'Rune\'s GPS stamps its cells'} />
      </View>
      ) : (
      <View style={v.stats}>
        <Stat label="WI-FI" value={n(d.wifi)} sub={[perKm(d.wifi, r.distanceM), d.peakWifi ? `peak ${n(d.peakWifi)}/min` : ''].filter(Boolean).join(' · ')} />
        <Stat label="BLUETOOTH" value={n(d.ble)} sub={[perKm(d.ble, r.distanceM), d.peakBle ? `peak ${n(d.peakBle)}/min` : ''].filter(Boolean).join(' · ')} />
        <Stat label="ROWS LOGGED" value={n(d.rows)} sub={d.kind === 'biscuit' ? "in Rune's log" : 'on its card'} />
        <Stat label="GPS FIX" value={d.runMs ? pct(d.fixMs, d.runMs) : '-'} sub={d.satsN ? `${(d.satsSum / d.satsN).toFixed(1)} sats avg` : 'no fix'} />
      </View>
      )}
      <Leader label="Scanning" value={`${dur(d.runMs)} of ${dur(d.connMs)} linked`} />
      {sg ? <Leader label="Sub-GHz" value={sg} /> : null}
      {ch ? <Leader label="Channels" value={ch} /> : null}
      {d.alerts ? <Leader label="Alerts" value={n(d.alerts)} /> : null}
      {d.flock ? <Leader label="Flock hits" value={n(d.flock)} /> : null}
      {d.battStart != null ? <Leader label="Battery" value={d.battEnd != null && d.battEnd !== d.battStart ? `${d.battStart}% to ${d.battEnd}%` : `${d.battStart}%`} /> : null}
      <Leader label="Link drops" value={d.drops ? `${d.drops}${d.restarts ? ` · ${d.restarts} board restarts` : ''}` : d.restarts ? `none · ${d.restarts} board restarts` : 'none'} />
      {d.notes.comments.trim() ? <Body mute small>{d.notes.comments.trim()}</Body> : null}
    </View>
  );
}

/** The run's LTE cells (sigil-scope boards): counts, operators and bands; no cell IDs or places. */
function RunCellsCard({ r }: { r: Run }) {
  const t = useTheme();
  const c = r.cells!;
  return (
    <View style={[v.card, { borderColor: t.line }]}>
      <View style={v.head}><Text style={[v.title, { color: t.fg }]}>Cell towers</Text></View>
      <View style={v.stats}>
        <Stat label="CELLS" value={n(c.ids.length)} sub={`${n(c.identified.length)} identified`} />
        <Stat label="SIGHTINGS" value={n(c.sightings)} sub={c.noPos ? `${n(c.noPos)} without a position` : 'all with a position'} />
        <Stat label="OPERATORS" value={n(Object.keys(c.operators).length)} sub={Object.keys(c.operators).length ? 'from SIB1' : 'none decoded'} />
      </View>
      {Object.keys(c.operators).length ? <Leader label="Operators" value={Object.entries(c.operators).sort((a, b) => b[1] - a[1]).map(([op, k]) => `${operatorName(op)} ${n(k)}`).join(', ')} /> : null}
      {Object.keys(c.bands).length ? <Leader label="Bands" value={Object.entries(c.bands).sort((a, b) => b[1] - a[1]).map(([bd, k]) => `${bd} (${n(k)})`).join(', ')} /> : null}
      {c.best ? <Leader label="Strongest" value={`${c.best.op ? `${operatorName(c.best.op)}, ` : ''}band ${c.best.band}, ${c.best.mhz.toFixed(1)} MHz, SNR ${c.best.snr.toFixed(1)} dB`} /> : null}
    </View>
  );
}

export function RunReport({ r, live, compact }: { r: Run; live?: boolean; compact?: boolean }) {
  const t = useTheme();
  useUnits();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sure, setSure] = useState(false);
  const devices = Object.values(r.devices).sort((a, b) => b.wifi + b.ble - (a.wifi + a.ble));
  const doExport = () => exportRun(r).then((p) => setMsg(p ? { ok: true, text: `Saved ${p}` } : null)).catch((e) => setMsg({ ok: false, text: String(e?.message ?? e) }));
  return (
    <View style={{ gap: 8 }}>
      <View style={v.head}>
        <Text style={[v.sub, { color: t.acc2 }]}>{when(r.started)}</Text>
        <Tag kind={live ? 'lime' : 'plain'}>{live ? 'RUNNING' : dur(runLength(r))}</Tag>
        <Body mute small>{`${devices.length} device${devices.length === 1 ? '' : 's'}${r.distanceM >= 50 ? ` · ${distM(r.distanceM)}` : ''}${live ? ` · ${dur(runLength(r))} so far` : ''}`}</Body>
        <View style={{ flex: 1 }} />
        {live ? null : <HudButton label="Breakdown" onPress={() => replayDebrief(r)} />}
        {live ? <HudButton label="End run" onPress={() => endRunNow()} /> : <HudButton primary label="Export .txt" trailing="↓" onPress={doExport} />}
        {!live && !compact ? (sure
          ? <><HudButton danger label="Delete run" onPress={() => deleteRun(r)} /><HudButton label="Keep" onPress={() => setSure(false)} /></>
          : <HudButton label="Delete" onPress={() => setSure(true)} />) : null}
      </View>
      {msg ? <Body good={msg.ok} bad={!msg.ok} small>{msg.text}</Body> : null}
      {r.cells?.sightings ? <RunCellsCard r={r} /> : null}
      {devices.length === 0 ? <Body mute small>No device stats in this run.</Body> : devices.map((d) => <DeviceStats key={d.key} d={d} r={r} />)}
    </View>
  );
}

export function RunsView() {
  const s = useRuns();
  const [open, setOpen] = useState<string | null>(null);
  const t = useTheme();
  const shown = open ?? s.past[0]?.id ?? null;
  const split = useWindowed(); // desktop: the chosen run's report gets its own window on the right
  const picked = s.past.find((r) => r.id === shown);
  return (
    <Screen>
    <Panel style={{ gap: 12 }}>
      <Heading>RUNS</Heading>
      <Body>A run starts when any device starts scanning and ends 15 seconds after the last one stops. Each one shows how every device did. Export writes a .txt report with the stats and your device notes. It leaves out locations, network names, MAC addresses and Sub-GHz IDs.</Body>
      <View style={v.row}><HudButton label="Open folder" trailing="↗" onPress={() => openRunsFolder()} /></View>
      {s.error ? <Body bad>{s.error}</Body> : null}
      {s.current ? <><Rule /><RunReport r={s.current} live /></> : null}
      <Rule />
      {!s.loaded ? <Body mute>Loading…</Body> : s.past.length === 0 ? <Body mute>No finished runs yet.</Body> : (
        <View style={{ gap: 6 }}>
          {s.past.map((r) => {
            const d = Object.values(r.devices);
            const sel = r.id === shown;
            return (
              <View key={r.id} style={{ gap: 8 }}>
                <Pressable onPress={() => setOpen(sel ? '' : r.id)} accessibilityRole="button">
                  {({ hovered }: any) => (
                    <View style={[v.line, { borderColor: sel || hovered ? t.acc : t.line }]}>
                      <Text style={[v.lineText, { color: t.fg }]}>{when(r.started)}</Text>
                      <Text style={[v.lineText, { color: t.mute }]}>{dur(runLength(r))}</Text>
                      <Text style={[v.lineText, { color: t.mute }]}>{`${d.length} dev`}</Text>
                      <Text style={[v.lineText, { color: t.mute }]}>{`${n(d.reduce((a, x) => a + x.wifi, 0))} Wi-Fi · ${n(d.reduce((a, x) => a + x.ble, 0))} BT`}</Text>
                      <View style={{ flex: 1 }} />
                      <Text style={[v.lineText, { color: t.acc }]}>{sel ? '▾' : '▸'}</Text>
                    </View>
                  )}
                </Pressable>
                {sel && !split ? <><RunMap run={r} /><RunReport r={r} /></> : null}
              </View>
            );
          })}
        </View>
      )}
    </Panel>
    {split ? (
      <Col flex={1.8}>
        <Cell flex={1.4}>
          {picked ? <RunMap run={picked} fill /> : <Panel><Heading>RUN MAP</Heading><Body mute>Pick a run on the left to see where it went and what it captured.</Body></Panel>}
        </Cell>
        <Panel style={{ gap: 12 }}>
          <Heading>{picked ? `RUN ${when(picked.started).toUpperCase()}` : 'RUN REPORT'}</Heading>
          {picked ? <RunReport r={picked} /> : <Body mute>Pick a run on the left to see how every device did.</Body>}
        </Panel>
      </Col>
    ) : null}
    </Screen>
  );
}

/** Drive > Live: the run in progress, or the one that just ended, with its export. */
export function LastRunCard({ onOpenRuns }: { onOpenRuns?: () => void }) {
  const s = useRuns();
  const r = s.current ?? s.past[0];
  if (!r) return null;
  const recent = !s.current && r.ended != null && Date.now() - r.ended < 6 * 3600 * 1000;
  if (!s.current && !recent) return null;
  return (
    <Panel style={{ gap: 8 }}>
      <Heading>{s.current ? 'THIS RUN' : 'LAST RUN'}</Heading>
      <RunReport r={r} live={!!s.current} compact />
      {onOpenRuns ? <View style={v.row}><HudButton label="All runs" trailing="→" onPress={onOpenRuns} /></View> : null}
    </Panel>
  );
}

const v = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  card: { borderWidth: 2, paddingHorizontal: 14, paddingVertical: 10, gap: 6, backgroundColor: 'rgba(0,0,0,0.35)' },
  title: { fontFamily: MONO_MED, fontSize: 16, letterSpacing: 0.4 },
  sub: { fontFamily: MONO_MED, fontSize: 14, letterSpacing: 0.8 },
  label: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8 },
  input: { fontFamily: MONO, fontSize: 14, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: 'rgba(0,0,0,0.4)' },
  area: { minHeight: 84, textAlignVertical: 'top' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stat: { flexGrow: 1, flexBasis: 140, borderWidth: 1, padding: 8, gap: 1 },
  value: { fontFamily: MONO_MED, fontSize: 22, fontVariant: ['tabular-nums'] },
  line: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 14, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
  lineText: { fontFamily: MONO, fontSize: 13 },
});
