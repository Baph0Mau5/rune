// A warning on top of every page when boards are capturing but Rune has had no position for a while:
// those captures are counted but never mapped. On 2026-12-16 a whole 38-minute drive logged without
// a fix (the AIO v2's MT7921 at USB 3 jammed the GPS) and nothing on screen said so.
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MONO, MONO_BOLD, MONO_MED, useTheme } from '../ui';
import { bestFix, connected } from '../boards/link';
import { useLink } from '../boards/views';
import type { LocalGps } from '../boards/types';
import { playCue } from '../sound';
import { searchingBoard } from '../boards/gpstext';

const WARN_AFTER = 3 * 60 * 1000;   // a cold start can take a minute or two outdoors
const WARN = '#ffb020';

/** What is most likely wrong: a board that is searching first, else what this computer's gpsd says. */
function hint(g: LocalGps | undefined, board: { name: string; view: number } | null): string {
  if (board && g?.status !== 'ok') return `${board.name} is searching: ${board.view} satellites in view. Give its antenna a clear view of the sky.`;
  if (!g || g.status === 'down') return 'No gpsd on this computer and no board has a fix.';
  if (g.status === 'nodevice') return 'gpsd has no receiver: the GPS rail may be off (sudo aiov2_ctl GPS on).';
  if (g.status !== 'ok') return 'Still connecting to gpsd.';
  if (!g.seen) return '0 satellites in view: the antenna is blocked or jammed. A USB 3 device near it (the AIO MT7921 at 5 Gbps) drowns the GPS.';
  return `${g.used ?? 0} of ${g.seen} satellites in use: give the antenna a clearer view of the sky.`;
}

const mins = (ms: number) => `${Math.max(1, Math.round(ms / 60000))} min`;

export function GpsWarning() {
  const t = useTheme();
  const l = useLink();
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(i); }, []);
  const since = useRef<number | null>(null);    // when the no-fix stretch started (while capturing)
  const dismissed = useRef<number | null>(null); // the stretch the user dismissed
  const cued = useRef<number | null>(null);

  const live = connected(l);
  const capturing = live.length > 0;
  const driving = live.some((b) => b.run);
  const now = Date.now();
  if (!capturing || bestFix()) { since.current = null; dismissed.current = null; }
  else if (since.current == null) since.current = now;

  const start = since.current;
  const show = start != null && now - start >= WARN_AFTER && dismissed.current !== start;
  useEffect(() => { if (show && cued.current !== start) { cued.current = start; playCue('alert'); } }, [show, start]);
  if (!show) return null;

  return (
    <View style={s.wrap} pointerEvents="box-none">
      <View style={[s.box, { borderColor: WARN }]} accessibilityRole="alert">
        <View style={s.head}>
          <Text style={s.headText}>{`NO GPS FIX · ${mins(now - start!)}`}</Text>
          <Pressable onPress={() => { dismissed.current = start; tick((n) => n + 1); }} accessibilityRole="button" accessibilityLabel="Dismiss until the fix returns">
            <Text style={s.headText}>✕</Text>
          </Pressable>
        </View>
        <View style={{ padding: 10, gap: 4 }}>
          <Text style={[s.main, { color: t.fg }]}>{driving ? 'Driving without a position.' : 'Capturing without a position.'} Captures are counted but not mapped.</Text>
          <Text style={[s.small, { color: t.mute }]}>{hint(l.local, searchingBoard(live, now))}</Text>
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 64, alignItems: 'center', zIndex: 999 },
  box: { width: 460, maxWidth: '92%', borderWidth: 2, backgroundColor: 'rgba(8,8,11,0.97)' },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 4, backgroundColor: WARN },
  headText: { fontFamily: MONO_BOLD, fontSize: 12, letterSpacing: 1, color: '#000' },
  main: { fontFamily: MONO_MED, fontSize: 14 },
  small: { fontFamily: MONO, fontSize: 12, lineHeight: 17 },
});
