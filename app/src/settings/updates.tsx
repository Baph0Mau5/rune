// Settings > Updates: is there a newer Rune, and install it from here (desktop/updater.js).
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Body, Check, Heading, HudButton, Leader, Panel, Screen } from '../hudkit';
import { goTo } from '../nav';
import { ReleaseNotes } from './notesview';

type UpdateState = {
  current: string; kind: string; distro: string; arch: string; latest: string | null; notes: string; url: string;
  asset: { name: string; size: number } | null; available: boolean; checking: boolean; checkedAt: number;
  busy: string | null; progress: { got: number; size: number } | null; error: string | null; auto: boolean; behind: number;
};
type Bridge = { updateStatus(): Promise<UpdateState>; updateCheck(): Promise<UpdateState>; updateInstall(): Promise<UpdateState>; updateAuto(on: boolean): Promise<UpdateState>; onUpdateEvent(cb: (s: UpdateState) => void): () => void };
const bridge = (): Bridge | undefined => { const d = typeof window !== 'undefined' ? (window as any).runeDesktop : undefined; return d && d.updateStatus ? d : undefined; };

const KIND: Record<string, string> = { appimage: 'AppImage', deb: 'Debian package (.deb)', rpm: 'RPM package', pacman: 'pacman package', source: 'from source (git)', nsis: 'Windows installer', portable: 'Windows portable exe', unknown: 'unknown' };
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

export function UpdatesView() {
  const b = bridge();
  const [s, setS] = useState<UpdateState | null>(null);
  useEffect(() => { if (!b) return; b.updateStatus().then(setS).catch(() => {}); return b.onUpdateEvent(setS); }, []);
  if (!b) return <Panel><Heading>UPDATES</Heading><Body>Updates are for the desktop app.</Body></Panel>;
  if (!s) return <Panel><Heading>UPDATES</Heading><Body mute>…</Body></Panel>;
  const src = s.kind === 'source';
  const needsToken = !!s.error && /token/i.test(s.error);
  const working = s.checking || !!s.busy;
  return (
    <Screen>
      <Panel style={{ gap: 8 }}>
        <Heading>UPDATES</Heading>
        <Leader label="This version" value={s.current} />
        <Leader label="Installed as" value={KIND[s.kind] ?? (s.kind || '…')} />
        <Leader label="System" value={`${s.distro} · ${s.arch}`} />
        <Leader label="Latest" value={s.checking ? 'checking…' : s.latest ?? 'not checked yet'} />
        {s.checkedAt ? <Leader label="Checked" value={new Date(s.checkedAt).toLocaleString()} /> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <HudButton label={s.checking ? 'Checking…' : 'Check for updates'} disabled={working} onPress={() => b.updateCheck()} />
          {s.available ? <HudButton primary label={s.busy ? `${s.busy}…` : src ? 'Update now' : `Install ${s.latest}`} disabled={working || (!src && !s.asset)} onPress={() => b.updateInstall()} /> : null}
        </View>
        {s.progress && s.busy === 'Downloading' ? <Body small>{`Downloading ${mb(s.progress.got)} of ${mb(s.progress.size)}`}</Body> : null}
        {!s.available && s.latest && !s.checking && !s.error ? <Body good small>Rune is up to date.</Body> : null}
        {s.error ? <Body bad small>{s.error}</Body> : null}
        {needsToken ? <View style={{ flexDirection: 'row' }}><HudButton label="Open API Keys" onPress={() => goTo('settings', 'keys')} /></View> : null}
        <Check checked={s.auto} onChange={(on) => b.updateAuto(on)} label="Check once a day on its own" />
        <Body mute small>{src
          ? 'This copy runs from the git checkout: an update pulls the new commits, installs packages if they changed, rebuilds the page and restarts Rune.'
          : 'An update downloads the release for this system, checks it against the release checksums and installs it. Linux packages ask for your password, the way the system installer does. Rune restarts afterwards; your logs and settings stay.'}</Body>
        {!src ? <Body mute small>No GitHub account needed. A GitHub token under Settings &gt; API Keys is optional: it only lifts GitHub's hourly limit on checks.</Body> : null}
      </Panel>
      {s.available && s.notes ? (
        <Panel style={{ gap: 6 }}>
          <Heading>{src ? 'NEW COMMITS' : `WHAT'S NEW IN ${s.latest}`}</Heading>
          {src ? <Body small>{s.notes}</Body> : <ReleaseNotes md={s.notes} />}
        </Panel>
      ) : null}
    </Screen>
  );
}
