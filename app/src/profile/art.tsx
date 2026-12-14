// Board art: how a board looks in Rune at each unlock tier, always in a square. In order: your own
// photo (Documents/Rune/board-art/<board>/<tier>.jpg), the pictures that ship with Rune
// (app/assets/devices), else a drawn board: a shell with its screen, antenna and USB port, in the
// tier's finish.
import React from 'react';
import { Image, View } from 'react-native';
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { getProfile, useProfile } from './store';
import { currentLevel } from './store';
import { specialName, tiersFor, unlocked } from './xp';
import { canonicalBoard } from '../boards/names';

type Finish = { shell: [string, string]; edge: string; screen: string; glow: string };
const FINISH: Record<string, Finish> = {
  stock: { shell: ['#2a3140', '#1a1f2a'], edge: '#4a5568', screen: '#0b1a12', glow: '#C8FF2E' },
  night: { shell: ['#0d0f14', '#050608'], edge: '#C8FF2E', screen: '#06110a', glow: '#C8FF2E' },
  stickers: { shell: ['#1f2533', '#141821'], edge: '#ff246e', screen: '#0b1a12', glow: '#C8FF2E' },
  chrome: { shell: ['#e8ecf2', '#7d8696'], edge: '#ffffff', screen: '#081018', glow: '#5fd4ff' },
  gold: { shell: ['#ffe28a', '#b8860b'], edge: '#fff1b8', screen: '#120c02', glow: '#ffd54a' },
  special: { shell: ['#101010', '#000000'], edge: '#C8FF2E', screen: '#0a0a0a', glow: '#ff246e' },
};

/* eslint-disable @typescript-eslint/no-var-requires */
const BUILTIN: Record<string, Record<string, any>> = {
  'awok-dual-c5-touch': { stock: require('../../assets/devices/awok-dual-c5-touch-stock.webp'), special: require('../../assets/devices/awok-dual-c5-touch-special.webp') },
  'awok-dual-c5-mini': { stock: require('../../assets/devices/awok-dual-c5-mini-stock.webp'), baphy: require('../../assets/devices/awok-dual-c5-mini-baphy.webp') },
  'bffb-v2': { stock: require('../../assets/devices/bffb-v2-stock.webp'), baphy: require('../../assets/devices/bffb-v2-baphy.webp') },
  'marauder-mini-v3': { stock: require('../../assets/devices/marauder-mini-v3-stock.webp'), baphy: require('../../assets/devices/marauder-mini-v3-baphy.webp') },
  'flipper-zero': { stock: require('../../assets/devices/flipper-zero-stock.webp'), baphy: require('../../assets/devices/flipper-zero-baphy.webp') },
  'steam-deck': { stock: require('../../assets/devices/steam-deck-stock.webp') },
  'marauder-v8': { stock: require('../../assets/devices/marauder-v8-stock.webp'), baphy: require('../../assets/devices/marauder-v8-baphy.webp'), alt: require('../../assets/devices/marauder-v8-alt.webp') },
  'biscuit-pro': { stock: require('../../assets/devices/biscuit-pro-stock.webp'), baphy: require('../../assets/devices/biscuit-pro-baphy.webp'), alt: require('../../assets/devices/biscuit-pro-alt.webp') },
  'biscuit-ultra': { stock: require('../../assets/devices/biscuit-ultra-stock.webp'), baphy: require('../../assets/devices/biscuit-ultra-baphy.webp'), alt: require('../../assets/devices/biscuit-ultra-alt.webp') },
  uconsole: { stock: require('../../assets/devices/uconsole-stock.webp'), baphy: require('../../assets/devices/uconsole-baphy.webp'), alt: require('../../assets/devices/uconsole-alt.webp') },
};
/** Whether Rune ships a picture of this board at this tier. */
export const hasPicture = (board: string, tier: string) => !!BUILTIN[board]?.[tier];

