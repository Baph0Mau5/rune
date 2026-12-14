import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { api, Conn, Device, loadConn, LogFile, post, saveConn, Spectrum, Status } from './api';
import { GPS_SUPPORTED, phoneGpsRunning, startPhoneGps, stopPhoneGps } from './gps';
import { confirmAction, IS_DESKTOP, notify, saveLog, setKeepAwake } from './platform';
import { BAUDS, connectDongle, desktopBridge, disconnectDongle, DONGLE_SUPPORTED, DongleState, isLikelyGps, labelPickerPort, PickerPort, subscribeDongle } from './dongle';
import { ago, Btn, Card, Chip, fmtBytes, fmtDur, Row, s, Txt, useTheme } from './ui';
import { height, useUnits } from './units';
import { coords, deviceName, mac } from './privacy';

const run = async (fn: () => Promise<unknown>) => {
  try { await fn(); } catch (e: any) { notify('SIGIL', String(e?.message ?? e)); }
};

// ------------------------------------------------------------------ Live
export function LiveScreen({ st }: { st: Status | null }) {
  const t = useTheme();
  const [busy, setBusy] = useState('');
  if (!st) return <Card><Txt mute>Waiting for the wardriver…</Txt></Card>;
  const up = st.sources.filter((x) => x.running).length;
  const act = (name: string, fn: () => Promise<unknown>) => async () => { setBusy(name); await run(fn); setBusy(''); };
  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <Card title="Overview">
        <View style={s.wrap}>
          {[[st.kismet.devices ?? '–', 'devices'], [`${up}/${st.sources.length}`, 'sources up'],
            [fmtBytes(st.disk?.free), 'disk free'], [fmtDur(st.kismet.uptime), 'capturing']].map(([v, l]) => (
            <View key={String(l)} style={{ minWidth: '45%', flexGrow: 1, paddingVertical: 4 }}>
              <Txt size={24} bold>{v}</Txt><Txt mute size={12}>{l}</Txt>
            </View>))}
        </View>
        {st.storage === 'ram' && <Txt bad size={13}>Logs are in RAM. Add a partition labelled SIGIL_DATA to keep them.</Txt>}
        {!st.kismet.ok && <Txt bad size={13}>Kismet not reachable: {st.kismet.error}</Txt>}
      </Card>
      <Card title="By radio type">
        {st.phys.length ? st.phys.map((p, i) => (
          <Row key={p.phy} first={i === 0}><Txt style={s.grow}>{p.phy}</Txt><Chip>{p.devices} dev</Chip><Chip>{p.packets} pkt</Chip></Row>
        )) : <Txt mute>Nothing heard yet</Txt>}
      </Card>
      <Card title="Capture sources">
        {st.sources.length ? st.sources.map((x, i) => (
          <Row key={x.uuid} first={i === 0}>
            <View style={s.grow}>
              <Txt bold>{x.name}</Txt>
              <Txt mute size={12} lines={1}>{x.type} · {x.iface} · {x.hopping ? 'hopping' : `ch ${x.channel}`} · {x.packets ?? 0} pkt</Txt>
              {x.error ? <Txt bad size={12}>{x.error}</Txt> : null}
            </View>
            <Btn title={x.running ? 'Stop' : 'Start'} busy={busy === x.uuid}
              onPress={act(x.uuid, () => post(`/api/sources/${x.uuid}/${x.running ? 'close' : 'open'}`))} />
          </Row>
        )) : <Txt mute>No capture hardware detected. Plug in adapters and tap Rescan.</Txt>}
        <View style={[s.wrap, { marginTop: 10 }]}>
          <Btn title="Rescan hardware" busy={busy === 'rescan'} onPress={act('rescan', async () => {
            const r = await post<{ added: string[] }>('/api/sources/rescan');
            notify('Rescan', r.added.length ? `Added:\n${r.added.join('\n')}` : 'Nothing new found');
          })} />
          <Btn title="Restart Kismet" busy={busy === 'restart'} onPress={act('restart', () => post('/api/kismet/restart'))} />
        </View>
      </Card>
      {st.companions && (st.companions.devices.length > 0 || st.companions.total > 0) && (
        <Card title="Companion boards">
          {st.companions.devices.length ? st.companions.devices.map((c, i) => (
            <Row key={c.id} first={i === 0}>
              <View style={s.grow}>
                <Txt bold>{c.name || c.hardware || c.chip || c.kind}
                  {'  '}<Txt mute size={12}>{c.kind}{c.band ? ` · ${c.band}` : ''}{c.gps ? ' · GPS' : ''}</Txt>
                </Txt>
                <Txt mute size={12} lines={1}>
                  {(c.transport || '').replace(/^.*\//, '')}{c.firmware ? ` · ${c.firmware}` : ''}
                  {` · ${c.wifi ?? 0} wifi / ${c.ble ?? 0} ble`}
                </Txt>
                {c.error ? <Txt bad size={12} lines={2}>{c.error}</Txt> : c.last ? <Txt mute size={12} lines={1}>{c.last}</Txt> : null}
              </View>
              <Chip color={c.connected ? t.acc : t.bad}>{c.connected ? 'on' : 'off'}</Chip>
            </Row>
          )) : <Txt mute>Scanning for boards…</Txt>}
          <Txt mute size={12} style={{ marginTop: 8 }}>
            {st.companions.total} detections{st.companions.fix ? ` · GPS ${st.companions.fix.fix}D (${st.companions.fix.age}s old)` : ''}
            {st.companions.csv ? ` · esp/${st.companions.csv}` : ''}
          </Txt>
        </Card>
      )}
      <Card title="Radios">
        {st.wifi_hw.map((w, i) => (
          <Row key={w.iface} first={i === 0}>
            <Txt style={s.grow}>{w.iface} <Txt mute size={12}>{w.driver} · {w.usb ? 'USB' : 'internal'}</Txt></Txt>
            <Chip color={w.iface === st.control_iface ? t.acc : undefined}>{w.iface === st.control_iface ? 'control AP' : 'capture'}</Chip>
          </Row>
        ))}
      </Card>
    </ScrollView>
  );
}

// ------------------------------------------------------------------ Devices
const WINDOWS = [[60, '1m'], [300, '5m'], [3600, '1h'], [86400, '24h']] as const;

export function DevicesScreen({ st }: { st: Status | null }) {
  const t = useTheme();
  const [rows, setRows] = useState<Device[]>([]);
  const [since, setSince] = useState(300);
  const [phy, setPhy] = useState('');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await api<Device[]>(`/api/devices?since=${since}${phy ? `&phy=${encodeURIComponent(phy)}` : ''}`, { timeoutMs: 15000 }));
      setErr('');
    } catch (e: any) { setErr(e.message); }
    setLoading(false);
  }, [since, phy]);
  useEffect(() => { load(); const i = setInterval(load, 10000); return () => clearInterval(i); }, [load]);

  const f = q.toLowerCase();
  const shown = rows.filter((d) => !f || `${d.mac} ${d.name} ${d.manuf} ${d.type}`.toLowerCase().includes(f));
  return (
    <FlatList
      contentContainerStyle={{ padding: 16 }}
      data={shown}
      keyExtractor={(d) => `${d.phy}/${d.mac}`}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
      ListHeaderComponent={<View style={{ gap: 8, marginBottom: 8 }}>
        <View style={s.wrap}>
          {WINDOWS.map(([v, l]) => <Btn key={v} title={l} primary={since === v} onPress={() => setSince(v)} />)}
        </View>
        <View style={s.wrap}>
          {['', ...(st?.phys.map((p) => p.phy) ?? [])].map((p) => <Btn key={p || 'all'} title={p || 'All'} primary={phy === p} onPress={() => setPhy(p)} />)}
        </View>
        <TextInput value={q} onChangeText={setQ} placeholder="Filter by MAC, name, vendor" placeholderTextColor={t.mute}
          autoCapitalize="none" style={[st_.input, { color: t.fg, borderColor: t.line, backgroundColor: t.card }]} />
        <Txt mute size={12}>{err || `${shown.length} devices`}</Txt>
      </View>}
      renderItem={({ item: d }) => (
        <View style={[st_.dev, { backgroundColor: t.card, borderColor: t.line }]}>
          <View style={s.grow}>
            <Txt bold lines={1}>{d.name ? deviceName(d.name) : mac(d.mac)}</Txt>
            <Txt mono mute lines={1}>{mac(d.mac)}{d.manuf ? ` · ${d.manuf}` : ''}</Txt>
            <Txt mute size={12}>{d.phy} · {d.type}{d.channel ? ` · ch ${d.channel}` : ''} · {ago(d.last)} ago</Txt>
          </View>
          <Chip>{d.signal ? `${d.signal} dBm` : '—'}</Chip>
        </View>
      )}
    />
  );
}

