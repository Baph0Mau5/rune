// Flasher > Over the air: update sigil-sense boards without plugging them in, over Bluetooth (the
// board's own link, directly or through a Rune Link) or Wi-Fi (the board downloads from Rune).
// desktop/ota.js does the work; the board checks the image's SHA-256 and rolls back a bad build.
import { isScopeBoard } from '../boards/scope';
import React, { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Bar, Body, Heading, HudButton, Panel, Rule, Tag } from '../hudkit';
import { MONO, useTheme } from '../ui';
import { deviceName, prettyBoard } from '../boards/names';
import type { BoardLive } from '../boards/types';
import { useLink } from '../boards/views';
import { logDir } from '../logroot';

type Image = { board: string; size: number; sha256: string; app: string; version: string; built: string; mtime: number; from: string };
// The board reports the start of its build's ELF SHA-256 (9 hex by default); the image file gives 16.
const sameBuild = (imageApp?: string, boardApp?: string) => !!imageApp && !!boardApp && boardApp.length >= 8 && imageApp.startsWith(boardApp.toLowerCase());
const bridge = () => (typeof window !== 'undefined' ? (window as any).runeOta : undefined);

const WAYS = [
  {
    id: 'ble' as const, title: 'Over Bluetooth',
    text: 'Rune sends the new firmware over the link it already has to the board, through this computer\'s Bluetooth or a Rune Link dongle.',
    pros: ['No Wi-Fi network or password needed: works in the field and in the car', 'The board stays linked to Rune and reports its progress the whole way', 'Resumes where it stopped if the link drops'],
    cons: ['Slower: about one to two minutes per board', 'Uses the link\'s airtime, so the board reports less while it updates', 'Not for a board that reaches Rune through a Flipper (the BFFB): update that one by USB'],
  },
  {
    id: 'wifi' as const, title: 'Over Wi-Fi',
    text: 'The board joins a Wi-Fi network and downloads the new firmware from Rune on this computer.',
    pros: ['Fast: seconds per board', 'Leaves the Bluetooth links alone, and many boards can update at once'],
    cons: ['Needs a Wi-Fi network that both this computer and the board can reach: type it below, or the board uses the networks saved for uploads', 'This computer\'s firewall must let the download port in from that network', 'The board drops off Rune while it updates; it shows up again on the new build', 'The download is plain HTTP on your network (the board still checks the SHA-256 before it boots it)'],
  },
];

const STATE_TEXT: Record<string, string> = {
  starting: 'starting', sending: 'sending', checking: 'checking', restarting: 'restarting', joining: 'joining Wi-Fi',
  updated: 'running the new build', confirmed: 'updated', error: 'failed',
};

/** The sigil-sense boards Rune has (not Flippers, Biscuits or Dragon Detectors). */
const sigilBoards = (boards: Record<string, BoardLive>) => Object.values(boards).filter((b) => b.info && !isScopeBoard(b) && (!b.kind || b.kind === 'sigil' || b.kind === 'usb')); // a cell scanner takes no sigil-sense firmware

