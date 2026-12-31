// Rune HUD: the main menu, laid out after the 2026-11-23 concept.
// Top bar (logo, counters, section tabs), left panel (pages of the section + session),
// right panel (the selected page), bottom bar (keys + status), Baph0Mau5 art behind.
// Every value shown is real or a dash; nothing here is demo data.
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { MONO, MONO_BOLD, MONO_MED, PIXEL, SANS_BOLD, useTheme } from './ui';
import { Home, HomeTag } from './home';
import { Resolve } from './motion';
import { LevelUp } from './profile/levelup';
import { Boot, canQuit, quitRune } from './boot';
import { Backdrop } from './theme/backdrop';
import { RiteToastHost } from './rites/toasts';
import { Sigil } from './rites/kit';
import { GLYPH, glyphFor } from './rites/sections';
import { ritesOf } from './theme/palette';
import { getTheme } from './theme/store';
import { PageGuard } from './pageguard';
import { useRuns } from './devices/views';
import { useAlerts } from './alerts/views';
import { BiscuitView } from './biscuit/views';
import { UmbravoxView } from './umbravox/views';
import { MochiNetView } from './mochinet/views';
import { RigOverview } from './rig/overview';
import { Cell, Col, Screen, SCREEN_MIN_WIDTH, useDense } from './hudkit';
import { FLASHER_SITE } from './flasher/core';
import { BackupsView, FlashView, OtherFirmwareView, ReleasesView, useFlash } from './flasher/views';
import { OtaView } from './flasher/ota';
import type { FlashState } from './flasher/session';
import { BoardsView, ConnectedBoardsView, PasskeyBox, RuneLinkSection, useLink } from './boards/views';
import { RuneLinkView } from './boards/runelink';
import { DriveLive } from './drive/views';
import { MapTab } from './map/views';
import { GpsColumn } from './map/gps';
import { ApiKeysView } from './keys/views';
import { SoundView } from './settings/sound';
import { StorageView } from './settings/storage';
import { UploadSettingsView } from './settings/uploads';
import { startSoundCues } from './sound';
import { SpectrumView } from './spectrum/views';
import { MeshView } from './mesh/views';
import { UploadsView } from './uploads/views';
import { ProfileLevels, ProfileOverview, ProfileStats, ProfileUnlocks } from './profile/views';
import { currentLevel, getProfile, loadProfile, useProfile } from './profile/store';
import { OsintSourcesView, OsintView } from './osint/views';
import { startTrack } from './drive/track';
import { DevicesView, RunsView } from './devices/views';
import { StreetsView } from './streets/views';
import { UnitsView } from './settings/units';
import { ThemeView } from './settings/theme';
import { PrivacyView } from './settings/privacy';
import { ExitView } from './settings/exit';
import { HIDDEN, getPrivacy, togglePrivacy, usePrivacy } from './privacy';
import { IS_STEAM_DECK, IS_UCONSOLE } from './platform';
import { SuspiciousView } from './osint/suspiciousView';
import { TrendsView } from './osint/trendsView';
import { AvicideView } from './avicide/views';
import { ChannelsView } from './channels/views';
import { UpdatesView } from './settings/updates';
import { onGoTo } from './nav';
import { AlertListView, AlertToasts } from './alerts/views';
import { StingrayToasts, StingraySubmitPrompt, StingrayView, useStingrays } from './hvnt3r/views';
import { GpsWarning } from './map/gpswarn';
import { startAlerts } from './alerts/store';
import { getUnits, useUnits } from './units';
import { counts, startRuns } from './devices/runs';
import { DebriefHost, replayDebrief, startDebrief } from './devices/debrief';
import { ThreatHost, startThreatWatch } from './devices/threatLive';
import { SubGhzView } from './subghz/views';
import { LoraView, loraSummary, useLora } from './lora/views';
import { captureCards, ThisPcView, useRadios } from './radios/views';
import { AdsbView, useAdsb } from './adsb/views';
import type { Radios } from './radios/views';
import type { LoraState } from './lora/store';
import { blurFocused, enterZone, focusIn, keyAction, moveInZone, PadAction, pressFocused, scrollUnderPointer, watchGamepads } from './keypad';
import { getSubGhz } from './subghz/store';
import { bestFix, connected, getLink, LOCAL_GPS_NAME } from './boards/link';
import { searchingBoard } from './boards/gpstext';
import type { LinkState } from './boards/link';
import { mac } from './privacy';

// The desktop app's version (desktop/package.json, through preload.js); app.json's on a phone.
export const VERSION: string = (typeof window !== 'undefined' && (window as any).runeDesktop?.version)
  || require('../app.json').expo.version;
// react-native-web renders dataSet as data-* attributes; keypad.ts finds zones by data-zone.
const zoneAttr = (id: string) => ({ dataSet: { zone: id } }) as object;

// ---------- sections ----------

export type SectionId = 'drive' | 'map' | 'rig' | 'osint' | 'profile' | 'flasher' | 'settings';
type Page = { id: string; label: string; text: string; planned?: string[] };
type Section = { id: SectionId; tab: string; line: string; text: string; pages: Page[] };

const overview = (text: string): Page => ({ id: 'overview', label: 'Overview', text });