// ------------------------------------------------------------------ Spectrum
export function SpectrumScreen({ st }: { st: Status | null }) {
  const t = useTheme();
  const [dev, setDev] = useState<'hackrf' | 'rtl'>('hackrf');
  const [lo, setLo] = useState('1');
  const [hi, setHi] = useState('6000');
  const [bin, setBin] = useState(1_000_000);
  const [spec, setSpec] = useState<Spectrum>({ freqs: [], power: [] });
  const [busy, setBusy] = useState(false);
  const sweeping = !!st?.sweep.running;

  useEffect(() => {
    if (!st?.sweep.file) return;
    const pull = () => api<Spectrum>('/api/sweep/latest?points=120').then(setSpec).catch(() => {});
    pull(); const i = setInterval(pull, 3000); return () => clearInterval(i);
  }, [st?.sweep.file]);

  const min = spec.power.length ? Math.min(...spec.power) : 0;
  const max = spec.power.length ? Math.max(...spec.power) : 1;
  const sw = st?.sweep;
  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <Card title="Wideband sweep">
        <View style={s.wrap}>
          <Btn title="HackRF 1–6000 MHz" primary={dev === 'hackrf'} onPress={() => { setDev('hackrf'); setHi('6000'); }} />
          <Btn title="RTL-SDR 24–1766 MHz" primary={dev === 'rtl'} onPress={() => { setDev('rtl'); setLo('24'); setHi('1766'); }} />
        </View>
        <View style={[s.wrap, { marginVertical: 8, alignItems: 'center' }]}>
          <TextInput value={lo} onChangeText={setLo} keyboardType="number-pad" style={[st_.num, { color: t.fg, borderColor: t.line }]} />
          <Txt mute>to</Txt>
          <TextInput value={hi} onChangeText={setHi} keyboardType="number-pad" style={[st_.num, { color: t.fg, borderColor: t.line }]} />
          <Txt mute>MHz</Txt>
        </View>
        <View style={s.wrap}>
          {[[100_000, '100 kHz'], [1_000_000, '1 MHz'], [5_000_000, '5 MHz']].map(([v, l]) =>
            <Btn key={v} title={`bin ${l}`} primary={bin === v} onPress={() => setBin(v as number)} />)}
        </View>
        <View style={[s.wrap, { marginTop: 10 }]}>
          <Btn title={sweeping ? 'Restart sweep' : 'Start sweep'} primary busy={busy} onPress={async () => {
            setBusy(true); await run(() => post('/api/sweep/start', { device: dev, lo_mhz: +lo, hi_mhz: +hi, bin_hz: bin })); setBusy(false);
          }} />
          <Btn title="Stop" disabled={!sweeping} onPress={() => run(() => post('/api/sweep/stop'))} />
        </View>
        <Txt mono mute size={13} style={{ marginTop: 8 }}>
          {sw?.running ? `Sweeping ${sw.params?.lo_mhz}–${sw.params?.hi_mhz} MHz → ${sw.file} (${fmtBytes(sw.bytes)})` : sw?.error ?? 'Idle'}
        </Txt>
      </Card>
      <Card title="Latest power (max-hold per bin)">
        {spec.power.length ? <>
          <View style={st_.chart}>
            {spec.power.map((p, i) => (
              <View key={i} style={{ flex: 1, height: `${Math.max(2, ((p - min) / (max - min || 1)) * 100)}%`, backgroundColor: t.acc }} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Txt mute size={11}>{spec.freqs[0]} MHz</Txt><Txt mute size={11}>{min.toFixed(0)}…{max.toFixed(0)} dB</Txt>
            <Txt mute size={11}>{spec.freqs[spec.freqs.length - 1]} MHz</Txt>
          </View>
        </> : <Txt mute>No sweep data yet</Txt>}
      </Card>
    </ScrollView>
  );
}

// ------------------------------------------------------------------ Logs
export function LogsScreen() {
  const [files, setFiles] = useState<LogFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    setLoading(true); await run(async () => setFiles(await api<LogFile[]>('/api/logs'))); setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const share = async (path: string) => {
    setBusy(path);
    await run(async () => saveLog(await loadConn(), path));
    setBusy('');
  };

  return (
    <FlatList
      contentContainerStyle={{ padding: 16 }}
      data={files}
      keyExtractor={(f) => f.path}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
      ListEmptyComponent={<Txt mute>No logs yet</Txt>}
      renderItem={({ item: f }) => (
        <Card>
          <Txt mono lines={2}>{f.path}</Txt>
          <Txt mute size={12}>{fmtBytes(f.size)} · {new Date(f.mtime * 1000).toLocaleString()}</Txt>
          <View style={[s.wrap, { marginTop: 8 }]}>
            <Btn title={IS_DESKTOP ? 'Download' : 'Save / share'} busy={busy === f.path} onPress={() => share(f.path)} />
            {f.path.endsWith('.kismet') && <Btn title="Make WiGLE CSV" busy={busy === `w:${f.path}`} onPress={async () => {
              setBusy(`w:${f.path}`);
              await run(async () => {
                const r = await post<{ rc: number; out: string; file: string }>('/api/export/wigle', { path: f.path });
                notify('WiGLE export', r.rc === 0 ? `Created ${r.file}` : r.out);
              });
              setBusy(''); load();
            }} />}
          </View>
        </Card>
      )}
    />
  );
}

// ------------------------------------------------------------------ Settings
export function SettingsScreen({ onSaved }: { onSaved: () => void }) {
  const t = useTheme();
  const [conn, setConn] = useState<Conn>({ host: '', key: '' });
  const [gps, setGps] = useState(false);
  const [awake, setAwake] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { loadConn().then(setConn); phoneGpsRunning().then(setGps); }, []);

  return (
    <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
      <Card title="Connection">
        <Txt mute size={13}>Join the wardriver's Wi-Fi ("sigil"), or plug in over USB tethering / Ethernet and use its IP.</Txt>
        <Txt size={13} style={{ marginTop: 10 }}>Address</Txt>
        <TextInput value={conn.host} onChangeText={(host) => setConn({ ...conn, host })} autoCapitalize="none" autoCorrect={false}
          placeholder="10.7.7.7" placeholderTextColor={t.mute} style={[st_.input, { color: t.fg, borderColor: t.line }]} />
        <Txt size={13} style={{ marginTop: 10 }}>API key (printed by build.sh)</Txt>
        <TextInput value={conn.key} onChangeText={(key) => setConn({ ...conn, key })} autoCapitalize="none" autoCorrect={false}
          secureTextEntry style={[st_.input, { color: t.fg, borderColor: t.line }]} />
        <View style={[s.wrap, { marginTop: 10 }]}>
          <Btn title="Save & connect" primary onPress={async () => {
            await saveConn(conn);
            try { await api('/api/status'); setMsg('Connected'); onSaved(); } catch (e: any) { setMsg(e.status === 401 ? 'Wrong API key' : e.message); }
          }} />
        </View>
        {msg ? <Txt mute size={13} style={{ marginTop: 6 }}>{msg}</Txt> : null}
      </Card>
      {DONGLE_SUPPORTED && <DongleCard />}
      {GPS_SUPPORTED && <Card title="Phone as GPS">
        <Row first>
          <Txt style={s.grow}>Send this phone's GPS to the wardriver (keeps running with the screen off)</Txt>
          <Switch value={gps} onValueChange={async (on) => {
            if (on) { const err = await startPhoneGps(); if (err) { notify('GPS', err); return; } } else await stopPhoneGps();
            setGps(on);
          }} />
        </Row>
        <Txt mute size={12}>A USB GPS plugged into the wardriver is used automatically. Kismet uses the best fix available.</Txt>
      </Card>}
      {!IS_DESKTOP && <Card title="Display">
        <Row first>
          <Txt style={s.grow}>Keep screen on (dash-mount mode)</Txt>
          <Switch value={awake} onValueChange={(on) => { setKeepAwake(on); setAwake(on); }} />
        </Row>
      </Card>}
      <Card title="Power">
        <View style={s.wrap}>
          {(['reboot', 'poweroff'] as const).map((a) => (
            <Btn key={a} title={a === 'reboot' ? 'Reboot wardriver' : 'Shut down wardriver'} danger={a === 'poweroff'} onPress={() =>
              confirmAction('Confirm', a === 'reboot' ? 'Reboot the wardriver?' : 'Shut down the wardriver? Logs are flushed first.',
                () => run(() => post(`/api/system/${a}`)))} />
          ))}
        </View>
      </Card>
    </ScrollView>
  );
}

// ------------------------------------------------------------------ GPS dongle (desktop)
function DongleCard() {
  useUnits();
  const t = useTheme();
  const [d, setD] = useState<DongleState | null>(null);
  const [baud, setBaud] = useState(9600);
  const [ports, setPorts] = useState<PickerPort[] | null>(null);
  useEffect(() => subscribeDongle((s) => { setD(s); setBaud(s.baud); }), []);
  useEffect(() => desktopBridge?.onSerialPorts((p) => setPorts(p)), []);
  const choose = (id: string) => { setPorts(null); desktopBridge?.chooseSerialPort(id); };
  if (!d) return null;
  const on = d.status === 'reading' || d.status === 'connecting';
  const f = d.fix;
  const sorted = ports ? [...ports].sort((a, b) => Number(isLikelyGps(b)) - Number(isLikelyGps(a))) : null;
  return (
    <Card title="GPS dongle on this computer">
      <Txt mute size={13}>Plug a USB GPS into this computer. Its position is sent to the wardriver
        and used to geotag captures. A GPS plugged into the wardriver itself also works without this.</Txt>
      <View style={[s.wrap, { marginTop: 10 }]}>
        {BAUDS.map((b) => <Btn key={b} title={`${b}`} primary={baud === b} disabled={on} onPress={() => setBaud(b)} />)}
      </View>
      <View style={[s.wrap, { marginTop: 8 }]}>
        {on ? <Btn title="Disconnect" onPress={() => disconnectDongle()} />
            : <Btn title="Connect GPS dongle" primary busy={d.status === 'choosing' && !sorted} onPress={() => connectDongle(baud)} />}
      </View>
      {sorted && <View style={{ marginTop: 10 }}>
        <Txt bold>Choose the GPS port</Txt>
        {sorted.length ? sorted.map((p, i) => (
          <Row key={p.portId} first={i === 0}>
            <Txt style={s.grow}>{labelPickerPort(p)}{isLikelyGps(p) ? '  ·  likely GPS' : ''}</Txt>
            <Btn title="Use" primary={i === 0} onPress={() => choose(p.portId)} />
          </Row>
        )) : <Txt mute>No serial ports found. Is the dongle plugged in?</Txt>}
        <View style={[s.wrap, { marginTop: 6 }]}><Btn title="Cancel" onPress={() => choose('')} /></View>
      </View>}
      <View style={{ marginTop: 10, gap: 2 }}>
        {d.port && <Txt mono size={13}>{d.port} @ {d.baud}</Txt>}
        {d.status === 'reading' && <Txt mono size={13} style={{ color: f?.valid ? t.acc : t.mute }}>
          {f?.valid ? `Fix ${coords(f.lat, f.lon)}${f.alt != null ? ` · ${height(f.alt)}` : ''}${f.sats != null ? ` · ${f.sats} sats` : ''}`
                    : d.sentences ? `Searching for satellites… (${f?.sats ?? 0} in view)` : 'Waiting for data…'}
        </Txt>}
        {d.status === 'reading' && <Txt mute size={12}>{d.sent} fixes sent to wardriver{d.lastSendError ? `, last send failed: ${d.lastSendError}` : ''}</Txt>}
        {d.error && <Txt bad size={13}>{d.error}</Txt>}
      </View>
    </Card>
  );
}

const st_ = StyleSheet.create({
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, marginTop: 4, fontSize: 15 },
  num: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, minWidth: 80, fontSize: 15 },
  dev: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 12, marginBottom: 8 },
  chart: { height: 180, flexDirection: 'row', alignItems: 'flex-end', gap: 1, marginBottom: 6 },
});