export function OtaView() {
  const t = useTheme();
  const s = useLink();
  const [images, setImages] = useState<Image[]>([]);
  const [info, setInfo] = useState<{ port: number; ip: string | null } | null>(null);
  const [ssid, setSsid] = useState('');
  const [pass, setPass] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const b = bridge();
  const reload = () => { if (b) { b.images().then(setImages).catch(() => {}); b.info().then(setInfo).catch(() => {}); } };
  useEffect(reload, []);
  if (!b) return <Panel><Heading>OVER THE AIR</Heading><Body>Updates over the air work in the desktop app.</Body></Panel>;

  const boards = sigilBoards(s.boards);
  const imageFor = (board: string) => images.find((i) => i.board === board);
  const start = (x: BoardLive, via: 'ble' | 'wifi') => {
    setErr(null);
    b.start(x.address, x.info!.board, via, via === 'wifi' && ssid ? { ssid, pass } : null).catch((e: any) => setErr(String(e?.message ?? e)));
  };
  const needing = boards.filter((x) => { const im = imageFor(x.info!.board); return x.status === 'connected' && x.info?.ota && im && !sameBuild(im.app, x.info?.app) && !s.ota?.[x.address]; });

  return (
    <Panel style={{ gap: 12 }}>
      <Heading>OVER THE AIR</Heading>
      <Body>Update sigil-sense boards without plugging them in. The board writes the new firmware beside the one it runs, checks it, and restarts on it. A build that does not start properly is undone on its own: the board goes back to the old one.</Body>
      {err ? <Body bad small>{err}</Body> : null}

      <View style={{ gap: 10 }}>
        {WAYS.map((w) => (
          <View key={w.id} style={{ gap: 4, borderWidth: 1, borderColor: t.line, padding: 12 }}>
            <Text style={{ color: t.acc2, fontFamily: MONO }}>{w.title.toUpperCase()}</Text>
            <Body small>{w.text}</Body>
            {w.pros.map((p) => <Body key={p} small good>{`+ ${p}`}</Body>)}
            {w.cons.map((c) => <Body key={c} small bad>{`− ${c}`}</Body>)}
          </View>
        ))}
      </View>

      <Rule />
      <Text style={{ color: t.acc2, fontFamily: MONO }}>WI-FI FOR UPDATES</Text>
      <Body mute small>{`Optional. Leave empty and the board tries the networks saved for uploads on its SD card. Kept only until Rune closes; sent to the board over its encrypted link. Downloads come from ${info?.ip ?? 'this computer'}:${info?.port ?? 47871}: allow that port in this computer's firewall (on Omarchy: sudo ufw allow from <your network> to any port ${info?.port ?? 47871} proto tcp).`}</Body>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <TextInput value={ssid} onChangeText={setSsid} placeholder="Network name" placeholderTextColor={t.mute} autoCapitalize="none" accessibilityLabel="Wi-Fi network name"
          style={{ color: t.fg, borderColor: t.line, borderWidth: 1, padding: 8, minWidth: 200, fontFamily: MONO }} />
        <TextInput value={pass} onChangeText={setPass} placeholder="Password" placeholderTextColor={t.mute} secureTextEntry autoCapitalize="none" accessibilityLabel="Wi-Fi password"
          style={{ color: t.fg, borderColor: t.line, borderWidth: 1, padding: 8, minWidth: 200, fontFamily: MONO }} />
      </View>

      <Rule />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ color: t.acc2, fontFamily: MONO, flex: 1 }}>BOARDS</Text>
        <HudButton label="Look for new builds" onPress={reload} />
        <HudButton primary disabled={!needing.length} label={`Update all over Bluetooth${needing.length ? ` (${needing.length})` : ''}`} onPress={() => needing.forEach((x) => start(x, 'ble'))} />
      </View>
      {!boards.length ? <Body mute small>No sigil-sense boards connected. Connect them under War Rig first.</Body> : null}
      {boards.map((x) => {
        const im = imageFor(x.info!.board);
        const job = s.ota?.[x.address];
        const busy = !!job && !['error', 'confirmed'].includes(job.state);
        const up = x.status === 'connected';
        const current = !!im && sameBuild(im.app, x.info?.app);
        const why = !x.info?.ota ? 'One-slot flash layout: update it over USB once, then over the air from then on.'
          : !im ? `No build for ${prettyBoard(x.info!.board)} yet.`
          : current ? 'Running the newest build.' : `New build available: ${im.built}.`;
        return (
          <View key={x.address} style={{ gap: 6, borderWidth: 1, borderColor: busy ? t.acc : t.line, padding: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={{ color: t.fg, fontSize: 16 }}>{x.name}<Text style={{ color: t.mute }}>{`  ${deviceName(x)}`}</Text></Text>
              <Tag kind={current ? 'plain' : im && x.info?.ota ? 'lime' : 'plain'}>{current ? 'UP TO DATE' : im && x.info?.ota ? 'UPDATE' : x.info?.ota ? 'NO BUILD' : 'USB ONCE'}</Tag>
              {!up ? <Tag kind="pink">NOT CONNECTED</Tag> : null}
            </View>
            <Body mute small>{`${x.info!.fw} · build ${x.info?.app ?? 'unknown'}${im ? ` · newest ${im.app} (${(im.size / 1048576).toFixed(2)} MB)` : ''}`}</Body>
            <Body small>{why}</Body>
            {job ? (
              <View style={{ gap: 4 }}>
                <Body small bad={job.state === 'error'} good={job.state === 'confirmed'}>{`${job.via === 'wifi' ? 'Wi-Fi' : 'Bluetooth'}: ${STATE_TEXT[job.state] ?? job.state}${job.size ? ` · ${Math.round((100 * job.sent) / job.size)}%` : ''}${job.note ? ` · ${job.note}` : ''}`}</Body>
                {job.state === 'sending' ? <Bar pct={job.size ? (100 * job.sent) / job.size : 0} /> : null}
              </View>
            ) : null}
            {x.info?.ota && im && up ? (
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <HudButton primary={!current} disabled={busy || x.address.startsWith('usb:')} label="Update over Bluetooth" onPress={() => start(x, 'ble')} />
                <HudButton disabled={busy} label="Update over Wi-Fi" onPress={() => start(x, 'wifi')} />
                {busy ? <HudButton label="Cancel" onPress={() => b.cancel(x.address)} /> : null}
              </View>
            ) : null}
          </View>
        );
      })}
      <Body mute small>{images.length ? `Builds found: ${[...new Set(images.map((i) => prettyBoard(i.board)))].join(', ')}. Rune looks in the sigil-sense build folders and in ${logDir('firmware')} (<board>.bin).` : `No sigil-sense builds found. Rune looks in the sigil-sense build folders and in ${logDir('firmware')} (<board>.bin).`}</Body>
    </Panel>
  );
}