// Order and contents follow the vault (Rune/Main Menu, Rune/Profile).
export const SECTIONS: Section[] = [
  { id: 'drive', tab: 'Drive', line: 'Wi-Fi · Bluetooth · Sub-GHz · LoRa · GPS', text: 'Everything a drive captures, on a live map.', pages: [
    overview('One drive across every connected radio: Wi-Fi and Bluetooth from the boards, Sub-GHz from Flippers, LoRa when a source is connected, and the GPS fix that positions it all.'),
    { id: 'live', label: 'Live', text: 'Start and stop everything; live numbers per radio, the map, and every board.' },
    { id: 'devices', label: 'Devices', text: 'Notes per device: antenna, firmware, comments.' },
    { id: 'history', label: 'History', text: 'Past runs: how each device did, its route and captures on a map, with a .txt export.' },
    { id: 'streets', label: 'Streets', text: 'Every street coloured by how long since it was last driven, and a route planner that goes down the never-driven and stalest streets first. Street data from Overpass or downloaded regions.' },
  ] },
  { id: 'map', tab: 'Map', line: 'Every device · what and where it captured', text: 'This session\'s captures on one map, per device, with each device\'s settings.', pages: [
    { id: 'overview', label: 'Map', text: 'Everything every device has captured this session, where it heard it: Wi-Fi, Bluetooth, Sub-GHz and LoRa. Show or hide each device, and change its settings beside the map.' },
  ] },
  { id: 'rig', tab: 'War Rig', line: 'Wi-Fi · Bluetooth · Sub-GHz · ADS-B · LoRa', text: 'Every radio in the rig: boards, this PC, Flippers, SDRs and LoRa.', pages: [
    overview('Pair and connect boards on Rune Link (over Bluetooth, a Rune Link dongle or USB serial) and run one wardrive across all of them; the other pages show what is connected. Flippers log Sub-GHz with their CC1101, and this computer\'s LoRa radio listens for Meshtastic, MeshCore and LoRaWAN. Listen only: nothing transmits without asking.'),
    { id: 'link', label: 'Rune Link', text: 'Pair and connect every board (Sigil boards, Biscuits, Flippers, boards on USB), the Rune Link dongles and the boards each holds, and switching a T-Dongle between Rune Link and sigil-sense.' },
    { id: 'wifi', label: 'Wi-Fi/Bluetooth', text: 'The boards that are connected, and the Wi-Fi adapters and SDRs plugged into this computer.' },
    { id: 'subghz', label: 'Sub-GHz', text: 'This computer\'s RTL-SDR (rtl_433) and Flipper CC1101s: start, stop, band, and what they decode.' },
    { id: 'adsb', label: 'ADS-B', text: 'Every SDR on this computer decoding 1090 MHz with dump1090-fa: the aircraft heard (callsign, registration, type, altitude, position, also on the Drive map), the ADS-B log and uploads to WDGWars and WarDrift.' },
    { id: 'biscuit', label: 'Biscuit', text: 'Every board running Biscuit firmware: make one Pro or Ultra the Node Manager, find nodes and assign them to it, and see the nodes it manages.' },
    { id: 'umbravox', label: 'Umbravox', text: 'Umbravox cores in either bridge mode (Biscuit or WarDriveGo): connect, start and stop a wardrive, and see the access points it and its nodes report.' },
    { id: 'mochinet', label: 'MochiNet', text: 'MochiNet cores by 0S3NSE. Coming soon.' },
    { id: 'lora', label: 'LoRa', text: 'LoRa boards and their presets, every Meshtastic, MeshCore and LoRaWAN node they hear (with position, on the Drive map), and this computer\'s LoRa radio.' },
    { id: 'channels', label: 'Channels', text: 'Split the Wi-Fi channels between connected boards by the bands each one has (or set a board\'s list by hand), and each LoRa board\'s region and preset.' },
  ] },
  { id: 'osint', tab: 'SIGINT', line: 'Heat map · trends · routes · suspicious devices · Avicide · alerts · Stingray · uploads · mesh · spectrum · Wi-Fi · Bluetooth · Sub-GHz · LoRa · ADS-B', text: 'Everything past wardrives found, on one map.', pages: [
    { id: 'overview', label: 'Map', text: 'The master log of past wardrives on a map: heat map, driven routes, access points, Bluetooth, Sub-GHz, LoRa nodes and ADS-B, each switchable, and a search for one signal.' },
    { id: 'trends', label: 'Trends', text: 'Patterns across past drives that are easy to miss: devices that moved with you (trackers, or your own gear: mark it as yours), devices that travel together, access points that move, regulars, surveillance gear seen again, and strong new signals at your base.' },
    { id: 'suspicious', label: 'Suspicious', text: 'Devices in past drives that match known surveillance gear and attack tools: Flock and ALPR cameras, body cams, ShotSpotter, drones, Pineapples, Flippers, skimmer modules. On the map, and one click from the alert list.' },
    { id: 'avicide', label: 'Avicide', text: 'Drive to every suspected Flock and ALPR camera, one at a time: confirm each with a photo from your phone, or flag it as a false flag.' },
    { id: 'alerts', label: 'Alert list', text: 'Devices that pop up an alert when a drive picks them up again, with their signal and a rough direction.' },
    { id: 'stingray', label: 'Stingray', text: 'Sigil-Hvnt3r on an Orbic hotspot: its link, the cell it is on, and its alerts for suspected fake base stations (IMSI catchers).' },
    { id: 'sources', label: 'Sources', text: 'Which logs the map is built from, and reading them again.' },
    { id: 'uploads', label: 'Uploads', text: 'Every log not yet on WiGLE, WDGWars, WarDrift or your own endpoints, sent from here; your WDGWars gang and your WarDrift character, armor and team.' },
    { id: 'mesh', label: 'Mesh', text: 'Meshtastic and MeshCore channel messages through this computer\'s LoRa radio: read and send on each channel, add channels (private keys or MeshCore hashtags), share or remove them, and your node\'s name. Transmit stays off until you turn it on.' },
    { id: 'spectrum', label: 'Spectrum', text: 'The RTL-SDR as a radio: a live waterfall of 1 MHz around the tuned frequency, and a tuner that plays WFM, NFM, AM, USB and LSB through this computer\'s speaker. Stations to start from, and your own saved ones.' },
  ] },
  { id: 'profile', tab: 'Profile', line: 'Level · XP · stats · unlocks', text: 'Your name, level, stats and board art.', pages: [
    overview('Your username, level and what you have logged. API keys are in Settings > API Keys.'),
    { id: 'stats', label: 'Stats', text: 'What earned your XP, and your numbers on WiGLE, WDGWars, WarDrift and DroneMapper.' },
    { id: 'levels', label: 'Levels', text: 'How XP is earned (Avicide most of all) and what each level unlocks.' },
    { id: 'unlocks', label: 'Unlocks', text: 'Dress each board: the finishes your level has unlocked, or your own photos.' },
  ] },
  { id: 'flasher', tab: 'Flasher', line: 'Sigil + Rune Link', text: 'Flash the latest Sigil or Rune Link firmware.', pages: [
    overview('Reads the newest release from the public flasher site: Sigil for every board, Rune Link for the dongles. Detect the board, confirm, back up, flash, verify.'),
    { id: 'flash', label: 'Flash a board', text: 'Plug a board or dongle in: detect, pick Sigil or Rune Link, confirm, back up, flash, verify.' },
    { id: 'ota', label: 'Over the air', text: 'Update sigil-sense boards without plugging them in: over Bluetooth or Wi-Fi.' },
    { id: 'backups', label: 'Backups', text: 'Firmware read off boards before flashing.' },
    { id: 'releases', label: 'Releases', text: 'What the public flasher site offers.' },
    { id: 'other', label: 'Other firmware', text: 'Official flashers for the other firmware Rune works with.' },
  ] },
  { id: 'settings', tab: 'Settings', line: 'Updates · Units · Theme · Sound · Privacy · Logs · Uploads · Exit', text: 'How Rune behaves.', pages: [
    overview('Updates, API keys, units, your theme, sound, privacy, where logs go, and uploads.'),
    { id: 'updates', label: 'Updates', text: 'Check for a newer Rune and install it from here: the right download for this system, checked and installed, then Rune restarts.' },
    { id: 'keys', label: 'API Keys', text: 'Keys for WiGLE, WDGWars, WarDrift, DroneMapper and Rune updates (GitHub), and your own endpoints. Kept in the system keyring, never in plain files.' },
    { id: 'units', label: 'Units', text: 'Metric or imperial for distances, speeds and heights.' },
    { id: 'theme', label: 'Theme', text: 'Make Rune yours: its colours, the background (Rune\'s art, a colour, a gradient or your own picture) and some flare. Save themes and share them as a file.' },
    { id: 'sound', label: 'Sound', text: 'Rune\'s sound cues (alerts, mesh messages, drive start and end, uploads), their volume, and this computer\'s speaker and volume.' },
    { id: 'privacy', label: 'Privacy', text: 'Privacy mode: hide maps, GPS coordinates, MAC addresses and network names on screen (P).' },
    { id: 'storage', label: 'Log storage', text: 'Where Rune keeps its logs: Documents, another folder, or a USB drive or SD card. What each kind of log takes and the space left.' },
    { id: 'uploads', label: 'Uploads', text: 'Send finished logs automatically after a drive ends, and to which services. Sending by hand: SIGINT > Uploads.' },
    { id: 'exit', label: 'Exit Rune', text: 'Close Rune: capture and the decoders stop first, and everything logged is kept.' },
  ] },
];

// ---------- data ----------

