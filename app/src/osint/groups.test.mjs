import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceGroup } from './groups.ts';

test('each source label goes to its group on SIGINT > Sources', () => {
  const cases = [
    ['master log', 'Master log'],
    ['master log (pending upload) sigil_3.csv', 'Master log'],
    ['Rune drive rune_2026-01-19_12-00-00.csv', 'Rune drive logs'],
    ['Sub-GHz flipper/F1/a.csv', 'Sub-GHz logs'],
    ['track 2026-01-19.csv', 'Tracks (routes)'],
    ['ADS-B adsb.csv', 'ADS-B log'],
    ['LoRa lora_2026-01-19.csv', 'LoRa nodes'],
    ['LoRa nodes (LoRa Tunnel)', 'LoRa nodes'],
    ['UMBRAVOX 180E/WD-0001.csv', 'UMBRAVOX handheld logs'],
    ['UMBRAVOX 180E/WD-0002-placed.csv', 'UMBRAVOX handheld logs'],
    ['UMBRAVOX track 180E/WD-0001.gpx', 'UMBRAVOX tracks (routes)'],
  ];
  for (const [label, group] of cases) assert.equal(sourceGroup(label), group, label);
});

test('a label no group knows is shown under Other, not counted as LoRa', () => {
  assert.equal(sourceGroup('something new.csv'), 'Other');
});