/** The drawn board, 3:2. */
function Drawn({ tier, w, special }: { tier: string; w: number; special?: string }) {
  const f = FINISH[tier] ?? FINISH.stock;
  const h = Math.round(w * 2 / 3);
  const id = `g-${tier}`;
  return (
    <Svg width={w} height={h} viewBox="0 0 150 100">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={f.shell[0]} /><Stop offset="1" stopColor={f.shell[1]} />
        </LinearGradient>
      </Defs>
      {/* antenna */}
      <Rect x={118} y={4} width={6} height={22} rx={2} fill={f.edge} />
      <Circle cx={121} cy={4} r={4} fill={f.edge} />
      {/* shell */}
      <Rect x={10} y={22} width={130} height={70} rx={10} fill={`url(#${id})`} stroke={f.edge} strokeWidth={2} />
      {/* screen */}
      <Rect x={22} y={32} width={70} height={46} rx={3} fill={f.screen} stroke={f.glow} strokeWidth={1.2} />
      <Path d="M28 66 L40 52 L50 60 L62 44 L74 56 L86 48" stroke={f.glow} strokeWidth={2} fill="none" />
      <SvgText x={28} y={42} fill={f.glow} fontSize={7} fontFamily="monospace">ᚱ RUNE</SvgText>
      {/* buttons and port */}
      <Circle cx={110} cy={46} r={5} fill={f.edge} opacity={0.8} />
      <Circle cx={124} cy={60} r={5} fill={f.edge} opacity={0.8} />
      <Rect x={62} y={88} width={26} height={5} rx={2} fill="#111" stroke={f.edge} strokeWidth={0.8} />
      {tier === 'stickers' ? (
        <G>
          <Circle cx={112} cy={78} r={7} fill="#ff246e" />
          <Rect x={98} y={28} width={16} height={9} rx={2} fill="#C8FF2E" transform="rotate(-12 106 32)" />
          <Path d="M128 70 l3 6 7 1 -5 5 1 7 -6 -3 -6 3 1 -7 -5 -5 7 -1z" fill="#ffd54a" />
        </G>
      ) : null}
      {tier === 'special' ? (
        <G>
          <Rect x={96} y={70} width={40} height={14} rx={2} fill="#C8FF2E" />
          <SvgText x={100} y={80} fill="#000" fontSize={8} fontWeight="bold" fontFamily="monospace">{special && special.includes('DEF CON') ? 'DC32' : 'RUNE'}</SvgText>
        </G>
      ) : null}
    </Svg>
  );
}

/** A board's art at a tier: your photo when there is one. */
export function BoardArt({ board, tier = 'stock', width = 150, special }: { board: string; tier?: string; width?: number; special?: string }) {
  const p = useProfile();
  const own = p.art[board]?.[tier];
  const src = own ? { uri: own } : BUILTIN[board]?.[tier];
  const box = { width, height: width, alignItems: 'center' as const, justifyContent: 'center' as const };
  if (src) return <View style={box} accessibilityLabel={`${board}, ${tier}`}><Image source={src} style={{ width, height: width }} resizeMode="contain" /></View>;
  // The baphy and alt looks are pictures only: the drawn board stands in with the stickers finish.
  const drawn = tier === 'baphy' ? 'stickers' : tier === 'alt' ? 'night' : tier;
  return <View style={box} accessibilityLabel={`${board}, ${tier}`}><Drawn tier={drawn} w={width} special={special} /></View>;
}

/** The tier a board shows: what you equipped, if still unlocked; stock otherwise. */
export function equippedTier(board: string): string {
  board = canonicalBoard(board);
  const s = getProfile();
  const want = s.equipped[board];
  const L = currentLevel(s)?.level ?? 1;
  const t = tiersFor(board).find((x) => x.id === want);
  return t && unlocked(t, L) ? t.id : 'stock';
}

/** A small picture of a board on its card (War Rig), in its equipped finish. */
export function BoardThumb({ board }: { board: string | undefined }) {
  useProfile(); // re-render when the equipped art changes
  if (!board) return null;
  const id = canonicalBoard(board);
  return <BoardArt board={id} tier={equippedTier(id)} width={48} special={specialName(id)} />;
}
