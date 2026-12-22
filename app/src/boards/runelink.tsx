// War Rig > Rune Link: the Rune Link dongles in use and the boards each holds, the devices that can
// run Rune Link, and switching a T-Dongle between Rune Link and sigil-sense (the T-Dongle bundle
// holds both; tdongle-bundle in sigil-sense).
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Body, Heading, HudButton, Panel, Rule, Tag } from '../hudkit';
import { useTheme } from '../ui';
import { assignToLink, balanceLinks, disconnectBoard, sendTo } from './link';
import { capacityText, deviceName, prettyBoard } from './names';
import type { BoardLive, RuneLinkDongle } from './types';
import { useLink } from './views';
import { mac, macTail } from '../privacy';
import { goTo } from '../nav';

// Devices Rune Link is built for (sigil-sense firmware/rune-link/build.sh), and whether the T-Dongle
// bundle (Rune Link + sigil-sense, switchable) exists for them.
const CAN_RUN: { board: string; links: number; bundle: boolean }[] = [
  { board: 'lilygo-t-dongle-c5', links: 20, bundle: true },
  { board: 'lilygo-t-dongle-s3', links: 9, bundle: true },
  { board: 'xiao-esp32c5', links: 20, bundle: false },
  { board: 'xiao-esp32s3', links: 9, bundle: false },
];
const BUNDLE_BOARDS = new Set(CAN_RUN.filter((d) => d.bundle).map((d) => d.board));

// Windows has no board Bluetooth of its own in Rune (desktop/ble.js): boards need a Rune Link there.
const WINDOWS = typeof navigator !== 'undefined' && /Windows/.test(navigator.userAgent || '');
const tail = (m: string) => macTail(m.replace(/:/g, '').slice(-4));
const STATE: Record<string, string> = { connected: 'connected', connecting: 'connecting', waiting: 'not in range', pairing: 'pairing', error: 'error', off: 'off' };

/** Buttons that drop or switch links act on the first press (no "press again"): one press on a
 *  touchscreen, mouse or controller. `armed` stays null, so the buttons keep their own labels. */
function useArm(): [string | null, (k: string, run: () => void) => void] {
  return [null, (_k: string, run: () => void) => run()];
}

/** Which Rune Link a board uses: Auto, or one dongle picked by hand (it then waits for that one). */
function AssignRow({ address, pinnedTo, all }: { address: string; pinnedTo: string | null; all: RuneLinkDongle[] }) {
  if (all.length < 2 && !pinnedTo) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', paddingLeft: 14 }}>
      <Body mute small>Link through</Body>
      <HudButton label="Auto" primary={!pinnedTo} onPress={() => { if (pinnedTo) assignToLink(address, null); }} />
      {all.map((x) => (
        <HudButton key={x.mac} label={tail(x.mac)} primary={pinnedTo === x.mac} disabled={pinnedTo !== x.mac && x.used >= x.max}
          onPress={() => { if (pinnedTo !== x.mac) assignToLink(address, x.mac); }} />
      ))}
    </View>
  );
}

function DongleCard({ d, all, boards, armed, press, onError }: {
  d: RuneLinkDongle; all: RuneLinkDongle[]; boards: Record<string, BoardLive>; armed: string | null; press: (k: string, run: () => void) => void; onError: (e: string) => void;
}) {
  const t = useTheme();
  const held = d.boards ?? [];
  const toNode = () => {
    const b = typeof window !== 'undefined' ? (window as any).runeBle : undefined;
    if (!b?.runeLinkMode) { onError('Switching needs the desktop app.'); return; }
    b.runeLinkMode(d.port, 'node').catch((e: any) => onError(String(e?.message ?? e)));
  };
  return (
    <View style={{ gap: 6, borderWidth: 1, borderColor: d.used >= d.max ? t.bad : t.acc, padding: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ color: t.fg, fontSize: 16 }}>{prettyBoard(d.board)}<Text style={{ color: t.mute }}>{`  ${tail(d.mac)}`}</Text></Text>
        <Tag kind="lime">RUNE LINK</Tag>
        <Tag kind={d.used >= d.max ? 'pink' : 'plain'}>{`${d.used}/${d.max} LINKS`}</Tag>
      </View>
      <Body mute small>{`Rune Link ${d.ver} · ${d.chip.toUpperCase()} · ${d.up != null ? `up ${Math.round(d.up / 60)} min` : ''}${d.rst ? ` · last reset ${d.rst}` : ''}`}</Body>
      <Body mute small>{capacityText(d.chip, d.max)}</Body>
      {held.length ? held.map((x) => {
        const b = boards[x.address];
        const dev = b ? deviceName(b) : '';
        return (
          <View key={x.address} style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Body small style={{ flex: 1 }}>{`› ${b?.name ?? mac(x.address)}${dev ? `  ${dev}` : ''} · ${STATE[x.state] ?? x.state}`}</Body>
              {x.pinned ? <Tag kind="violet">ASSIGNED</Tag> : null}
              <HudButton label={armed === `dc:${x.address}` ? 'Press again' : 'Disconnect'} onPress={() => press(`dc:${x.address}`, () => disconnectBoard(x.address))} />
            </View>
            <AssignRow address={x.address} pinnedTo={x.pinned ? d.mac : null} all={all} />
          </View>
        );
      }) : <Body mute small>No boards on this one yet. Auto boards go to the Rune Link with the most free links.</Body>}
      {d.bundle ? (
        <View style={{ gap: 4 }}>
          <HudButton label={armed === `node:${d.port}` ? 'Press again to switch' : 'Switch to sigil-sense node'} onPress={() => press(`node:${d.port}`, toNode)} />
          <Body mute small>{held.length ? `Its ${held.length} board${held.length === 1 ? '' : 's'} move to another Rune Link if one has room, otherwise to this computer's Bluetooth. ` : ''}It restarts as a sigil-sense node and shows up in the boards above; switch it back below.</Body>
        </View>
      ) : <View style={{ gap: 6 }}><Body mute small>This dongle runs Rune Link only. Flash the T-Dongle bundle to switch it between Rune Link and sigil-sense.</Body><View style={{ flexDirection: 'row' }}><HudButton label="Flasher" trailing="→" onPress={() => goTo('flasher', 'flash')} /></View></View>}
    </View>
  );
}

