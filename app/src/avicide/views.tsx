// SIGINT > Avicide: the run. Before it, the cameras to check and the ones settled; during it, the
// camera you are driving to, the route, and on arrival the phone link, the photo or false flag, and
// the next camera.
import React, { useEffect, useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Cell, Col, Heading, HudButton, Leader, Panel, Rule, Screen, Title } from '../hudkit';
import { MONO, MONO_BOLD, MONO_MED, PIXEL, SANS_BOLD, useTheme } from '../ui';
import { distKm, distM, useUnits } from '../units';
import { NextTurn } from '../nav/directions';
import { loadOsint, osintSupported } from '../osint/store';
import { useOsint } from '../osint/views';
import { AvicideButton, AVICIDE_RED } from './button';
import { AvicideMap } from './map';
import { Qr, wifiQr } from './qr';
import {
  arriveNow, AvicideState, avicideSupported, avicideTargets, CamRecord, confirmCamera, exportGeoJson, flagCamera, forgetRecord, getAvicide,
  loadAvicide, next, photoUrl, pinHere, portalStatus, reroute, setPlacing, skip, startPortal, startRun, stopPortal, stopRun, subscribeAvicide, Target, targetOf,
} from './store';
import { HIDDEN, coords, usePrivacy } from '../privacy';

export function useAvicide(): AvicideState {
  const [s, setS] = useState(getAvicide());
  useEffect(() => subscribeAvicide(setS), []);
  return s;
}
const day = (t: number) => (t && Number.isFinite(t) ? new Date(t).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
const kb = (n: number) => `${Math.round(n / 1024)} KB`;

function Photo({ file, size = 120 }: { file: string; size?: number }) {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => { let on = true; photoUrl(file).then((u) => on && setUri(u)).catch(() => {}); return () => { on = false; }; }, [file]);
  return uri ? <Image source={{ uri }} style={{ width: size, height: size * 0.75, borderWidth: 1, borderColor: useTheme().acc }} resizeMode="cover" /> : <View style={{ width: size, height: size * 0.75, backgroundColor: '#111' }} />;
}