// What each section's status block shows. Values are real or '—'.
function statusRows(id: SectionId, f: FlashState, l: LinkState, lr: LoraState, rd: Radios | null): [string, string][] {
  const m = f.manifest;
  const live = connected(l);
  switch (id) {
    case 'rig': {
      const cards = captureCards(rd);
      const sum = (k: 'wifi' | 'ble') => live.reduce((a, b) => a + (b.stat?.[k] ?? 0), 0);
      const g = getSubGhz();
      const fl = live.filter((b) => b.kind === 'flipper');
      const ls = loraSummary(lr);
      return [['This PC', rd ? (cards.length ? cards.map((c) => c.chip).join(', ') : 'no capture adapter') : '—'],
        ['Boards', live.length ? `${live.length} connected` : Object.keys(l.boards).length ? 'not connected' : 'none'],
        ['Wi-Fi seen', live.length ? sum('wifi').toLocaleString() : '—'], ['Bluetooth seen', live.length ? sum('ble').toLocaleString() : '—'],
        ['Flippers', fl.length ? `${fl.length} connected` : 'none'], ['Sub-GHz finds', String(g.total - (g.counts.activity ?? 0))],
        ['LoRa', ls.value === '—' ? ls.state : `${ls.value} nodes`], ['Drive', live.some((b) => b.run) ? 'running' : 'stopped']];
    }
    case 'drive': {
      const fix = bestFix(), searching = fix ? null : searchingBoard(Object.values(getLink().boards), Date.now());
      const sum = (k: 'wifi' | 'ble') => live.reduce((a, b) => a + (b.stat?.[k] ?? 0), 0);
      const g = getSubGhz();
      return [['Drive', live.some((b) => b.run) || Object.values(g.sources).some((x) => x.run) ? 'running' : 'stopped'],
        ['Wi-Fi seen', live.length ? sum('wifi').toLocaleString() : '—'], ['Bluetooth seen', live.length ? sum('ble').toLocaleString() : '—'],
        ['Sub-GHz finds', String(g.total - (g.counts.activity ?? 0))], ['LoRa', loraSummary(lr).value === '—' ? loraSummary(lr).state : `${loraSummary(lr).value} nodes`], ['GPS', fix ? `fix from ${fix.from}` : searching ? `searching · ${searching.view} in view` : 'no fix']];
    }
    case 'profile': {
      const pr = getProfile();
      const lv = currentLevel(pr);
      return [['Username', pr.username ? (getPrivacy() ? HIDDEN : pr.username) : 'not set'], ['Level', lv ? `${lv.level} · ${Math.round(lv.frac * 100)}% to ${lv.level + 1}` : '—'],
        ['Avicide cameras', pr.stats ? String(pr.stats.avicide.confirmed) : '—'], ['API keys', 'Settings > API Keys']];
    }
    case 'flasher': {
      const rows: [string, string][] = [['Latest firmware', m ? `v${m.version}` : f.manifestError ? 'unreachable' : '…'], ['Board profiles', m ? String(m.boards.length) : '—'], ['Source', 'public site']];
      if (f.det?.chipName) rows.push(['Board', f.choice?.name ?? 'not chosen'], ['Chip', f.det.chipName], ['MAC', f.det.mac ? mac(f.det.mac) : '—']);
      else rows.push(['Board', 'none connected']);
      return rows;
    }
    case 'settings': return [['Units', getUnits() === 'imperial' ? 'imperial (mi, mph, ft)' : 'metric (km, km/h, m)'], ['Theme', getTheme().name], ['Auto-upload', '—'], ['Log folder', '—']];
    default: return [];
  }
}

// ---------- GPS ----------

/** One GPS readout for the header, the session block and the GPS status rows. */
export function gpsSummary(l: LinkState) {
  const fix = bestFix();
  // bestFix() reads the live link state; l is the last snapshot a listener got (up to 200 ms older).
  const g = getLink().local ?? l.local;
  const sats = g && g.used != null ? `${g.used}${g.seen != null ? `/${g.seen}` : ''} sats` : null;
  const mine = !!fix && fix.from === LOCAL_GPS_NAME;
  const here = `this PC · ${(g?.device ?? 'gpsd').replace(/^\/dev\//, '')}`;
  // chip: the short header text; line: the session row; source: where the fix comes from.
  if (fix) return {
    ok: true, fix,
    chip: mine ? `${g!.mode}D${g!.used != null ? ` · ${g!.used} SATS` : ''}` : 'BOARD FIX',
    line: mine ? `GPS ${g!.mode}D FIX` : 'GPS VIA BOARD',
    source: mine ? here : fix.from, sats,
  };
  if (g && g.status === 'ok') return { ok: false, fix: null, chip: `NO FIX${g.used != null ? ` · ${g.used}/${g.seen ?? 0}` : ''}`, line: 'GPS SEARCHING', source: here, sats: sats ?? '0 in view' };
  const sb = searchingBoard(Object.values(l.boards), Date.now());
  if (sb) return { ok: false, fix: null, chip: `SEARCHING · ${sb.view}`, line: 'GPS SEARCHING', source: sb.name, sats: `${sb.view} in view` };
  if (g && g.status === 'nodevice') return { ok: false, fix: null, chip: 'NO RECEIVER', line: 'GPS NO RECEIVER', source: 'no receiver (GPS rail off?)', sats: null };
  return { ok: false, fix: null, chip: 'NO FIX', line: 'GPS NO FIX', source: g && g.status === 'down' ? 'no gpsd on this computer' : '—', sats: null };
}

// ---------- pieces ----------

