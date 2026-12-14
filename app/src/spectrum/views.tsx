// SIGINT > Spectrum: the RTL-SDR as a radio. A live waterfall of 1 MHz around the tuned frequency,
// and a tuner that plays it (WFM, NFM, AM, USB, LSB) through this computer's speaker. While the radio
// runs it has the dongle: rtl_433 (Sub-GHz) and dump1090 (ADS-B) pause and start again after.
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Bar, Body, Col, Heading, HudButton, Leader, Panel, Rule, Screen, Tag, useDense } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { Mode, Saved, runSpectrum, setSpectrum, useSpectrum, bridge } from './store';
import { Waterfall } from './waterfall';

const MODES: { id: Mode; label: string; bw: number; side: number; step: number }[] = [
  { id: 'wfm', label: 'WFM', bw: 200e3, side: 0, step: 100e3 },
  { id: 'nfm', label: 'NFM', bw: 12.5e3, side: 0, step: 12.5e3 },
  { id: 'am', label: 'AM', bw: 10e3, side: 0, step: 25e3 },
  { id: 'usb', label: 'USB', bw: 3e3, side: 1, step: 1e3 },
  { id: 'lsb', label: 'LSB', bw: 3e3, side: -1, step: 1e3 },
];
const STEPS = [1e3, 5e3, 12.5e3, 25e3, 100e3, 1e6];
// R820T gain steps (dB); 0 means automatic.
const GAINS = [0, 0.9, 1.4, 2.7, 3.7, 7.7, 8.7, 12.5, 14.4, 15.7, 16.6, 19.7, 20.7, 22.9, 25.4, 28, 29.7, 32.8, 33.8, 36.4, 37.2, 38.6, 40.2, 42.1, 43.4, 43.9, 44.5, 48, 49.6];
// Places to start listening (US).
const BANDS: Saved[] = [
  { name: 'FM radio', hz: 98.1e6, mode: 'wfm' },
  { name: 'NOAA weather', hz: 162.55e6, mode: 'nfm' },
  { name: 'Airband', hz: 121.5e6, mode: 'am' },
  { name: '2 m calling', hz: 146.52e6, mode: 'nfm' },
  { name: 'Marine ch 16', hz: 156.8e6, mode: 'nfm' },
  { name: 'FRS/GMRS 1', hz: 462.5625e6, mode: 'nfm' },
  { name: '70 cm calling', hz: 446e6, mode: 'nfm' },
  { name: 'ISM 433', hz: 433.92e6, mode: 'am' },
];

const fmt = (hz: number) => {
  const m = (hz / 1e6).toFixed(4);
  const [a, b] = m.split('.');
  return `${a}.${b.slice(0, 3)} ${b.slice(3)}`;
};
const fmtStep = (s: number) => (s >= 1e6 ? `${s / 1e6} MHz` : `${s / 1e3} kHz`);

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={({ focused, hovered }: any) => [v.chip, { borderColor: on ? t.acc : t.line, backgroundColor: on ? t.acc : hovered || focused ? 'rgba(200,255,46,0.12)' : 'transparent' }]}>
      <Text style={[v.chipText, { color: on ? '#000' : t.fg }]}>{label}</Text>
    </Pressable>
  );
}

