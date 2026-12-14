// This computer's own radios (desktop/radios.js): Wi-Fi adapters and SDR dongles.
// Shows what is plugged in and what each can do; capture runs through Kismet (local Sigil OS stack).
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Body, Heading, HudButton, Leader, Panel, Tag, useDense } from '../hudkit';
import { MONO_MED, useTheme } from '../ui';
import { BluetoothRolesCard, CaptureCard } from '../local/views';
import { IS_STEAM_DECK, IS_UCONSOLE } from '../platform';
import { BoardArt, equippedTier } from '../profile/art';
import { loadProfile, useProfile } from '../profile/store';
import { tiersFor } from '../profile/xp';
import { CopyCommand } from '../setupcmd';

export type WifiCard = {
  name: string; phy: string; driver: string | null; usb: boolean; mac: string | null; state: string | null; type: string | null;
  chip: string; usbId: string | null; monitor: boolean; bands: string[]; link: boolean;
};
export type Sdr = { id: string; name: string; serial: string | null; port: string };
export type KismetSource = { name: string; iface: string; type: string; running: boolean; packets: number; channel: string; hopping: boolean; error: string | null };
export type Kismet = { installed: boolean; local: boolean; api: boolean; running?: boolean; devices?: number; sources?: KismetSource[]; error?: string };
export type Radios = { wifi: WifiCard[]; sdr: Sdr[]; kismet: Kismet; at: number };

type Bridge = { get(): Promise<Radios | null>; onEvent(cb: (r: Radios) => void): () => void; kismet(on: boolean): Promise<unknown> };
const bridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).runeRadios : undefined);

let state: Radios | null = null;
const listeners = new Set<(r: Radios | null) => void>();
let started = false;
function start() {
  const b = bridge();
  if (!b || started) return;
  started = true;
  const set = (r: Radios) => { state = r; listeners.forEach((l) => l(r)); };
  b.onEvent(set);
  b.get().then((r) => { if (r) set(r); }).catch(() => {});
}

export function useRadios(): Radios | null {
  const [r, setR] = useState<Radios | null>(state);
  useEffect(() => { start(); listeners.add(setR); setR(state); return () => { listeners.delete(setR); }; }, []);
  return r;
}

/** Adapters Kismet can capture with: monitor mode, and not this computer's network link. */
export const captureCards = (r: Radios | null) => (r ? r.wifi.filter((c) => c.monitor && !c.link) : []);

/** What capture looks like for one adapter or SDR, given Kismet's sources. */
function captureText(k: Kismet, iface: string | null, kind: 'wifi' | 'sdr'): string {
  if (!k.local || !k.api || !k.running) return 'Rune capture (above)';
  const src = (k.sources ?? []).find((s) => (kind === 'wifi' ? s.iface === iface || s.iface === `${iface}mon` : /rtl433|ism/.test(s.type + s.name)));
  if (!src) return 'not a Kismet source';
  if (src.error) return `error: ${src.error}`;
  return `${src.running ? 'capturing' : 'starting'}${src.hopping ? ' · hopping' : src.channel ? ` · ch ${src.channel}` : ''} · ${(src.packets ?? 0).toLocaleString()} packets`;
}

function KismetCard({ k }: { k: Kismet }) {
  const t = useTheme();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!k.local) {
    return (
      <View style={[v.card, { borderColor: t.line }]}>
        <View style={v.head}><Text style={[v.title, { color: t.fg }]}>Kismet (optional)</Text><Tag>NOT INSTALLED</Tag></View>
        <Body small>Not needed for wardriving. For deeper analysis (clients, probes, handshakes, more decoders) on 127.0.0.1 only:</Body>
        <CopyCommand command="sudo bash ~/Work/rune/setup/uconsole/install-kismet.sh" />
      </View>
    );
  }
  const run = async (on: boolean) => {
    setBusy(true); setErr(null);
    try { await bridge()!.kismet(on); } catch (e: any) { setErr(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
    finally { setBusy(false); }
  };
  return (
    <View style={[v.card, { borderColor: k.running ? t.acc : t.line }]}>
      <View style={v.head}>
        <Text style={[v.title, { color: t.fg }]}>Kismet (optional)</Text>
        <Tag kind={k.running ? 'lime' : 'plain'}>{!k.api ? 'API DOWN' : k.running ? 'CAPTURING' : 'STOPPED'}</Tag>
        <View style={{ flex: 1 }} />
        {k.running
          ? <HudButton danger label="Stop" disabled={busy || !k.api} onPress={() => run(false)} />
          : <HudButton primary label="Start capture" trailing="▶" disabled={busy || !k.api} onPress={() => run(true)} />}
      </View>
      {err ? <Body bad small>{err}</Body> : null}
      {!k.api ? <Body bad small>{k.error ?? 'sigil-api is not answering on 127.0.0.1'} (systemctl status sigil-api)</Body> : null}
      <Leader label="Devices" value={k.running ? (k.devices ?? 0).toLocaleString() : '—'} />
      <Body mute small>Kismet and Rune capture share the adapter and SDR: start one, the other stops. Logs: /var/lib/sigil/kismet.</Body>
    </View>
  );
}

/** This computer's picture (uConsole, Steam Deck), in the look equipped in Profile > Unlocks. */
function ThisDevice({ board, name }: { board: string; name: string }) {
  const t = useTheme();
  useProfile();
  useEffect(() => { loadProfile(); }, []);
  const tier = equippedTier(board);
  const look = tiersFor(board).find((x) => x.id === tier);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <BoardArt board={board} tier={tier} width={150} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={[v.title, { color: t.fg }]}>{name}</Text>
        {tiersFor(board).length > 1 ? <Body mute small>{`Look: ${look?.label ?? 'Stock'}. Change it in Profile > Unlocks.`}</Body> : null}
      </View>
    </View>
  );
}

