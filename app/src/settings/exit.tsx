// Settings > Exit Rune: close the app. Rune runs full screen on the Steam Deck and the uConsole,
// so there is no window close button there. This page is the confirmation: one press exits.
import React, { useState } from 'react';
import { View } from 'react-native';
import { Body, Heading, HudButton, Panel, Screen } from '../hudkit';
import { useLink } from '../boards/views';
import { connected } from '../boards/link';

type Desktop = { quit?(): Promise<boolean> };
const desktop = (): Desktop | undefined => (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);

export function ExitView() {
  const lk = useLink();
  const driving = connected(lk).some((b) => b.run);
  const [busy, setBusy] = useState(false);
  const can = !!desktop()?.quit;
  const exit = async () => {
    setBusy(true);
    try { await desktop()!.quit!(); } catch { setBusy(false); }
  };
  return (
    <Screen>
      <Panel style={{ gap: 10 }}>
        <Heading>EXIT RUNE</Heading>
        <Body>Close Rune. Capture on this computer, the ADS-B decoder and the phone hotspot are stopped first, and everything logged so far is kept.</Body>
        {driving ? <Body bad small>A drive is running on a board. The board keeps scanning and logging to its SD card, but Rune stops adding GPS to its rows until you open it again.</Body> : null}
        <View style={{ flexDirection: 'row' }}>
          <HudButton danger label={busy ? 'Closing…' : 'Exit Rune'} disabled={!can || busy} onPress={exit} />
        </View>
        {can ? <Body mute small>On a Steam Deck in Gaming Mode, Steam button &gt; Exit Game closes it too.</Body>
          : <Body mute small>Only in the desktop app: close this browser tab instead.</Body>}
      </Panel>
    </Screen>
  );
}
