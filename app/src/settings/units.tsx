// Settings > Units: metric or imperial for every distance, speed and height Rune shows.
import React from 'react';
import { View } from 'react-native';
import { Body, Heading, HudButton, Leader, Panel, Screen } from '../hudkit';
import { distKm, distM, height, perDist, setUnits, speed, useUnits } from '../units';

export function UnitsView() {
  const u = useUnits();
  return (
    <Screen>
      <Panel style={{ gap: 10 }}>
        <Heading>UNITS</Heading>
        <Body>How Rune shows distances, speeds and heights: run reports, the GPS panels, Drive &gt; Streets and the route planner.</Body>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <HudButton label="Metric" primary={u === 'metric'} onPress={() => setUnits('metric')} />
          <HudButton label="Imperial" primary={u === 'imperial'} onPress={() => setUnits('imperial')} />
        </View>
        <Body mute small>Changes everywhere at once. The .txt run reports use it too. Logs and uploads are not affected: they always store metres and degrees.</Body>
      </Panel>
      <Panel style={{ gap: 4 }}>
        <Heading>{u === 'metric' ? 'METRIC' : 'IMPERIAL'}</Heading>
        <Leader label="A drive" value={distKm(42.2)} />
        <Leader label="A short hop" value={distM(150)} />
        <Leader label="Speed" value={speed(13.9)} />
        <Leader label="GPS height" value={height(120)} />
        <Leader label="Wi-Fi rate" value={perDist(3400, 42200)} />
        <Body mute small>Aircraft on War Rig &gt; ADS-B keep feet and knots either way: that is what aviation uses.</Body>
      </Panel>
    </Screen>
  );
}