/** The phone: join the hotspot, open the page, send the photo. */
function PhoneLink({ s }: { s: AvicideState }) {
  const t = useTheme();
  const priv = usePrivacy();
  const p = s.portal;
  if (!p.on) return (
    <View style={{ gap: 6 }}>
      <Text style={[v.label, { color: t.mute }]}>PHONE</Text>
      <Body small>Rune raises a short-lived Wi-Fi hotspot on the Rune Link dongle (or on this computer if no dongle is plugged in). Join it with your phone, open the page, take a photo or pick one you took, and it lands here.</Body>
      <View style={{ flexDirection: 'row' }}><HudButton primary label="Connect phone" onPress={startPortal} /></View>
      {p.error ? <Body bad small>{p.error}</Body> : null}
    </View>
  );
  return (
    <View style={{ gap: 8 }}>
      {priv ? <Body small>Privacy mode is on: the hotspot's codes, network and password are hidden. Press P to show them.</Body> : null}
      <Text style={[v.label, { color: t.mute }]}>PHONE · {p.via === 'dongle' ? 'RUNE LINK HOTSPOT' : 'LAPTOP HOTSPOT'} · {p.sta ? `${p.sta} PHONE${p.sta === 1 ? '' : 'S'} JOINED` : 'WAITING FOR A PHONE'}</Text>
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        {priv ? null : <View style={{ alignItems: 'center', gap: 4 }}><Qr text={wifiQr(p.ssid, p.pass)} size={150} /><Text style={[v.small, { color: t.mute }]}>1. scan to join</Text></View>}
        {priv ? null : <View style={{ alignItems: 'center', gap: 4 }}><Qr text={p.url} size={150} /><Text style={[v.small, { color: t.mute }]}>2. scan to open the page</Text></View>}
        <View style={{ flex: 1, minWidth: 160, gap: 3 }}>
          <Leader label="Network" value={priv ? HIDDEN : p.ssid} />
          <Leader label="Password" value={priv ? HIDDEN : p.pass} />
          <Leader label="Page" value={priv ? HIDDEN : p.url} />
          <Body mute small>{`Join with the first code, then open the page with the second: it opens in the browser (Safari on an iPhone), where you can take a photo or pick one you already took. If "No internet" shows, stay on this network anyway.${p.via === 'laptop' ? ' The laptop is off its usual Wi-Fi while this runs.' : ''}`}</Body>
        </View>
      </View>
      {s.progress ? <Body small>Receiving the photo: {kb(s.progress.got)} of {kb(s.progress.size)}</Body> : null}
      {s.lastUpload ? <Body good small>{s.lastUpload.kind === 'photo' ? `Photo received (${kb(s.lastUpload.bytes)})` : 'False flag sent from the phone'}{s.lastUpload.note ? `: "${s.lastUpload.note}"` : ''}</Body> : null}
      <View style={{ flexDirection: 'row' }}><HudButton label="Turn the hotspot off" onPress={stopPortal} /></View>
    </View>
  );
}

function Current({ s, t: tg }: { s: AvicideState; t: Target }) {
  const t = useTheme();
  const [note, setNote] = useState('');
  const [count, setCount] = useState<number | null>(null);
  const rec = s.records[tg.key];
  // After a camera is settled, on to the next one by itself in 10 s.
  useEffect(() => {
    if (!s.settled) { setCount(null); return; }
    setCount(10);
    const i = setInterval(() => setCount((c) => (c == null ? null : c - 1)), 1000);
    return () => clearInterval(i);
  }, [s.settled, s.current]);
  useEffect(() => { if (count === 0) next(); }, [count]);
  useEffect(() => { setNote(''); }, [s.current]);
  return (
    <Panel style={{ gap: 8 }}>
      <Heading>{`AVICIDE · ${s.done.length + 1} OF ${s.done.length + 1 + s.queue.length}`}</Heading>
      <Text style={[v.name, { color: AVICIDE_RED }]} numberOfLines={2}>{tg.vendor}: {tg.name || '<no name>'}</Text>
      <Text style={[v.small, { color: t.mute }]}>{tg.kind === 'wifi' ? 'Wi-Fi' : 'Bluetooth'} {tg.id} · heard {tg.seen}× · last {day(tg.last)}{tg.back ? ' · heard again after a false flag' : ''}</Text>
      {s.settled ? null : (
        <View style={[v.grid, { borderColor: t.line2 }]}>
          <View style={v.gridCell}>
            <Text style={[v.label, { color: t.mute }]}>DISTANCE</Text>
            <Text style={[v.num, { color: t.fg }]} numberOfLines={1}>{s.distM != null ? distM(Math.round(s.distM)) : 'no fix'}</Text>
          </View>
          <View style={[v.gridCell, { borderLeftWidth: 1, borderColor: t.line2 }]}>
            <Text style={[v.label, { color: t.mute }]}>{s.leg?.straight ? 'STRAIGHT LINE' : 'ROUTE'}</Text>
            <Text style={[v.num, { color: t.fg }]} numberOfLines={1}>{s.leg?.minutes != null ? `${Math.max(1, Math.round(s.leg.minutes))} min` : s.leg ? distKm(s.leg.km) : '—'}</Text>
            {s.leg?.minutes != null ? <Text style={[v.small, { color: t.mute }]}>{distKm(s.leg.km)}</Text> : null}
          </View>
        </View>
      )}
      {!s.settled && !s.arrived && s.leg?.steps?.length ? <NextTurn line={s.leg.line} steps={s.leg.steps} /> : null}
      {s.leg?.note ? <Body mute small>{s.leg.note}</Body> : null}
      {s.routing ? <Body mute small>Routing…</Body> : null}
      {s.settled ? (
        <View style={{ gap: 8 }}>
          <Text style={[v.pixel, { color: s.settled === 'confirmed' ? t.acc : t.sub }]}>{s.settled === 'confirmed' ? 'CONFIRMED' : 'FALSE FLAG'}</Text>
          {rec?.photos.length ? <View style={{ flexDirection: 'row', gap: 6 }}>{rec.photos.slice(-2).map((f) => <Photo key={f} file={f} />)}</View> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <HudButton primary label={s.queue.length ? `Next camera${count != null ? ` (${count})` : ''}` : 'Finish'} trailing="→" onPress={next} />
            {count != null ? <HudButton label="Wait" onPress={() => setCount(null)} /> : null}
          </View>
        </View>
      ) : !s.arrived ? (
        <View style={{ gap: 6 }}>
          <Body small>Drive to the red mark. Rune notices when you are within about {distM(70)}.</Body>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <HudButton primary label="I'm here" onPress={arriveNow} />
            <HudButton label="Re-route" onPress={reroute} />
            <HudButton label="Skip" onPress={skip} />
          </View>
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row' }}><Text style={[v.badge, { backgroundColor: AVICIDE_RED }]}>YOU'RE THERE</Text></View>
          <Body small>Look for a camera on a pole facing the road, often with a small solar panel. The logs only put it within a block or so.</Body>
          <PhoneLink s={s} />
          <Rule />
          <Text style={[v.label, { color: t.mute }]}>WHERE THE CAMERA IS</Text>
          <Body small>{s.pin ? coords(s.pin[0], s.pin[1]) : 'not set'}{s.placing ? ' · click the camera\'s spot on the map' : ''}</Body>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <HudButton label="Where I am" onPress={pinHere} />
            <HudButton primary={s.placing} label={s.placing ? 'Click the map…' : 'Place on map'} onPress={() => setPlacing(!s.placing)} />
          </View>
          <TextInput value={note} onChangeText={setNote} placeholder="Note (pole, which way it faces…)" placeholderTextColor={t.mute} style={[v.input, { color: t.fg, borderColor: t.line }]} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <HudButton label="Confirm without a photo" onPress={() => confirmCamera([], note)} />
            <HudButton danger label="No camera here (false flag)" onPress={() => flagCamera(note)} />
            <HudButton label="Skip" onPress={skip} />
          </View>
        </View>
      )}
      <Rule />
      <View style={{ flexDirection: 'row' }}><HudButton danger label="End the run" onPress={stopRun} /></View>
    </Panel>
  );
}

function Records({ records }: { records: Record<string, CamRecord> }) {
  const t = useTheme();
  const list = Object.values(records).sort((a, b) => b.at - a.at);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Panel style={{ gap: 6 }}>
      <Heading>{`SETTLED · ${list.filter((r) => r.status === 'confirmed').length} CONFIRMED · ${list.filter((r) => r.status === 'flagged').length} FALSE FLAGS`}</Heading>
      {list.length === 0 ? <Body mute>Nothing settled yet.</Body> : list.slice(0, 200).map((r) => (
        <Pressable key={r.key} onPress={() => setOpen(open === r.key ? null : r.key)} accessibilityRole="button">
          <View style={[v.row, { borderColor: r.status === 'confirmed' ? 'rgba(200,255,46,0.5)' : 'rgba(255,255,255,0.1)' }]}>
            <Text style={[v.line, { color: t.fg }]} numberOfLines={1}><Text style={{ color: r.status === 'confirmed' ? t.acc : t.mute }}>{r.status === 'confirmed' ? 'CONFIRMED ' : 'FALSE FLAG '}</Text>{r.vendor}: {r.name || r.id}</Text>
            <Text style={[v.line, { color: t.mute }]} numberOfLines={1}>{r.id} · {day(r.at)}{r.photos.length ? ` · ${r.photos.length} photo${r.photos.length === 1 ? '' : 's'}` : ''}{r.seenAfter ? ' · heard again since' : ''}{r.note ? ` · ${r.note}` : ''}</Text>
            {open === r.key ? (
              <View style={{ gap: 6, marginTop: 6 }}>
                {r.photos.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{r.photos.map((f) => <Photo key={f} file={f} size={200} />)}</View> : null}
                {r.lat != null ? <Body small>At {coords(r.lat, r.lon!)}</Body> : null}
                <View style={{ flexDirection: 'row' }}><HudButton danger label="Undo (back into runs)" onPress={() => forgetRecord(r.key)} /></View>
              </View>
            ) : null}
          </View>
        </Pressable>
      ))}
    </Panel>
  );
}

export function AvicideView() {
  const t = useTheme();
  const o = useOsint();
  const s = useAvicide();
  useUnits();
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { if (!o.data && !o.loading) loadOsint(); loadAvicide(); portalStatus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const { all, todo } = useMemo(() => avicideTargets(o.data), [o.data, s.records]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = targetOf(s.current);
  if (!osintSupported() || !avicideSupported()) return <Panel><Heading>AVICIDE</Heading><Body>Avicide reads the master log and saves photos on this computer: it works in the desktop app.</Body></Panel>;
  const exp = async () => { const f = await exportGeoJson(); if (f) setMsg(`Saved ${f}`); };
  return (
    <Screen>
      <Cell flex={2.2}><AvicideMap targets={all} records={s.records} fill /></Cell>
      <Col>
        {s.running && cur ? <Current s={s} t={cur} /> : s.running ? (
          <Panel style={{ gap: 8 }}>
            <Heading>AVICIDE · RUN DONE</Heading>
            <Body>{s.done.length} camera{s.done.length === 1 ? '' : 's'} visited.</Body>
            <View style={{ flexDirection: 'row' }}><HudButton primary label="Close the run" onPress={stopRun} /></View>
          </Panel>
        ) : (
          <Panel style={{ gap: 8 }}>
            <Heading>{`AVICIDE · ${todo.length} TO CHECK`}</Heading>
            <Title label={`${todo.length} TO CHECK`} color={t.fg}>AVICIDE</Title>
            <Body small>Suspected Flock and ALPR cameras from past drives. Rune plans the order from where you are, routes you to each in turn, and at each one you send a photo from your phone to confirm it, or flag it as a false flag. False flags stay out of later runs unless a drive picks the camera up again.</Body>
            {o.loading && !o.data ? <Body mute small>Reading the master log…</Body> : null}
            <View style={{ alignItems: 'flex-start' }}><AvicideButton label="START RUN" count={todo.length} onPress={() => (todo.length ? startRun(todo) : setMsg('No cameras left to check.'))} /></View>
            {s.error ? <Body bad small>{s.error}</Body> : null}
            {msg ? <Body small>{msg}</Body> : null}
            <Text style={[v.label, { color: t.mute }]}>TO CHECK</Text>
            {todo.length === 0 ? <Body mute>{all.length ? 'Every camera in the logs is settled.' : 'No Flock or ALPR cameras in the logs yet.'}</Body> : todo.slice(0, 200).map((x) => (
              <View key={x.key} style={[v.row, { borderColor: 'rgba(255,26,60,0.35)' }]}>
                <Text style={[v.line, { color: t.fg }]} numberOfLines={1}><Text style={{ color: AVICIDE_RED }}>{x.type === 'flock' ? 'FLOCK ' : 'ALPR '}</Text>{x.name || '<no name>'}{x.back ? '  (back)' : ''}</Text>
                <Text style={[v.line, { color: t.mute }]} numberOfLines={1}>{x.id} · {x.seen}× · last {day(x.last)}</Text>
              </View>
            ))}
            <Rule />
            <View style={{ flexDirection: 'row', gap: 8 }}><HudButton label="Export GeoJSON" onPress={exp} /></View>
          </Panel>
        )}
        <Records records={s.records} />
      </Col>
    </Screen>
  );
}

const v = StyleSheet.create({
  label: { fontFamily: MONO_MED, fontSize: 10, letterSpacing: 2 },
  small: { fontFamily: MONO, fontSize: 12, lineHeight: 17 },
  name: { fontFamily: SANS_BOLD, fontSize: 19, lineHeight: 23 },
  big: { fontFamily: MONO_BOLD, fontSize: 22, letterSpacing: 2 },
  pixel: { fontFamily: PIXEL, fontSize: 30, letterSpacing: 1 },
  badge: { fontFamily: PIXEL, fontSize: 15, color: '#000', paddingHorizontal: 7, paddingVertical: 2 },
  grid: { flexDirection: 'row', borderWidth: 1 },
  gridCell: { flex: 1, paddingHorizontal: 10, paddingVertical: 8, gap: 2 },
  num: { fontFamily: SANS_BOLD, fontSize: 26, lineHeight: 30 },
  row: { borderWidth: 1, paddingHorizontal: 9, paddingVertical: 6, backgroundColor: 'rgba(15,15,19,0.9)' },
  line: { fontFamily: MONO, fontSize: 11, lineHeight: 16 },
  input: { fontFamily: MONO, fontSize: 13, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5, backgroundColor: 'rgba(0,0,0,0.4)' },
});