function useWeb(handler: (e: KeyboardEvent) => void, deps: unknown[]) {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

// Ansuz (ᚨ), the rune for signals: Rune's mark, matching the app icon (desktop/icons/rune.svg).
function Ansuz({ size, color, weight = 9 }: { size: number; color: string; weight?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Path d="M36,94 V8 L66,29 M39.5,40 L66,58" fill="none" stroke={color} strokeWidth={weight} strokeLinecap="butt" strokeLinejoin="miter" strokeMiterlimit={10} />
    </Svg>
  );
}

type IconName = 'log' | 'wifi' | 'bt' | 'plane' | 'lora' | 'pin' | 'boards' | 'bars' | 'gear';
function Icon({ name, color, size = 18 }: { name: IconName; color: string; size?: number }) {
  const p = { stroke: color, strokeWidth: 1.8, fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === 'log' && (<><Rect x={5} y={3} width={14} height={18} {...p} /><Line x1={8} y1={8} x2={16} y2={8} {...p} /><Line x1={8} y1={12} x2={16} y2={12} {...p} /><Line x1={8} y1={16} x2={13} y2={16} {...p} /></>)}
      {name === 'wifi' && (<><Path d="M3 9.5a13 13 0 0 1 18 0" {...p} /><Path d="M6.5 13a8 8 0 0 1 11 0" {...p} /><Path d="M10 16.5a3 3 0 0 1 4 0" {...p} /><Circle cx={12} cy={19.5} r={1} fill={color} /></>)}
      {name === 'bt' && <Path d="M7 7l10 10-5 4V3l5 4L7 17" {...p} />}
      {name === 'plane' && <Path d="M2.5 13.5l8-2.5V5a1.5 1.5 0 0 1 3 0v6l8 2.5v2l-8-1.5V18l2.5 2v1.5L12 20.5 8.5 21.5V20L11 18v-4l-8.5 1.5z" {...p} />}
      {name === 'lora' && (<><Line x1={12} y1={10} x2={12} y2={21} {...p} /><Circle cx={12} cy={8} r={1.6} {...p} /><Path d="M8 4.5a6 6 0 0 0 0 7" {...p} /><Path d="M16 4.5a6 6 0 0 1 0 7" {...p} /><Path d="M5 2a10 10 0 0 0 0 12" {...p} /><Path d="M19 2a10 10 0 0 1 0 12" {...p} /></>)}
      {name === 'pin' && (<><Path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" fill={color} /><Circle cx={12} cy={10} r={2.3} fill="#000" /></>)}
      {name === 'boards' && (<><Rect x={4} y={6} width={16} height={12} {...p} /><Line x1={8} y1={3} x2={8} y2={6} {...p} /><Line x1={16} y1={3} x2={16} y2={6} {...p} /><Line x1={8} y1={18} x2={8} y2={21} {...p} /><Line x1={16} y1={18} x2={16} y2={21} {...p} /><Rect x={9} y={10} width={6} height={4} {...p} /></>)}
      {name === 'bars' && (<><Rect x={3} y={15} width={4} height={6} fill={color} /><Rect x={10} y={10} width={4} height={11} fill={color} /><Rect x={17} y={4} width={4} height={17} fill={color} /></>)}
      {name === 'gear' && (<><Circle cx={12} cy={12} r={3.2} {...p} /><Path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" {...p} /></>)}
    </Svg>
  );
}

function Key({ k }: { k: string }) {
  const t = useTheme();
  return <Text style={[h.key, { borderColor: t.fg, backgroundColor: t.fg, color: '#000' }]}>{k}</Text>;
}

// A bottom-bar button: its key (or controller button) and what it does. Big enough to tap on a Steam Deck.
function BarButton({ k, label, onPress, on, role = 'button' }: { k?: string; label: string; onPress: () => void; on?: boolean; role?: 'button' | 'switch' }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole={role} accessibilityState={role === 'switch' ? { checked: !!on } : undefined} accessibilityLabel={label}>
      {({ hovered, focused }: any) => {
        const lit = on || hovered || focused;
        return (
          <View style={[h.hint, { paddingHorizontal: 8, paddingVertical: IS_STEAM_DECK ? 6 : 3, borderWidth: 1, borderColor: on ? t.acc2 : t.line, backgroundColor: on ? t.acc2 : hovered || focused ? t.hi : 'transparent' }]}>
            {k ? <Text style={[h.key, { borderColor: lit ? '#000' : t.fg, backgroundColor: lit ? '#000' : t.fg, color: lit ? t.fg : '#000' }]}>{k}</Text> : null}
            <Text style={[h.body, { color: lit ? '#000' : t.fg }]}>{label}</Text>
          </View>
        );
      }}
    </Pressable>
  );
}

// The key beside the tabs (Q / E, or L1 / R1 on a Steam Deck): also a button.
function TabStep({ k, label, onPress }: { k: string; label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
      {({ hovered }: any) => <Text style={[h.key, { borderColor: hovered ? t.acc : t.fg, color: hovered ? t.acc : t.fg }]}>{k}</Text>}
    </Pressable>
  );
}

function Counter({ icon, value, label, color, small }: { icon: IconName; value: string; label: string; color?: string; small?: boolean }) {
  const t = useTheme();
  return (
    <View style={h.counter} accessibilityLabel={`${label}: ${value}`}>
      <Icon name={icon} color={color ?? t.fg} size={small ? 16 : 18} />
      <Text style={[h.counterText, small && { fontSize: 15 }, { color: color ?? t.fg }]}>{value}</Text>
    </View>
  );
}

function Leader({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={h.leader}>
      <Text style={[h.body, { color: t.fg }]}>{label}</Text>
      <View style={[h.dots, { borderColor: t.mute }]} />
      <Text style={[h.body, { color: t.fg }]}>{value}</Text>
    </View>
  );
}

function Crosshair({ color }: { color: string }) {
  return (
    <Svg width={34} height={34} viewBox="0 0 34 34">
      <Line x1={17} y1={0} x2={17} y2={34} stroke={color} strokeWidth={1} />
      <Line x1={0} y1={17} x2={34} y2={17} stroke={color} strokeWidth={1} />
    </Svg>
  );
}

function Cta({ label, arrow, primary, onPress }: { label: string; arrow: string; primary?: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress}>
      {({ hovered, focused, pressed }: any) => {
        const lit = hovered || focused;
        const bg = primary ? (lit ? t.accHover : t.acc) : lit ? t.hi : t.chip;
        const fg = primary ? t.ink : lit ? '#000' : t.fg;
        return (
          <View style={[h.cta, { backgroundColor: bg, opacity: pressed ? 0.85 : 1, marginTop: 0 }]}>
            <Text style={[h.ctaText, { color: fg }]}>{label}</Text>
            <Text style={[h.ctaText, { color: fg }]}>{arrow}</Text>
          </View>
        );
      }}
    </Pressable>
  );
}

// War Rig > Wi-Fi/Bluetooth: the connected boards, then this computer's adapters and SDRs.
function WifiBtView() {
  const dense = useDense();
  return <Screen><Cell flex={1}><ConnectedBoardsView /></Cell><Cell flex={dense ? 2 : 1}><ThisPcView /></Cell></Screen>;
}
// War Rig > Rune Link: your boards | finding new ones, and the Rune Link dongles.
function LinkView() {
  return (
    <Screen>
      <Cell flex={1.2}><BoardsView part="mine" /></Cell>
      <Col><BoardsView part="find" /><RuneLinkView /></Col>
    </Screen>
  );
}

const WORK: Partial<Record<SectionId, Record<string, React.ComponentType | undefined>>> = {
  flasher: { flash: FlashView, ota: OtaView, backups: BackupsView, releases: ReleasesView, other: OtherFirmwareView },
  drive: { live: DriveLive, devices: DevicesView, history: RunsView, streets: StreetsView },
  osint: { overview: OsintView, trends: TrendsView, suspicious: SuspiciousView, avicide: AvicideView, alerts: AlertListView, stingray: StingrayView, sources: OsintSourcesView, uploads: UploadsView, mesh: MeshView, spectrum: SpectrumView },
  map: { overview: MapTab },
  profile: { overview: ProfileOverview, stats: ProfileStats, levels: ProfileLevels, unlocks: ProfileUnlocks },
  settings: { updates: UpdatesView, keys: ApiKeysView, units: UnitsView, theme: ThemeView, sound: SoundView, privacy: PrivacyView, storage: StorageView, uploads: UploadSettingsView, exit: ExitView },
  rig: { overview: RigOverview, wifi: WifiBtView, link: LinkView, biscuit: BiscuitView, umbravox: UmbravoxView, mochinet: MochiNetView, subghz: SubGhzView, adsb: AdsbView, lora: LoraView, channels: ChannelsView },
};

// ---------- the HUD ----------

// Where the HUD is, so a redraw after an error (RootGuard) comes back to the same page,
// past the boot screen, instead of starting over.
const kept: { sec: SectionId; page: string; home: boolean; booted: boolean } = { sec: 'drive', page: 'overview', home: true, booted: false };

export function Hud() {
  // Record the drive track from the start, whichever page is open (drive/track.ts saves it).
  useEffect(() => { startTrack(); startRuns(); startAlerts(); loadProfile(); startSoundCues(); startDebrief(); startThreatWatch(); }, []);
  const t = useTheme();
  useUnits(); // the status rows show the units
  const priv = usePrivacy(); // every page re-renders when privacy mode changes
  useProfile(); // the Profile rows on the menu (username, level)
  const { width, height } = useWindowDimensions();
  const wide = width >= 1000;
  // Short or not-so-wide desktop screens (the uConsole is 1024x576 at 1.25 scale), and the Steam
  // Deck (1280x800, seen from arm's length): the tabs get their own row under the counters, and the
  // panels drop the big spacing.
  const compact = wide && (width < 1280 || height < 720 || IS_STEAM_DECK);
  // Dense (uConsole, Steam Deck, short windows; hudkit): thinner bars and menu, so pages get the height.
  const dense = useDense() && compact;
  const fl = useFlash();
  const lk = useLink();
  const lora = useLora();
  const radios = useRadios();
  const loraCount = loraSummary(lora).value;
  const adsb = useAdsb();
  const aircraftCount = adsb.status?.running ? String(adsb.aircraft.length) : '—';
  const live = connected(lk);
  const driving = live.some(counts);
  const total = (k: 'wifi' | 'ble') => (live.length ? live.reduce((a, b) => a + (b.stat?.[k] ?? 0), 0).toLocaleString() : '—');
  const rowsLogged = live.length ? live.reduce((a, b) => a + (b.sd?.rows ?? 0), 0).toLocaleString() : '—';
  const gps = gpsSummary(lk);
  const fwVer = fl.manifest ? `v${fl.manifest.version}` : '—';
  const [sec, setSec] = useState<SectionId>(kept.sec);
  const [page, setPage] = useState(kept.page);
  const [hidden, setHidden] = useState(false);
  // Home: the section list (menu A). Leaving it opens a section; Back from a section's overview returns.
  const [home, setHome] = useState(kept.home);
  // The boot screen first, every launch; any press continues to home.
  const [booting, setBooting] = useState(!kept.booted);
  // Settings > Theme > Boot screen asks to see the boot screen again: a preview, where Esc goes back
  // instead of quitting Rune.
  const [bootPreview, setBootPreview] = useState(false);
  useEffect(() => { if (!booting) setBootPreview(false); }, [booting]);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    const show = () => { setBootPreview(true); setBooting(true); };
    window.addEventListener('rune:boot', show);
    return () => window.removeEventListener('rune:boot', show);
  }, []);
  useEffect(() => { Object.assign(kept, { sec, page, home, booted: kept.booted || !booting }); }, [sec, page, home, booting]);
  const [homeSel, setHomeSel] = useState(0);
  const runs = useRuns();
  const alerts = useAlerts();
  const stingrays = useStingrays();
  useEffect(() => onGoTo((s, p) => { setSec(s as SectionId); setPage(p); setHidden(false); setHome(false); }), []);

  const section = SECTIONS.find((s) => s.id === sec) ?? SECTIONS[0];
  const current = section.pages.find((p) => p.id === page) ?? section.pages[0];

  const openSection = (id: SectionId) => {
    setSec(id); setPage('overview'); setHidden(false); setHome(false);
  };
  const goHome = () => { setHomeSel(Math.max(0, SECTIONS.findIndex((x) => x.id === sec))); setHome(true); };
  const showHome = home && width >= SCREEN_MIN_WIDTH;
  const tabs = SECTIONS;
  const step = (d: number) => {
    const i = tabs.findIndex((s) => s.id === sec);
    openSection(tabs[(i + d + tabs.length) % tabs.length].id);
  };

  // Keypad and keyboard: one set of actions (keypad.ts). The menu is the left list; "in page"
  // means focus is inside the page's own buttons (the work view, or the right panel's actions).
  const inPage = useRef(false);
  const leavePage = () => { inPage.current = false; blurFocused(); };
  const act = (a: PadAction) => {
    if (booting) { if ((a !== 'back' || bootPreview) && a !== 'privacy') setBooting(false); return; }
    if (a === 'privacy') { togglePrivacy(); return; } // works with the menu hidden too
    if (hidden && a !== 'menu') { setHidden(false); return; }
    if (a === 'menu') { setHidden((x) => !x); return; }
    if (a === 'prev' || a === 'next') { leavePage(); step(a === 'prev' ? -1 : 1); return; }
    if (a === 'start') { leavePage(); openSection('drive'); setPage('live'); return; }
    if (showHome) {
      if (a === 'up' || a === 'down') setHomeSel((i) => (i + (a === 'down' ? 1 : -1) + SECTIONS.length) % SECTIONS.length);
      else if (a === 'accept' || a === 'right') openSection(SECTIONS[homeSel].id);
      return;
    }
    // uConsole and Steam Deck: the pointer over a window that scrolls makes up/down scroll it
    // (keypad.ts), unless the D-pad is stepping through a page's buttons.
    if ((IS_UCONSOLE || IS_STEAM_DECK) && !inPage.current && (a === 'up' || a === 'down') && scrollUnderPointer(a === 'down' ? 1 : -1)) return;
    // Focus fell out of the page (the pressed button was replaced): put it back.
    if (inPage.current && !focusIn('content') && a !== 'back' && a !== 'left') { if (!enterZone('content')) inPage.current = false; return; }
    if (inPage.current) {
      if (a === 'up') moveInZone('content', -1);
      else if (a === 'down' || a === 'right') moveInZone('content', 1);
      else if (a === 'accept') pressFocused();
      else leavePage(); // left / back
      return;
    }
    if (a === 'up' || a === 'down') {
      const i = section.pages.findIndex((p) => p.id === current.id);
      const n = section.pages[(i + (a === 'down' ? 1 : -1) + section.pages.length) % section.pages.length];
      setPage(n.id);
    } else if (a === 'right' || a === 'accept') { if (enterZone('content')) inPage.current = true; }
    else if (a === 'back') { if (current.id === 'overview') goHome(); else setPage('overview'); }
  };
  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => watchGamepads((a) => actRef.current(a)), []);
  useEffect(() => { inPage.current = false; }, [sec, page]);

  useWeb((e) => {
    if (booting) {
      if (['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key)) return;
      if (e.key === 'Escape' && !bootPreview) { if (canQuit()) quitRune(); } else setBooting(false);
      e.preventDefault();
      return;
    }
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') { if (e.key === 'Escape') { leavePage(); e.preventDefault(); } return; }
    const k = e.key.toLowerCase();
    if (k === 'q') act('prev');
    else if (k === 'e') act('next');
    else if (k === 'c') act('menu');
    else if (k === 'p') togglePrivacy();
    else if (k === 'r' && home && !inPage.current) replayDebrief();
    else if (k === 'enter' && !inPage.current) { act('accept'); e.preventDefault(); } // in a page, Enter presses the button itself
    else {
      const a = keyAction(e);
      if (a) { act(a); e.preventDefault(); }
    }
  }, [sec, page, hidden, home, homeSel, booting, bootPreview]);

  const left = (
    <View style={[h.left, wide && { width: 210 }, compact && { gap: 10 }, dense && { width: 180, gap: 6 }]}>
      {dense ? null : compact ? (
        <View style={[h.logoBlock, h.logoRow, { backgroundColor: t.acc2 }]}>
          <Ansuz size={30} color={t.ink} weight={8} />
          <Text style={[h.logoText, { color: t.ink }]} numberOfLines={1}>RUNE / {section.tab.toUpperCase()}</Text>
        </View>
      ) : (
        <View style={[h.logoBlock, { backgroundColor: t.acc2 }]}>
          <Text style={[h.logoText, { color: t.ink }]}>RUNE /{'\n'}{section.tab.toUpperCase()}</Text>
          <View style={h.logoArt}>
            <Text style={[h.plus, { left: 0, top: 0, color: t.ink }]}>+</Text><Text style={[h.plus, { right: 0, top: 0, color: t.ink }]}>+</Text>
            <Ansuz size={wide ? 92 : 64} color={t.ink} />
            <Text style={[h.plus, { left: 0, bottom: 0, color: t.ink }]}>+</Text><Text style={[h.plus, { right: 0, bottom: 0, color: t.ink }]}>+</Text>
          </View>
        </View>
      )}

      <View style={{ gap: 2 }} accessibilityRole="menu">
        {section.pages.map((p) => {
          const grim = getTheme().frame === 'grimoire';
          const active = p.id === current.id;
          return (
            <Pressable key={p.id} onPress={() => setPage(p.id)} accessibilityRole="menuitem" accessibilityState={{ selected: active }}>
              {({ hovered, focused }: any) => {
                const lit = !active && (hovered || focused);
                return (
                  <View style={[h.navItem, compact && { paddingVertical: 6 }, dense && h.navDense, { backgroundColor: active ? t.fg : lit ? t.hover : t.glass, borderColor: active ? t.fg : t.line }]}>
                    {grim ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 }}>
                      <Sigil i={GLYPH[p.id] ?? glyphFor(p.label)} size={dense ? 6 : 7} color={active ? t.ink : t.violet2} />
                      <Text style={[h.navText, dense && h.navTextDense, { color: active ? '#000' : t.fg }]} numberOfLines={1}>{p.label.toUpperCase()}</Text>
                    </View> : <Text style={[h.navText, dense && h.navTextDense, { color: active ? '#000' : t.fg }]} numberOfLines={1}>{p.label.toUpperCase()}</Text>}
                    {active ? <Text style={[h.navText, dense && h.navTextDense, { color: '#000' }]}>→</Text> : null}
                  </View>
                );
              }}
            </Pressable>
          );
        })}
      </View>

      {dense ? null : <View style={{ gap: 0 }}>
        <View style={[h.sessionHead, { backgroundColor: t.acc2 }]}><Text style={[h.navText, { color: t.ink }]}>{driving ? 'DRIVING' : live.length ? 'READY' : 'NO SESSION'}</Text></View>
        <View style={[h.sessionBody, { backgroundColor: t.glass }]}>
          <View style={h.sRow}><Icon name="pin" color={gps.ok ? t.acc : t.mute} /><Text style={[h.body, { color: t.fg }]}>{gps.line}</Text></View>
          <View style={h.sRow}><Icon name="boards" color={t.fg} /><Text style={[h.body, { color: t.fg }]}>{live.length} BOARD{live.length === 1 ? '' : 'S'}</Text></View>
          <View style={h.sRow}><View style={[h.dot, { backgroundColor: driving ? t.acc2 : t.mute }]} /><Text style={[h.body, { color: t.fg }]}>{driving ? 'RUNNING' : 'IDLE'}</Text></View>
        </View>
      </View>}
      <GpsColumn compact={compact} />
    </View>
  );

  const rows = statusRows(sec, fl, lk, lora, radios);
  const homeTags: Partial<Record<SectionId, HomeTag>> = {};
  if (driving) homeTags.drive = { text: 'LIVE', tone: 'lime' };
  if (live.some((b) => b.kind === 'biscuit' && b.bnodes?.role === 'manager')) homeTags.rig = { text: 'NODES', tone: 'violet' };
  if (alerts.live.length) homeTags.osint = { text: `${alerts.live.length} ALERT${alerts.live.length === 1 ? '' : 'S'}`, tone: 'alert' };
  const newStingrays = stingrays.alerts.filter((a) => !a.dismissed).length;
  if (newStingrays) homeTags.osint = { text: `${newStingrays} STINGRAY${newStingrays === 1 ? '' : 'S'}`, tone: 'alert' };
  const Work = WORK[sec]?.[current.id];
  // Every page with its own view gets the whole centre on a desktop window and fits it: no page
  // scrolling, its panels are windows that scroll inside (hudkit Screen). Overviews keep the info panel.
  const fullPage = !!Work && width >= SCREEN_MIN_WIDTH;
  const statusFor = current.id === 'overview' || !!Work;
  const right = (
    <View style={[h.right, { backgroundColor: t.glass }, wide && { width: 380 }, compact && { width: 360, padding: 20, gap: 6 }, dense && { width: 460, padding: 12, gap: 4 }]} {...(Work ? {} : zoneAttr('content'))}>
      {dense ? null : <Text style={[h.title, { color: t.acc2 }, (!wide || compact) && { fontSize: 40, lineHeight: 46 }]} accessibilityRole="header">RUNE</Text>}
      <Text style={[h.subtitle, { color: t.fg }]}>{section.tab.toUpperCase()} / {current.label.toUpperCase()}</Text>
      <View style={[h.rule, { backgroundColor: t.line }]} />
      <Text style={[h.body, { color: t.fg }]}>{current.text}</Text>
      <Text style={[h.body, { color: t.fg }]}>{section.line}</Text>

      {statusFor ? (
        <View style={{ gap: 4, marginTop: 14 }}>
          <Text style={[h.section, { color: t.acc2 }]}>STATUS</Text>
          {rows.map(([l, v]) => <Leader key={l} label={l} value={v} />)}
          {current.id === 'overview' && (sec === 'drive' || sec === 'rig') ? (
            <View style={{ gap: 6, marginTop: 12 }}>
              <Text style={[h.section, { color: t.acc2 }]}>RUNE LINK</Text>
              <RuneLinkSection compact />
            </View>
          ) : null}
        </View>
      ) : (
        <View style={{ gap: 4, marginTop: 14 }}>
          <Text style={[h.section, { color: t.acc2 }]}>PLANNED</Text>
          {(current.planned ?? []).map((p) => (
            <View key={p} style={{ flexDirection: 'row', gap: 10 }}>
              <Text style={[h.body, { color: t.acc }]}>›</Text>
              <Text style={[h.body, { color: t.fg, flex: 1 }]}>{p}</Text>
            </View>
          ))}
        </View>
      )}

      {dense ? null : <View style={[h.rule, { backgroundColor: t.line }]} />}
      {sec === 'flasher' ? <Text style={[h.body, { color: t.fg }]}>Nothing is bundled; firmware comes from the site.</Text> : null}

      {dense ? null : sec === 'flasher' ? (
        <View style={{ gap: 8 }}>
          {current.id !== 'flash' ? <Cta label="FLASH A BOARD" arrow="→" primary onPress={() => setPage('flash')} /> : null}
          {current.id !== 'other' ? <Cta label="OTHER FIRMWARE" arrow="→" onPress={() => setPage('other')} /> : null}
          <Cta label="OPEN PUBLIC FLASHER" arrow="↗" onPress={() => { if (typeof window !== 'undefined') window.open(FLASHER_SITE, '_blank'); }} />
        </View>
      ) : sec === 'drive' ? (
        <View style={{ gap: 8 }}>
          {current.id !== 'live' ? <Cta label="LIVE" arrow="→" primary onPress={() => setPage('live')} /> : null}
          {current.id !== 'history' ? <Cta label="HISTORY" arrow="→" onPress={() => setPage('history')} /> : null}
          <Cta label="CONNECT BOARDS" arrow="→" onPress={() => { openSection('rig'); setPage('wifi'); }} />
        </View>
      ) : sec === 'rig' ? (
        <View style={{ gap: 8 }}>
          {current.id !== 'wifi' ? <Cta label="WI-FI/BLUETOOTH" arrow="→" primary onPress={() => setPage('wifi')} /> : null}
          {current.id !== 'subghz' ? <Cta label="SUB-GHZ" arrow="→" onPress={() => setPage('subghz')} /> : null}
          {current.id !== 'lora' ? <Cta label="LORA" arrow="→" onPress={() => setPage('lora')} /> : null}
          <Cta label="DRIVE" arrow="→" onPress={() => { openSection('drive'); setPage('live'); }} />
        </View>
      ) : (
        <View style={[h.cta, { borderColor: t.chip, borderWidth: 2 }]}>
          <Text style={[h.ctaText, { color: t.mute }]}>NOT BUILT YET</Text>
        </View>
      )}

      {compact ? null : <View style={[h.rule, { backgroundColor: t.line }]} />}
      {compact ? null : <View style={h.foot}>
        <Crosshair color={t.line} />
        <Text style={[h.small, { color: t.mute }]}>
          RUNE_v{VERSION} // LINUX{'\n'}{section.tab.toUpperCase()} MODULE{'\n'}FW {fwVer} // {driving ? 'DRIVING' : 'NO SESSION'}
        </Text>
      </View>}
    </View>
  );

  const tabList = SECTIONS.map((s) => {
    const active = s.id === sec;
    return (
      <Pressable key={s.id} onPress={() => openSection(s.id)} accessibilityRole="tab" accessibilityState={{ selected: active }} style={compact ? { flexGrow: 1 } : undefined}>
        {({ hovered, focused }: any) => (
          <View style={[h.tab, compact && h.tabCompact, dense && { paddingVertical: 3 }, { backgroundColor: active ? t.fg : hovered || focused ? t.hover : 'transparent' }]}>
            <Text style={[h.tabText, compact && { fontSize: 13 }, { color: active ? '#000' : hovered || focused ? t.fg : t.sub }]} numberOfLines={1}>{s.tab.toUpperCase()}</Text>
          </View>
        )}
      </Pressable>
    );
  });
  const gpsCounter = (
    <View style={[h.pill, { borderColor: t.line2 }]} accessibilityLabel={`GPS: ${gps.chip}`}>
      <Text style={[h.pillText, { color: t.sub }]}>GPS <Text style={{ color: gps.ok ? t.acc : t.mute }}>{gps.chip}</Text></Text>
    </View>
  );
  const lv = currentLevel(getProfile());
  const levelChip = (
    <View style={[h.pill, { borderColor: t.idBorder, backgroundColor: t.idFill }]} accessibilityLabel={lv ? `Level ${lv.level}` : 'Level not known yet'}>
      <Text style={[h.pillText, { color: t.violet2 }]}>LV {lv ? String(lv.level).padStart(2, '0') : '—'}</Text>
      <View style={[h.lvBar, { backgroundColor: t.idTrack }]}><View style={{ width: `${Math.round((lv?.frac ?? 0) * 100)}%`, height: '100%', backgroundColor: t.violet }} /></View>
    </View>
  );
  const runeChip = (
    <View style={[h.logo, { backgroundColor: t.fg }]}>
      <Ansuz size={compact ? 16 : 20} color="#000" weight={10} />
      <Text style={[h.logoWord, { color: '#000' }, compact && { fontSize: 14 }]}>RUNE</Text>
    </View>
  );
  const sessionWord = driving ? 'DRIVING' : live.length ? 'READY' : 'NO SESSION';
  const pad = dense ? 6 : compact ? 14 : 56;

  return (
    <View style={[h.fill, { backgroundColor: t.bg }]}>
      {/* The theme's background (stock: the Baph0Mau5 art, regraded for the 2026-12-09 redesign).
          Inside a section it steps back behind the pages; home shows it whole. */}
      <Backdrop veiled={!showHome} strong={!showHome && sec === 'drive'} />

      {/* top bar */}
      {compact ? (
        <View style={{ backgroundColor: t.bg, borderBottomWidth: 1, borderColor: t.line }}>
          <View style={[h.top, { paddingBottom: 6, gap: 18 }, dense && { paddingTop: 4, paddingBottom: 4 }]}>
            {runeChip}
            {levelChip}
            <Counter icon="log" value={rowsLogged} label="Rows logged" small />
            <Counter icon="wifi" value={total('wifi')} label="Wi-Fi seen" small />
            <Counter icon="bt" value={total('ble')} label="Bluetooth seen" small />
            <Counter icon="plane" value={aircraftCount} label="Aircraft" small />
            <Counter icon="lora" value={loraCount} label="LoRa nodes" small />
            <View style={h.fill} />
            {gpsCounter}
            {showHome ? <Text style={[h.pillText, { color: t.mute, letterSpacing: 1 }]}>{sessionWord}</Text> : null}
          </View>
          {showHome ? null : <View style={[h.tabs, h.tabRow, dense && { paddingBottom: 4 }]} accessibilityRole="tablist">
            <TabStep k={IS_STEAM_DECK ? 'L1' : 'Y'} label="Previous tab" onPress={() => { leavePage(); step(-1); }} />
            {tabList}
            <TabStep k={IS_STEAM_DECK ? 'R1' : 'X'} label="Next tab" onPress={() => { leavePage(); step(1); }} />
          </View>}
        </View>
      ) : (
        <View style={[h.top, { backgroundColor: t.bg, borderBottomWidth: 1, borderColor: t.line }]}>
          {runeChip}
          {wide ? levelChip : null}
          {wide ? (
            <View style={h.counters}>
              <Counter icon="log" value={rowsLogged} label="Rows logged" />
              <Counter icon="wifi" value={total('wifi')} label="Wi-Fi seen" />
              <Counter icon="bt" value={total('ble')} label="Bluetooth seen" />
              <Counter icon="plane" value={aircraftCount} label="Aircraft" />
              <Counter icon="lora" value={loraCount} label="LoRa nodes" />
              {gpsCounter}
            </View>
          ) : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={h.tabs}>
            {wide ? <TabStep k={IS_STEAM_DECK ? 'L1' : 'Q'} label="Previous tab" onPress={() => { leavePage(); step(-1); }} /> : null}
            {tabList}
            {wide ? <TabStep k={IS_STEAM_DECK ? 'R1' : 'E'} label="Next tab" onPress={() => { leavePage(); step(1); }} /> : null}
          </ScrollView>
        </View>
      )}

      {/* panels */}
      {hidden ? <View style={h.fill} /> : showHome ? (
        <Resolve k="home" delay={50} style={h.fill}>
          <Home onReplay={() => replayDebrief()} sections={SECTIONS} sel={homeSel} onSel={setHomeSel} onOpen={(id) => openSection(id as SectionId)}
            onStart={() => { openSection('drive'); setPage('live'); }} tags={homeTags} link={lk} runs={runs} driving={driving} />
        </Resolve>
      ) : wide ? (
        <View style={[h.fill, h.mid, compact && { paddingHorizontal: 20, gap: 14 }, dense && { paddingHorizontal: 8, gap: 8 }]}>
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingTop: pad, paddingBottom: dense ? 6 : 14 }}><Resolve k={sec} delay={50}>{left}</Resolve></ScrollView>
          {Work && fullPage ? (
            <View style={[h.fill, { paddingTop: pad, paddingBottom: dense ? 6 : 10, minHeight: 0 }]} {...zoneAttr('content')}>
              <Resolve k={`${sec}/${current.id}`} group={sec} delay={150} style={[h.fill, { minHeight: 0 }]}><Screen><PageGuard key={`${sec}/${current.id}`}><Work /></PageGuard></Screen></Resolve>
            </View>
          ) : Work ? (
            <ScrollView style={h.fill} contentContainerStyle={{ paddingTop: pad, paddingBottom: 14, alignItems: 'center' }}>
              <Resolve k={`${sec}/${current.id}`} group={sec} delay={150} style={{ width: '100%', maxWidth: 760 }}><View {...zoneAttr('content')}><PageGuard key={`${sec}/${current.id}`}><Work /></PageGuard></View></Resolve>
            </ScrollView>
          ) : <View style={h.fill} />}
          {!fullPage && (!Work || width >= 1360) ? <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingTop: pad, paddingBottom: 14 }}><Resolve k={`${sec}/${current.id}`} group={sec} delay={300}>{right}</Resolve></ScrollView> : null}
        </View>
      ) : (
        width >= SCREEN_MIN_WIDTH ? (
          // A not-so-wide desktop window (tiled at half a screen): still one screen.
          // The side menu would not fit, so the section's pages go in one row above it.
          <View style={[h.fill, { padding: 12, paddingTop: 8, gap: 8, minHeight: 0 }]}>
            <View style={[h.tabs, { flexWrap: 'wrap', gap: 6 }]}>
              {section.pages.map((p) => (
                <Pressable key={p.id} onPress={() => setPage(p.id)} accessibilityRole="button"
                  style={[h.tab, { backgroundColor: p.id === current.id ? t.acc : t.chip, paddingVertical: 4 }]}>
                  <Text style={[h.tabText, { color: p.id === current.id ? '#000' : t.fg, fontSize: 13 }]}>{p.label.toUpperCase()}</Text>
                </Pressable>
              ))}
            </View>
            {Work ? <View style={[h.fill, { minHeight: 0 }]} {...zoneAttr('content')}><Screen><PageGuard key={`${sec}/${current.id}`}><Work /></PageGuard></Screen></View>
              : <ScrollView style={[h.fill, { borderWidth: 1, borderColor: t.accLine }]}>{right}</ScrollView>}
          </View>
        ) : (
        <ScrollView style={h.fill} contentContainerStyle={{ padding: 16, gap: 16 }}>{left}{Work ? <View {...zoneAttr('content')}><PageGuard key={`${sec}/${current.id}`}><Work /></PageGuard></View> : null}{right}</ScrollView>
        )
      )}

      {/* A board asks for its pairing code: Rune Link shows it in place; any other page gets it on top
          (a remembered board can ask while it reconnects). */}
      {lk.passkeyFor && !(sec === 'rig' && current.id === 'link') ? (
        <View style={h.overlay} accessibilityViewIsModal>
          <View style={[h.overlayBox, { backgroundColor: t.bg, borderColor: t.acc }]}><PasskeyBox s={lk} /></View>
        </View>
      ) : null}

      {/* bottom bar */}
      <View style={[h.bottom, { backgroundColor: t.bg }, compact && { paddingVertical: 7 }, dense && { paddingVertical: 3, gap: 12 }]}>
        {/* Real buttons (touch, mouse, or the key / controller button shown on each). */}
        {compact ? <View style={h.hint}><Key k="A" /><Text style={[h.body, { color: t.fg }]}>Open</Text></View> : null}
        <BarButton k={IS_STEAM_DECK || compact ? 'B' : 'Esc'} label="Back" onPress={() => act('back')} />
        {wide ? <BarButton k={IS_STEAM_DECK ? 'X' : compact ? 'SEL' : 'C'} label={hidden ? 'Show menu' : 'Hide menu'} onPress={() => act('menu')} /> : null}
        <BarButton k={IS_STEAM_DECK ? 'Y' : compact ? undefined : 'P'} label={priv ? 'PRIVACY ON' : 'PRIVACY'} on={priv} role="switch" onPress={togglePrivacy} />
        {IS_STEAM_DECK || compact ? <BarButton k={IS_STEAM_DECK ? '☰' : 'START'} label="Drive" onPress={() => act('start')} /> : null}
        {wide ? <View style={[h.vrule, { backgroundColor: t.line }]} /> : null}
        {wide && !compact ? <Text style={[h.body, { color: t.fg }]}>RUNE v{VERSION} / LINUX</Text> : null}
        <View style={h.fill} />
        {wide ? <Icon name="bars" color={t.mute} /> : null}
        <View style={h.hint}><Icon name="boards" color={t.mute} /><Text style={[h.body, { color: t.fg }]}>{live.length} BOARD{live.length === 1 ? '' : 'S'}</Text></View>
        <View style={h.hint}><View style={[h.dot, { backgroundColor: driving ? t.acc2 : t.mute }]} /><Text style={[h.body, { color: t.fg }]}>{driving ? 'RUNNING' : 'IDLE'}</Text></View>
        {wide ? <View style={[h.vrule, { backgroundColor: t.line }]} /> : null}
        <Pressable onPress={() => openSection('settings')} accessibilityRole="button" accessibilityLabel="Settings">
          {({ hovered }: any) => <Icon name="gear" color={hovered ? t.acc : t.fg} size={20} />}
        </Pressable>
      </View>
      <PageGuard quiet><StingrayToasts /></PageGuard>
      <PageGuard quiet><StingraySubmitPrompt /></PageGuard>
      <PageGuard quiet><AlertToasts onMap={() => { setSec('drive'); setPage('live'); setHidden(false); }} /></PageGuard>
      {booting ? null : <PageGuard quiet><GpsWarning /></PageGuard>}
      {booting ? null : <PageGuard quiet><LevelUp /></PageGuard>}
      {booting ? null : <PageGuard quiet><DebriefHost /></PageGuard>}
      {booting ? null : <PageGuard quiet><ThreatHost /></PageGuard>}
      {booting ? null : <PageGuard quiet><RiteToastHost show={ritesOf(getTheme()).wards || (sec === 'rig' && current.id === 'umbravox')} /></PageGuard>}
      {booting ? <Boot boards={live.length} version={VERSION} preview={bootPreview} onContinue={() => setBooting(false)} /> : null}
    </View>
  );
}

