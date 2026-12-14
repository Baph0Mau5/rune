// Settings > Privacy: hide where you are and what is around you, for streams, screenshots and
// showing Rune to people (privacy.tsx). Also: the P key, and the PRIVACY switch in the bottom bar.
import React from 'react';
import { View } from 'react-native';
import { Body, Heading, HudButton, Leader, Panel, Screen } from '../hudkit';
import { coords, deviceName, mac, setPrivacy, usePrivacy } from '../privacy';

export function PrivacyView() {
  const on = usePrivacy();
  return (
    <Screen>
      <Panel style={{ gap: 10 }}>
        <Heading>PRIVACY MODE</Heading>
        <Body>For streaming, screenshots and showing Rune to people. While it is on, Rune hides where you are and what is around you:</Body>
        <Body small>· Every map (Drive, Map, History, Streets, SIGINT, Avicide) is covered.</Body>
        <Body small>· GPS coordinates read "hidden".</Body>
        <Body small>· MAC addresses keep only their maker part: Wi-Fi access points, Bluetooth devices, boards.</Body>
        <Body small>· Wi-Fi network names and device names are hidden.</Body>
        <Body small>· The phone hotspot's QR codes, network name and password are hidden.</Body>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <HudButton label="On" primary={on} onPress={() => setPrivacy(true)} />
          <HudButton label="Off" primary={!on} onPress={() => setPrivacy(false)} />
        </View>
        <Body mute small>Quick switch: press P anywhere, or the PRIVACY switch in the bottom bar. Only the screen changes: logging, uploads and alerts carry on as usual, and the logs keep everything.</Body>
      </Panel>
      <Panel style={{ gap: 4 }}>
        <Heading>{on ? 'NOW SHOWING' : 'WHEN ON, THIS'}</Heading>
        <Leader label="A GPS fix" value={on ? coords(40.712776, -74.005974) : '40.71278, -74.00597 → hidden'} />
        <Leader label="A MAC address" value={on ? mac('A4:83:E7:12:34:56') : 'A4:83:E7:12:34:56 → A4:83:E7:••:••:••'} />
        <Leader label="A network name" value={on ? deviceName('HomeNetwork-5G') : 'HomeNetwork-5G → hidden'} />
      </Panel>
    </Screen>
  );
}
