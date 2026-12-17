// Dev only: every rite on one page, for screenshots and tuning. Open the web build with ?rites=1.
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useTheme, MONO_MED, PIXEL } from '../ui';
import { bssidAngle, rssiRadius } from './geometry';
import { Candle, Glyph, RuneText, Ward } from './kit';
import { Seal } from './seal';

export const SAMPLER = typeof location !== 'undefined' && /[?&]rites=1\b/.test(location.search);

export function RitesSampler() {
  const t = useTheme();
  const [n, setN] = useState(0);
  useEffect(() => { const i = setInterval(() => setN((x) => x + 1), 3000); return () => clearInterval(i); }, []);
  useEffect(() => { (window as any).__ritePlay = () => setN((x) => x + 1); }, []); // tools/shot.mjs: replay on demand
  const contacts = Array.from({ length: 40 }, (_, i) => {
    const b = `aa:bb:cc:00:${(i * 7).toString(16).padStart(2, '0')}:${(i * 13).toString(16).padStart(2, '0')}`;
    return { key: b, a: bssidAngle(b, 42), r: rssiRadius(-35 - ((i * 37) % 55), 1), color: i % 3 ? t.violet2 : t.acc, age: (i * 5) % 70 };
  });
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, flexDirection: 'row', padding: 30, gap: 30 }}>
      <Seal size={460} activity={0.8} contacts={contacts} nodes={Array.from({ length: 7 }, (_, k) => ({ key: `n${k}`, live: k !== 4, flareAt: k === n % 7 ? Date.now() : undefined }))} />
      <View style={{ gap: 20 }}>
        <Seal size={200} activity={0.1} nodes={[{ key: 'a', live: true }, { key: 'b', live: true }]} />
        <Seal size={200} seeking nodes={[{ key: 'a', live: true }]} />
      </View>
      <View style={{ gap: 24, width: 520 }}>
        <Ward run={n} style={{ borderWidth: 1, borderColor: t.line2, backgroundColor: t.glass, padding: 18, gap: 8 }}>
          <RuneText run={n} text="NODE 3 JOINED" style={{ fontFamily: PIXEL, fontSize: 26, color: t.fg }} />
          <Text style={{ fontFamily: MONO_MED, color: t.mute }}>UMBRAVOX-7C2A · heard 2s ago</Text>
        </Ward>
        <View style={{ borderWidth: 1, borderColor: t.line2, padding: 18, position: 'relative' }}>
          <Candle />
          <RuneText text={`WI-FI ${1600 + n * 7}`} style={{ fontFamily: MONO_MED, fontSize: 32, color: t.fg }} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>{Array.from({ length: 16 }, (_, i) => <Glyph key={i} i={i} size={20} color={t.violet2} />)}</View>
      </View>
    </View>
  );
}
