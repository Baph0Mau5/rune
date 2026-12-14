// War Rig > ADS-B: the SDRs and their decoders, and every aircraft heard on 1090 MHz.
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Body, Col, Heading, HudButton, Leader, Panel, Screen, Tag } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { AdsbState, adsbSupported, altText, getAdsb, label, onMap, runAdsb, startAdsbFeed, subscribeAdsb, typeText, uploadAdsb } from './store';
import { setSdrRole, useSdrRole } from '../radios/sdrrole';
import { SetupCommand } from '../setupcmd';
import { logDir } from '../logroot';

const SERVICE: Record<string, string> = { wdgwars: 'WDGWars', wardrift: 'WarDrift' };

export function useAdsb(): AdsbState {
  const [s, setS] = useState(getAdsb());
  useEffect(() => { startAdsbFeed(); return subscribeAdsb(setS); }, []);
  return s;
}
const ago = (at: number) => { const s = Math.max(0, Math.round((Date.now() - at) / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`; };
const KIND: Record<string, string> = { rtlsdr: 'RTL-SDR', hackrf: 'HackRF', portapack: 'PortaPack', none: '' };

export function AdsbView() {
  const t = useTheme();
  const s = useAdsb();
  const role = useSdrRole();
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, []);
  if (!adsbSupported()) return <Panel><Heading>ADS-B</Heading><Body mute>Only on the desktop build.</Body></Panel>;
  const st = s.status;
  const positioned = s.aircraft.filter((a) => onMap(a)).length;
  return (
    <Screen>
      <Col>
        <Panel>
          <Heading>ADS-B RECEIVERS</Heading>
          <Body small>Aircraft on 1090 MHz, decoded by dump1090-fa on every SDR plugged into this computer at once (an RTL-SDR, and a HackRF or PortaPack in HackRF mode). Registration and type come from FlightAware's aircraft database, offline.</Body>
          {role === 'subghz' && (st?.present ?? []).some((p) => p.kind === 'rtlsdr') ? (
            <View style={v.row}>
              <Body small>The RTL-SDR is doing Sub-GHz. One dongle does one job at a time.</Body>
              <HudButton label="Use it for ADS-B" onPress={async () => { await setSdrRole('adsb'); if (st?.running) runAdsb(true); }} />
            </View>
          ) : null}
          <View style={v.row}>
            {st?.running ? <HudButton danger label="Stop" disabled={s.busy} onPress={() => runAdsb(false)} />
              : <HudButton primary label="Start" trailing="▶" disabled={s.busy || !st?.installed} onPress={() => runAdsb(true)} />}
          </View>
          {s.error ? <Body bad small>{s.error}</Body> : null}
          {st && !st.installed ? (
            <>
              <Body bad small>dump1090-fa is not installed yet. Click to install it in a terminal (on a Steam Deck, from Desktop Mode):</Body>
              <SetupCommand name="install-adsb" command={st.installCmd ?? 'bash ~/.local/share/rune/setup/install-adsb.sh'} />
            </>
          ) : null}
          {st && st.installed && !st.db ? (
            <>
              <Body small>No aircraft database: types and registrations stay blank. Installing again adds it:</Body>
              <SetupCommand name="install-adsb" command={st.installCmd ?? 'bash ~/.local/share/rune/setup/install-adsb.sh'} />
            </>
          ) : null}
          {(st?.present ?? []).length === 0 ? <Body mute small>No SDR plugged in.</Body> : null}
          {(st?.present ?? []).map((p) => {
            const d = st?.decoders.find((x) => x.kind === p.kind);
            return (
              <View key={p.kind} style={[v.card, { borderColor: d?.state === 'running' ? t.acc : d?.state === 'error' ? t.bad : t.line }]}>
                <View style={v.head}>
                  <Text style={[v.title, { color: t.fg }]} numberOfLines={1}>{p.name}</Text>
                  <Tag kind={d?.state === 'running' ? 'lime' : d?.state === 'error' ? 'pink' : 'plain'}>{(d?.state ?? 'stopped').toUpperCase()}</Tag>
                </View>
                {d?.error ? <Body bad small>{d.error}</Body> : null}
                {d?.state === 'running' ? <Body mute small>{`${(d.count ?? 0)} aircraft · ${(d.messages ?? 0).toLocaleString()} messages`}</Body> : null}
              </View>
            );
          })}
        </Panel>
        <Panel>
          <Heading>LOG</Heading>
          <Leader label="Rows this session" value={(st?.logged ?? 0).toLocaleString()} />
          <Leader label="Session file" value={st?.file ? `${logDir('adsb')}/${st.file}` : '—'} />
          <Leader label="Master log" value={st?.master ? `${st.master}/adsb.csv` : 'not found: rows wait'} />
          <Body mute small>One row when an aircraft is first placed, then at most every 30 s. They show on SIGINT &gt; Map under ADS-B.</Body>
          {st?.writeError ? <Body bad small>Could not write: {st.writeError}</Body> : null}
        </Panel>
        <Panel>
          <Heading>UPLOADS</Heading>
          <Body mute small>Each aircraft's first sighting per UTC day goes once to WDGWars, WarDrift and any endpoint set to ADS-B JSON (keys: Settings &gt; API Keys). Runs when ADS-B stops and every 30 minutes while it listens. WarDrift only credits sightings under 72 hours old.</Body>
          {Object.keys(s.upload?.pending ?? { wdgwars: 0, wardrift: 0 }).map((k) => {
            const r = s.upload?.last[k];
            return (
              <View key={k} style={{ gap: 1 }}>
                <Leader label={SERVICE[k] ?? 'Your endpoint'} value={`${s.upload?.pending[k] ?? 0} waiting`} />
                {r ? <Body small bad={!r.ok} good={r.ok}>{new Date(r.at).toLocaleTimeString()}: {r.text}</Body> : null}
              </View>
            );
          })}
          <View style={v.row}><HudButton primary label={s.upload?.busy ? 'Uploading…' : 'Upload now'} disabled={!!s.upload?.busy} onPress={() => uploadAdsb()} /></View>
        </Panel>
      </Col>
      <Panel flex={2}>
        <Heading>{`AIRCRAFT · ${s.aircraft.length} HEARD · ${positioned} ON THE MAP`}</Heading>
        {s.aircraft.length === 0 ? <Body mute>{st?.running ? 'Listening… aircraft show up here as they are heard.' : 'Press Start to listen.'}</Body> : null}
        {s.aircraft.map((a) => (
          <View key={a.hex} style={[v.ac, { borderColor: a.emergency ? t.bad : onMap(a) ? 'rgba(200,255,46,0.35)' : 'rgba(255,255,255,0.08)' }]}>
            <View style={v.head}>
              <Text style={[v.call, { color: t.fg }]}>{label(a)}</Text>
              <Text style={[v.line, { color: t.mute }]}>{a.hex}{a.reg && a.flight ? ` · ${a.reg}` : ''}</Text>
              {a.emergency ? <Tag kind="pink">{a.emergency.toUpperCase()}</Tag> : null}
              <View style={{ flex: 1 }} />
              <Text style={[v.line, { color: t.mute }]}>{ago(a.seenAt)} · {KIND[a.source] ?? a.source}{a.rssi != null ? ` · ${a.rssi.toFixed(1)} dBFS` : ''}</Text>
            </View>
            <Text style={[v.line, { color: t.fg }]} numberOfLines={1}>{typeText(a)}</Text>
            <Text style={[v.line, { color: t.mute }]} numberOfLines={1}>
              {altText(a)}{a.gs != null ? ` · ${Math.round(a.gs)} kt` : ''}{a.track != null ? ` · ${Math.round(a.track)}°` : ''}{a.vrate ? ` · ${a.vrate > 0 ? '↑' : '↓'}${Math.abs(a.vrate)} ft/min` : ''}{a.squawk ? ` · squawk ${a.squawk}` : ''}{onMap(a) ? ` · ${a.lat!.toFixed(4)}, ${a.lon!.toFixed(4)}` : ' · no position yet'}
            </Text>
          </View>
        ))}
      </Panel>
    </Screen>
  );
}

const v = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  card: { borderWidth: 1, borderLeftWidth: 4, padding: 10, gap: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  title: { fontFamily: MONO_MED, fontSize: 14, flexShrink: 1 },
  ac: { borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6, gap: 1, marginBottom: 4, backgroundColor: 'rgba(0,0,0,0.3)' },
  call: { fontFamily: MONO_MED, fontSize: 14 },
  line: { fontFamily: MONO, fontSize: 11, lineHeight: 16 },
});
