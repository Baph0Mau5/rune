// Phones: no SDR here. Same export as waterfall.web.tsx.
import React from 'react';
import { Body } from '../hudkit';
export type WaterfallProps = { center: number; span: number; offset: number; bw: number; side: number; step: number; onTune: (offset: number) => void; onStep: (dir: number) => void };
export function Waterfall(_p: WaterfallProps) { return <Body mute>The waterfall needs Rune on a computer with an RTL-SDR.</Body>; }