export function RuneLinkView() {
  const t = useTheme();
  const s = useLink();
  const [armed, press] = useArm();
  const [err, setErr] = useState<string | null>(null);
  if (!s.supported) return <Panel><Heading>RUNE LINK</Heading><Body>Rune Link works in the Linux desktop app.</Body></Panel>;
  const dongles = s.runeLink?.links ?? [];
  // T-Dongles running sigil-sense (connected as boards) that could be Rune Links instead.
  const nodes = Object.values(s.boards).filter((b) => b.info && BUNDLE_BOARDS.has(b.info.board));
  return (
    <Panel style={{ gap: 12 }}>
      <Heading>RUNE LINK</Heading>
      <Body>A Rune Link is a USB dongle that holds the Bluetooth links to your boards, so this computer's own Bluetooth stays free for wardriving. Plug in more than one and Rune shares the boards between them; each board stays on the dongle it paired with.</Body>
      {err ? <Body bad small>{err}</Body> : null}

      <Rule />
      <Text style={{ color: t.acc2 }}>YOUR RUNE LINKS</Text>
      {dongles.length > 1 ? (
        <View style={{ gap: 4 }}>
          <Body mute small>Each board is on Auto (its last Rune Link, else the one with the most room) or assigned to one Link by hand. An assigned board waits for its Link when that one is unplugged.</Body>
          <View style={{ flexDirection: 'row' }}>
            <HudButton label="Balance Auto boards" onPress={() => balanceLinks()} />
          </View>
          <Body mute small>Spreads the Auto boards evenly over the Links, Biscuits and Flippers first: a Sigil board moved to another Link pairs again (restart it, then type its code within 2 minutes).</Body>
        </View>
      ) : null}
      {dongles.length ? dongles.map((d) => <DongleCard key={d.port} d={d} all={dongles} boards={s.boards} armed={armed} press={press} onError={setErr} />)
        : <Body mute small>{WINDOWS ? 'None plugged in. On Windows, Bluetooth boards connect through a Rune Link: plug one in.' : "None plugged in: boards link through this computer's Bluetooth."}</Body>}
      {(s.runeLink?.waitingFor ?? []).length ? (
        <View style={{ gap: 6, borderWidth: 1, borderColor: t.line, padding: 12 }}>
          <Text style={{ color: t.acc2 }}>WAITING FOR THEIR RUNE LINK</Text>
          {s.runeLink!.waitingFor!.map((w) => (
            <View key={w.address} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Body small style={{ flex: 1 }}>{`› ${s.boards[w.address]?.name ?? mac(w.address)} · assigned to ${tail(w.mac)}, not plugged in`}</Body>
              <HudButton label="Set to Auto" onPress={() => assignToLink(w.address, null)} />
            </View>
          ))}
        </View>
      ) : null}

      {nodes.length ? (
        <View style={{ gap: 8 }}>
          <Rule />
          <Text style={{ color: t.acc2 }}>T-DONGLES RUNNING SIGIL-SENSE</Text>
          {nodes.map((b) => {
            const usb = b.address.startsWith('usb:');
            const can = !!b.info?.bundle;
            return (
              <View key={b.address} style={{ gap: 4, borderWidth: 1, borderColor: t.line, padding: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Text style={{ color: t.fg, fontSize: 16 }}>{b.name}<Text style={{ color: t.mute }}>{`  ${deviceName(b)}`}</Text></Text>
                  <Tag kind="plain">SIGIL-SENSE</Tag>
                </View>
                {can ? (
                  <>
                    <HudButton label={armed === `link:${b.address}` ? 'Press again to switch' : 'Switch to Rune Link'} onPress={() => press(`link:${b.address}`, () => sendTo(b.address, 'mode link'))} />
                    <Body mute small>{usb ? 'It restarts as a Rune Link and takes board links here.' : 'It restarts as a Rune Link. Plug it into this computer by USB to use it here.'}</Body>
                  </>
                ) : <View style={{ gap: 6 }}><Body mute small>Its firmware is sigil-sense alone. Flash the T-Dongle bundle to switch it to Rune Link.</Body><View style={{ flexDirection: 'row' }}><HudButton label="Flasher" trailing="→" onPress={() => goTo('flasher', 'flash')} /></View></View>}
              </View>
            );
          })}
        </View>
      ) : null}

      <Rule />
      <Text style={{ color: t.acc2 }}>DEVICES THAT CAN RUN RUNE LINK</Text>
      {CAN_RUN.map((d) => (
        <Body key={d.board} small>{`› ${prettyBoard(d.board)}: up to ${d.links} links${d.bundle ? ' · bundle with sigil-sense (switchable)' : ' · Rune Link only'}`}</Body>
      ))}
      <Body mute small>C5 chips hold 20 links (their controller allows up to 70; Rune Link keeps 20 so each board gets enough radio time). S3 chips hold 9, the most their Bluetooth controller can run.</Body>
    </Panel>
  );
}