/** The cards stacked, or (grid) side by side, each at least 320 wide. */
function Cells({ grid, children }: { grid: boolean; children: React.ReactNode }) {
  if (!grid) return <View style={{ gap: 12 }}>{children}</View>;
  return <View style={v.grid}>{React.Children.toArray(children).map((c, i) => <View key={i} style={v.cell}>{c}</View>)}</View>;
}

export function ThisPcView() {
  const t = useTheme();
  const r = useRadios();
  const dense = useDense();
  if (!bridge()) return <Panel><Heading>THIS COMPUTER</Heading><Body mute>Only on the desktop build.</Body></Panel>;
  return (
    <Panel style={{ gap: 12 }}>
      <Heading>{IS_UCONSOLE ? 'THIS COMPUTER · UCONSOLE' : IS_STEAM_DECK ? 'THIS COMPUTER · STEAM DECK' : 'THIS COMPUTER'}</Heading>
      {IS_UCONSOLE ? <ThisDevice board="uconsole" name="ClockworkPi uConsole" /> : IS_STEAM_DECK ? <ThisDevice board="steam-deck" name="Steam Deck" /> : null}
      <Body>Wi-Fi adapters, Bluetooth and SDRs on this computer. A USB adapter with monitor mode captures every network on every channel. The card that carries your network connection is never used for capture.</Body>
      {!r ? <Body mute>Looking…</Body> : (
        // Dense (uConsole, Deck): the cards side by side, so the window needs less scrolling.
        <Cells grid={dense}>
          <CaptureCard />
          <BluetoothRolesCard />
          <KismetCard k={r.kismet} />
          {r.wifi.map((c) => (
            <View key={c.name} style={[v.card, { borderColor: c.link ? t.line : c.monitor ? t.acc : t.line }]}>
              <View style={v.head}>
                <Text style={[v.title, { color: t.fg }]} numberOfLines={1}>{c.chip}</Text>
                <Tag kind={c.link ? 'plain' : c.monitor ? 'lime' : 'plain'}>{c.link ? 'NETWORK LINK' : c.monitor ? 'CAPTURE READY' : 'NO MONITOR MODE'}</Tag>
              </View>
              <Leader label="Interface" value={`${c.name} · ${c.usb ? 'USB' : 'built in'}${c.driver ? ` · ${c.driver}` : ''}`} />
              <Leader label="Bands" value={c.bands.length ? c.bands.map((b) => `${b} GHz`).join(' · ') : '—'} />
              <Leader label="Mode" value={`${c.type ?? '—'} · ${c.state ?? '—'}`} />
              {!c.link && c.monitor ? <Leader label="Capture" value={captureText(r.kismet, c.name, 'wifi')} /> : null}
            </View>
          ))}
          {r.wifi.length === 0 ? <Body mute>No Wi-Fi adapters. On the uConsole, the AIO's internal USB port is the USB rail: turn USB on in the top bar.</Body> : null}
          {r.sdr.map((d) => (
            <View key={d.port} style={[v.card, { borderColor: t.line }]}>
              <View style={v.head}>
                <Text style={[v.title, { color: t.fg }]}>{d.name}</Text>
                <Tag>SDR</Tag>
              </View>
              <Leader label="USB" value={`${d.id} · port ${d.port}${d.serial ? ` · serial ${d.serial}` : ''}`} />
              <Leader label="Use" value={`rtl_433 sensors · ${captureText(r.kismet, null, 'sdr')}`} />
            </View>
          ))}
        </Cells>
      )}
    </Panel>
  );
}

const v = StyleSheet.create({
  // Each card at least 320 wide: two a row in a wide window, one in a narrow one.
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'flex-start' },
  cell: { flexGrow: 1, flexBasis: 320 },
  card: { borderWidth: 1, borderLeftWidth: 4, padding: 12, gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontFamily: MONO_MED, fontSize: 16, letterSpacing: 0.6, flexShrink: 1 },
});