export function SpectrumView() {
  const t = useTheme();
  const dense = useDense();
  const { s, level } = useSpectrum();
  const [entry, setEntry] = useState('');
  const [step, setStep] = useState<number | null>(null);
  if (!bridge()) return <Screen><Panel><Heading>SPECTRUM</Heading><Body mute>The waterfall and tuner need Rune on a computer with an RTL-SDR.</Body></Panel></Screen>;
  if (!s) return <Screen><Panel><Heading>SPECTRUM</Heading><Body mute>Loading…</Body></Panel></Screen>;

  const c = s.cfg;
  const mode = MODES.find((m) => m.id === c.mode) ?? MODES[0];
  const st = step ?? mode.step;
  const tuned = c.center + c.offset;
  const on = s.running || s.starting;
  const tuneTo = (hz: number, m?: Mode) => setSpectrum({ center: Math.round(hz), offset: 0, ...(m ? { mode: m } : {}) });
  const stepBy = (dir: number) => {
    // The next point on the step grid that way: 98.13 + 100 kHz → 98.2, 98.2 + 100 kHz → 98.3.
    const next = dir > 0 ? (Math.floor(tuned / st + 1e-6) + 1) * st : (Math.ceil(tuned / st - 1e-6) - 1) * st;
    setSpectrum({ offset: next - c.center });
  };
  const submit = () => {
    const mhz = parseFloat(entry.replace(',', '.'));
    if (Number.isFinite(mhz) && mhz > 0) { tuneTo(mhz < 3000 ? mhz * 1e6 : mhz); setEntry(''); }
  };
  const gi = GAINS.findIndex((g) => g >= c.gain);
  const gainBy = (dir: number) => setSpectrum({ gain: GAINS[Math.max(0, Math.min(GAINS.length - 1, (gi < 0 ? 0 : gi) + dir))] });
  const lvlPct = level == null ? 0 : Math.max(0, Math.min(100, ((level + 70) / 60) * 100));
  const isSaved = c.saved.some((x) => Math.abs(x.hz - tuned) < 500);

  return (
    <Screen>
      <Col flex={dense ? 0.9 : 0.8}>
        <Panel flex={1.8}>
          <Heading>TUNER</Heading>
          <View style={v.readout}>
            <Text style={[v.freq, dense && { fontSize: 26, lineHeight: 30 }, { color: c.listen ? t.acc : t.fg }]} numberOfLines={1}>{fmt(tuned)}</Text>
            <Text style={[v.unit, { color: t.mute }]}>MHz</Text>
          </View>
          <View style={v.row}>
            <TextInput value={entry} onChangeText={setEntry} onSubmitEditing={submit} placeholder="MHz, e.g. 162.55" placeholderTextColor={t.mute}
              keyboardType="decimal-pad" accessibilityLabel="Frequency in MHz" style={[v.input, { color: t.fg, borderColor: t.line }]} />
            <HudButton label="Tune" onPress={submit} disabled={!entry} />
          </View>
          <View style={v.row}>
            <HudButton label="◀" onPress={() => stepBy(-1)} />
            <HudButton label="▶" onPress={() => stepBy(1)} />
            {STEPS.map((x) => <Chip key={x} label={fmtStep(x)} on={x === st} onPress={() => setStep(x)} />)}
          </View>
          <View style={v.row}>{MODES.map((m) => <Chip key={m.id} label={m.label} on={m.id === c.mode} onPress={() => { setStep(null); setSpectrum({ mode: m.id }); }} />)}</View>
          <View style={v.row}>
            <HudButton label={on ? (s.starting ? 'Starting…' : 'Stop radio') : 'Start radio'} primary={!on} danger={on} onPress={() => runSpectrum(!on)} />
            <HudButton label={c.listen ? 'Mute' : 'Listen'} primary={!c.listen && s.running} disabled={!s.running} onPress={() => setSpectrum({ listen: !c.listen })} />
          </View>
          {s.error ? <Body bad small>{s.error}</Body> : null}
          {!on && !s.error ? <Body mute small>Starting the radio pauses rtl_433 (Sub-GHz) and ADS-B on the RTL-SDR; they pick it up again when it stops.</Body> : null}
          <Rule />
          <View style={v.meter}><Text style={[v.meterLabel, { color: t.mute }]}>SIGNAL</Text><View style={{ flex: 1 }}><Bar pct={lvlPct} /></View><Text style={[v.meterVal, { color: t.fg }]}>{level == null ? '—' : `${Math.round(level)} dB`}</Text></View>
          <View style={v.meter}>
            <Text style={[v.meterLabel, { color: t.mute }]}>VOLUME</Text>
            <HudButton label="−" onPress={() => setSpectrum({ vol: Math.max(0, Math.round((c.vol - 0.1) * 10) / 10) })} />
            <View style={{ flex: 1 }}><Bar pct={c.vol * 100} /></View>
            <HudButton label="+" onPress={() => setSpectrum({ vol: Math.min(1, Math.round((c.vol + 0.1) * 10) / 10) })} />
          </View>
          <View style={v.meter}>
            <Text style={[v.meterLabel, { color: t.mute }]}>GAIN</Text>
            <HudButton label="−" onPress={() => gainBy(-1)} />
            <Text style={[v.meterVal, { flex: 1, textAlign: 'center', color: t.fg }]}>{c.gain ? `${c.gain} dB` : 'auto'}</Text>
            <HudButton label="+" onPress={() => gainBy(1)} />
          </View>
          <View style={v.meter}>
            <Text style={[v.meterLabel, { color: t.mute }]}>SQUELCH</Text>
            <HudButton label="−" onPress={() => setSpectrum({ squelch: c.squelch == null ? null : c.squelch <= -90 ? null : c.squelch - 5 })} />
            <Text style={[v.meterVal, { flex: 1, textAlign: 'center', color: t.fg }]}>{c.squelch == null ? 'open' : `${c.squelch} dB`}</Text>
            <HudButton label="+" onPress={() => setSpectrum({ squelch: c.squelch == null ? (level != null ? Math.round(level / 5) * 5 + 5 : -60) : Math.min(0, c.squelch + 5) })} />
          </View>
          {s.tuner ? <Leader label="Tuner" value={`${s.tuner} · 1.024 MHz wide`} /> : null}
        </Panel>
        <Panel>
          <Heading>STATIONS</Heading>
          <View style={v.row}>{BANDS.map((b) => <Chip key={b.name} label={b.name} on={Math.abs(b.hz - tuned) < 500} onPress={() => { setStep(null); tuneTo(b.hz, b.mode); }} />)}</View>
          <Rule />
          {c.saved.length ? (
            <View style={{ gap: 4 }}>
              {c.saved.map((x, i) => (
                <View key={`${x.hz}-${i}`} style={v.savedRow}>
                  <Pressable style={{ flex: 1 }} onPress={() => { setStep(null); tuneTo(x.hz, x.mode); }} accessibilityRole="button">
                    <Text style={[v.savedText, { color: Math.abs(x.hz - tuned) < 500 ? t.acc : t.fg }]} numberOfLines={1}>{fmt(x.hz)}  {x.mode.toUpperCase()}  {x.name}</Text>
                  </Pressable>
                  <HudButton label="×" onPress={() => setSpectrum({ saved: c.saved.filter((_, j) => j !== i) })} />
                </View>
              ))}
            </View>
          ) : <Body mute small>Nothing saved yet.</Body>}
          <View style={v.row}>
            <HudButton label={isSaved ? 'Saved' : 'Save this frequency'} disabled={isSaved} onPress={() => setSpectrum({ saved: [...c.saved, { name: '', hz: tuned, mode: c.mode }] })} />
          </View>
        </Panel>
      </Col>
      <Panel flex={dense ? 2.1 : 2.2} style={{ flexGrow: 1 }}>
        <Heading>WATERFALL</Heading>
        <View style={v.head}>
          <Text style={[v.span, { color: t.mute }]}>{`${fmt(c.center - s.span / 2)} – ${fmt(c.center + s.span / 2)} MHz`}</Text>
          {c.listen ? <Tag kind="lime">LISTENING</Tag> : s.running ? <Tag>RUNNING</Tag> : null}
        </View>
        <Waterfall center={c.center} span={s.span} offset={c.offset} bw={mode.bw} side={mode.side} step={st}
          onTune={(o) => setSpectrum({ offset: o })} onStep={stepBy} />
        <Body mute small>Click the waterfall to tune there; the wheel steps by {fmtStep(st)}. Receive only: nothing transmits.</Body>
      </Panel>
    </Screen>
  );
}

const v = StyleSheet.create({
  readout: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  freq: { fontFamily: MONO_MED, fontSize: 34, lineHeight: 40, letterSpacing: 1 },
  unit: { fontFamily: MONO, fontSize: 13 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, alignItems: 'center' },
  input: { flex: 1, minWidth: 120, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5, fontFamily: MONO, fontSize: 14 },
  chip: { borderWidth: 1, paddingHorizontal: 7, paddingVertical: 4 },
  chipText: { fontFamily: MONO_MED, fontSize: 12 },
  meter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meterLabel: { fontFamily: MONO, fontSize: 11, width: 62 },
  meterVal: { fontFamily: MONO, fontSize: 12, minWidth: 54, textAlign: 'right' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  span: { fontFamily: MONO, fontSize: 11, flex: 1 },
  savedRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  savedText: { fontFamily: MONO, fontSize: 12 },
});