const h = StyleSheet.create({
  fill: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 16, paddingVertical: 10 },
  logo: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 3 },
  logoWord: { fontFamily: PIXEL, fontSize: 18, letterSpacing: 1 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  pillText: { fontFamily: MONO, fontSize: 11 },
  lvBar: { width: 56, height: 4, overflow: 'hidden' },
  counters: { flexDirection: 'row', alignItems: 'center', gap: 22, flexShrink: 1, flex: 1, paddingLeft: 6 },
  counter: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  counterText: { fontFamily: MONO, fontSize: 17, fontVariant: ['tabular-nums'] },
  tabs: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tab: { paddingHorizontal: 13, paddingVertical: 6 },
  tabCompact: { paddingHorizontal: 8, paddingVertical: 5, alignItems: 'center' },
  tabRow: { paddingHorizontal: 16, paddingBottom: 8, gap: 6 },
  tabText: { fontFamily: MONO_MED, fontSize: 13, letterSpacing: 1 },
  key: { fontFamily: MONO_MED, fontSize: 13, borderWidth: 1.5, paddingHorizontal: 6, paddingVertical: 1, minWidth: 24, textAlign: 'center' },
  mid: { flexDirection: 'row', paddingHorizontal: 48, gap: 16 },
  left: { gap: 16 },
  logoBlock: { padding: 14, gap: 10 },
  logoRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9 },
  logoText: { fontFamily: MONO_BOLD, fontSize: 16, lineHeight: 20, letterSpacing: 0.5 },
  logoArt: { alignItems: 'center', justifyContent: 'center', paddingVertical: 10, borderTopWidth: 1, borderColor: 'rgba(0,0,0,0.25)' },
  plus: { position: 'absolute', fontFamily: MONO, fontSize: 16, color: '#000' },
  navItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8, borderWidth: 1 },
  navText: { fontFamily: SANS_BOLD, fontSize: 15, letterSpacing: 0.8 },
  navDense: { paddingVertical: 3, paddingHorizontal: 10 },
  navTextDense: { fontSize: 12, letterSpacing: 0.4 },
  sessionHead: { paddingHorizontal: 16, paddingVertical: 7 },
  sessionBody: { paddingHorizontal: 16, paddingVertical: 10, gap: 10 },
  sRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dot: { width: 16, height: 16, borderRadius: 8 },
  right: { padding: 26, gap: 8 },
  title: { fontFamily: PIXEL, fontSize: 48, lineHeight: 56, letterSpacing: 2 },
  subtitle: { fontFamily: MONO, fontSize: 16, letterSpacing: 0.6 },
  rule: { height: 1, marginVertical: 12 },
  section: { fontFamily: MONO_MED, fontSize: 18, letterSpacing: 0.8, marginBottom: 2 },
  body: { fontFamily: MONO, fontSize: 15, lineHeight: 22 },
  leader: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  dots: { flex: 1, borderBottomWidth: 1.5, borderStyle: 'dotted', marginBottom: 6, minWidth: 16 },
  cta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 11, marginTop: 10 },
  ctaText: { fontFamily: SANS_BOLD, fontSize: 15, letterSpacing: 1.6 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  small: { fontFamily: MONO, fontSize: 11, lineHeight: 16 },
  bottom: { flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 16, paddingVertical: 10, flexWrap: 'wrap' },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  vrule: { width: 1, height: 22 },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  overlayBox: { width: '100%', maxWidth: 440, borderWidth: 2, padding: 8 },
});
