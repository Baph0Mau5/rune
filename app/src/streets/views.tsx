// Drive > Streets: which streets were driven and how long ago, a planner for a route down the ones
// never driven (then the stalest), and where the street layout comes from (Overpass for the area on
// screen, or whole regions downloaded from Geofabrik and imported on this computer).
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Bar, Body, Cell, Check, Col, Heading, HudButton, Leader, Panel, Rule, Screen } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { bestFix } from '../boards/link';
import { distUnit, fromKm, toKm, useUnits } from '../units';
import { StreetsMap } from './map';
import type { Picked } from './map';
import {
  addStop, BUCKETS, bytesText, clearPlan, clearStops, daysText, deleteFile, download, exportGpx, fetchForPlan, fetchHere, forget, getStreets, importRegion, Job,
  loadCatalog, makeCustom, makePlan, MIN_ZOOM, moveStop, openFolder, pause, PLAN_COLOR, refreshStatus, Region, removeStop, setOnLive, setOpts, setPlanner, setStart,
  setView, stopAtGps, stopFetch, streetsSupported, StreetsState, subscribeStreets, wantSizes,
} from './store';
import { NextTurn, StepList } from '../nav/directions';
import { CopyCommand } from '../setupcmd';

const CLASS_TEXT = ['motorway', 'trunk road', 'primary road', 'secondary road', 'tertiary road', 'minor road', 'residential street', 'living street',
  'motorway ramp', 'trunk ramp', 'primary ramp', 'secondary ramp', 'tertiary ramp'];

export function useStreets(): StreetsState {
  const [s, setS] = useState(getStreets());
  useEffect(() => subscribeStreets(setS), []);
  return s;
}

// Lengths come in km; shown in the unit chosen in Settings > Units.
const km = (x: number) => { const v = fromKm(x); return v >= 10 ? v.toFixed(0) : v.toFixed(1); };
const date = (t: number) => new Date(t).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
const dur = (s: number) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);

function Legend({ s, hidden, toggle }: { s: StreetsState; hidden: boolean[]; toggle: (i: number) => void }) {
  const t = useTheme();
  useUnits();
  const c = s.coverage;
  return (
    <View style={v.chips}>
      {BUCKETS.map((b, i) => (
        <Pressable key={b.label} onPress={() => toggle(i)} accessibilityRole="switch" accessibilityState={{ checked: !hidden[i] }}
          style={[v.chip, { borderColor: hidden[i] ? 'rgba(255,255,255,0.15)' : b.color }]}>
          <View style={[v.swatch, { backgroundColor: hidden[i] ? 'transparent' : b.color, borderColor: b.color }]} />
          <Text style={[v.chipText, { color: hidden[i] ? t.mute : t.fg }]}>{b.label}</Text>
          {c ? <Text style={[v.chipText, { color: hidden[i] ? t.mute : b.color }]}>{km(c.km[i])} {distUnit()}</Text> : null}
        </Pressable>
      ))}
      <View style={[v.chip, { borderColor: PLAN_COLOR }]}><View style={[v.swatch, { backgroundColor: PLAN_COLOR, borderColor: PLAN_COLOR }]} /><Text style={[v.chipText, { color: t.fg }]}>Planned route</Text></View>
    </View>
  );
}

function MapStatus({ s }: { s: StreetsState }) {
  useUnits();
  const z = s.view?.zoom ?? 0;
  const e = s.estimate;
  const f = s.status?.fetching;
  if (f) return <Body small>Fetching streets from Overpass: tile {f.done + 1} of {f.total} ({bytesText(f.bytes)} so far)…</Body>;
  if (z && z < MIN_ZOOM) return <Body mute small>Zoom in to see street coverage (zoom {z}, needs {MIN_ZOOM}).</Body>;
  if (s.covError) return <Body mute small>{s.covError}</Body>;
  if (e && e.missing === e.tiles && e.tiles) return <Body small>No streets loaded here yet. Street data &gt; Fetch streets here, or download a region.</Body>;
  if (e && e.missing) return <Body small>{e.missing} of {e.tiles} tiles in view have no streets loaded yet.</Body>;
  if (s.covLoading) return <Body mute small>Matching your drives to the streets…</Body>;
  const c = s.coverage;
  if (c) {
    const total = c.km.reduce((a, b) => a + b, 0);
    const driven = total - c.km[BUCKETS.length - 1];
    return <Body mute small>{km(driven)} of {km(total)} {distUnit()} driven in view ({total ? Math.round((driven / total) * 100) : 0}%). Click a street for when it was last driven.</Body>;
  }
  return null;
}

function PlanPanel({ s, picking, setPicking }: { s: StreetsState; picking: boolean; setPicking: (b: boolean) => void; flex?: number }) {
  const t = useTheme();
  const o = s.opts;
  const u = useUnits();
  const shown = (b: number) => (o.mode === 'km' ? String(Math.round(fromKm(b) * 10) / 10) : String(b));
  const [budget, setBudget] = useState(shown(o.budget));
  const [fresh, setFresh] = useState(String(o.freshDays));
  const [msg, setMsg] = useState('');
  useEffect(() => { setBudget(shown(o.budget)); }, [o.mode, u]); // eslint-disable-line react-hooks/exhaustive-deps
  const useGps = () => { const f = bestFix(); if (f) { setStart([f.lat, f.lon]); setMsg(''); } else setMsg('No GPS fix right now: pick the start on the map.'); };
  const p = s.plan;
  const shown2 = p && (p.kind ?? 'coverage') === s.planner ? p : null;
  return (
    <Panel style={{ gap: 8 }}>
      <Heading>PLAN A ROUTE</Heading>
      <View style={v.row}>
        <HudButton label="Best coverage" primary={s.planner === 'coverage'} onPress={() => { setPlanner('coverage'); setPicking(false); }} />
        <HudButton label="My route" primary={s.planner === 'custom'} onPress={() => { setPlanner('custom'); setPicking(false); }} />
      </View>
      {s.planner === 'custom' ? <CustomForm s={s} picking={picking} setPicking={setPicking} /> : <>
      <Body small>A route down streets you have never driven first, then the ones driven longest ago. One-way streets are respected.</Body>
      <Text style={[v.label, { color: t.mute }]}>START</Text>
      <View style={v.row}>
        <HudButton label="My GPS" onPress={useGps} />
        <HudButton label={picking ? 'Click the map…' : 'Pick on map'} primary={picking} onPress={() => setPicking(!picking)} />
      </View>
      <Body mute small>{s.start ? `${s.start[0].toFixed(5)}, ${s.start[1].toFixed(5)}` : 'not set'}{msg ? ` · ${msg}` : ''}</Body>
      <Text style={[v.label, { color: t.mute }]}>BUDGET</Text>
      <View style={v.row}>
        <TextInput value={budget} onChangeText={(x) => { setBudget(x); const n = Number(x); if (n > 0) setOpts({ budget: o.mode === 'km' ? toKm(n) : n }); }} keyboardType="numeric"
          style={[v.input, { color: t.fg, borderColor: t.line, width: 70 }]} />
        <HudButton label="Minutes" primary={o.mode === 'min'} onPress={() => setOpts({ mode: 'min', budget: 45 })} />
        <HudButton label={u === 'imperial' ? 'Miles' : 'Km'} primary={o.mode === 'km'} onPress={() => setOpts({ mode: 'km', budget: u === 'imperial' ? toKm(15) : 25 })} />
      </View>
      <View style={v.row}>
        <Text style={[v.lineText, { color: t.fg }]}>Fresh for</Text>
        <TextInput value={fresh} onChangeText={(x) => { setFresh(x); const n = Number(x); if (n >= 0 && x !== '') setOpts({ freshDays: n }); }} keyboardType="numeric"
          style={[v.input, { color: t.fg, borderColor: t.line, width: 60 }]} />
        <Text style={[v.lineText, { color: t.fg }]}>days</Text>
      </View>
      <Body mute small>Streets driven more recently than that are left out.</Body>
      <Check checked={o.loop} onChange={(x) => setOpts({ loop: x })} label="End back at the start" />
      <Check checked={o.highways} onChange={(x) => setOpts({ highways: x })} label="Count motorways and trunk roads too" />
      <View style={v.row}>
        <HudButton primary label={s.planning ? 'Planning…' : 'Plan route'} disabled={s.planning || !s.start} onPress={() => makePlan()} />
      </View>
      {s.planError ? <Body bad small>{s.planError}</Body> : null}
      {s.planMissing ? (
        <View style={{ gap: 6 }}>
          <Body small>The planner needs {s.planMissing.length} more street tile{s.planMissing.length === 1 ? '' : 's'} around the start.</Body>
          <View style={v.row}>
            <HudButton primary label="Fetch them" onPress={() => fetchForPlan()} />
            <HudButton label="Plan with what's here" onPress={() => makePlan(true)} />
          </View>
        </View>
      ) : null}
      </>}
      {shown2 ? <PlanResult s={s} p={shown2} setMsg={setMsg} /> : null}
      {msg && s.planner === 'custom' ? <Body mute small>{msg}</Body> : null}
    </Panel>
  );
}

function CustomForm({ s, picking, setPicking }: { s: StreetsState; picking: boolean; setPicking: (b: boolean) => void }) {
  const t = useTheme();
  const [msg, setMsg] = useState('');
  return (
    <View style={{ gap: 8 }}>
      <Body small>Your own route: put stops on the map in the order you want to drive them, and Rune routes between them over the streets, one-way streets respected.</Body>
      <View style={v.row}>
        <HudButton label={picking ? 'Adding stops: click the map…' : 'Add stops on map'} primary={picking} onPress={() => setPicking(!picking)} />
        <HudButton label="Start at my GPS" onPress={() => setMsg(stopAtGps(bestFix()) ? '' : 'No GPS fix right now.')} />
      </View>
      {msg ? <Body mute small>{msg}</Body> : null}
      <Text style={[v.label, { color: t.mute }]}>STOPS</Text>
      {s.stops.length ? s.stops.map((st, i) => (
        <View key={`${i}-${st[0]}-${st[1]}`} style={v.stopRow}>
          <Text style={[v.stopNum, { color: '#000', backgroundColor: PLAN_COLOR }]}>{i + 1}</Text>
          <Text style={[v.lineText, { color: t.fg, flex: 1 }]} numberOfLines={1}>{st[0].toFixed(5)}, {st[1].toFixed(5)}</Text>
          <Pressable onPress={() => moveStop(i, -1)} disabled={i === 0} accessibilityLabel="Move up"><Text style={[v.stopBtn, { color: i === 0 ? t.line2 : t.fg }]}>↑</Text></Pressable>
          <Pressable onPress={() => moveStop(i, 1)} disabled={i === s.stops.length - 1} accessibilityLabel="Move down"><Text style={[v.stopBtn, { color: i === s.stops.length - 1 ? t.line2 : t.fg }]}>↓</Text></Pressable>
          <Pressable onPress={() => removeStop(i)} accessibilityLabel="Remove stop"><Text style={[v.stopBtn, { color: t.bad }]}>×</Text></Pressable>
        </View>
      )) : <Body mute small>None yet.</Body>}
      <View style={v.row}>
        <HudButton primary label={s.planning ? 'Routing…' : 'Route it'} disabled={s.planning || s.stops.length < 2} onPress={() => { setPicking(false); makeCustom(); }} />
        {s.stops.length ? <HudButton label="Clear stops" onPress={() => { clearStops(); if (s.plan?.kind === 'custom') clearPlan(); }} /> : null}
      </View>
      {s.planning ? <Body mute small>Fetching any streets the route needs, then routing. A long route can take a minute.</Body> : null}
      {s.planError ? <Body bad small>{s.planError}</Body> : null}
    </View>
  );
}

function PlanResult({ s, p, setMsg }: { s: StreetsState; p: NonNullable<StreetsState['plan']>; setMsg: (m: string) => void }) {
  const t = useTheme();
  const [list, setList] = useState(false);
  const custom = p.kind === 'custom';
  return (
        <View style={{ gap: 4 }}>
          <Rule />
          <Leader label="Distance" value={`${km(p.totalKm)} ${distUnit()}${p.loop ? ' loop' : ''}`} />
          <Leader label="Driving time" value={`about ${dur(p.minutes * 60)}`} />
          {custom ? <Leader label="Stops" value={String(p.stops?.length ?? 0)} /> : <>
          <Leader label="Never driven" value={`${km(p.newKm)} ${distUnit()}`} />
          <Leader label="Driven long ago" value={`${km(p.staleKm)} ${distUnit()}`} />
          </>}
          {p.note ? <Body mute small>{p.note}</Body> : null}
          {!custom && p.missing.length ? <Body mute small>{p.missing.length} tile{p.missing.length === 1 ? '' : 's'} near the start had no streets loaded, so the route stays out of them.</Body> : null}
          {p.steps?.length ? (
            <View style={{ gap: 6, marginTop: 6 }}>
              <Text style={[v.label, { color: t.mute }]}>DIRECTIONS · {p.steps.length} STEPS</Text>
              <NextTurn line={p.line} steps={p.steps} />
              <View style={v.row}><HudButton label={list ? 'Hide every step' : 'Every step'} onPress={() => setList(!list)} /></View>
              {list ? <StepList line={p.line} steps={p.steps} max={0} /> : null}
            </View>
          ) : null}
          {!custom && p.legs.some((l) => l.kind) ? <Text style={[v.label, { color: t.mute, marginTop: 6 }]}>ON THE WAY</Text> : null}
          {p.legs.filter((l) => l.kind).slice(0, 14).map((l, i) => (
            <Text key={i} style={[v.lineText, { color: t.fg }]} numberOfLines={1}>
              <Text style={{ color: l.kind === 1 ? BUCKETS[5].color : BUCKETS[3].color }}>{l.kind === 1 ? 'NEW ' : `${l.days}d `}</Text>{l.name} · {km(l.km)} {distUnit()}
            </Text>
          ))}
          <Check checked={s.onLive} onChange={setOnLive} label="Show on the Drive > Live map, with directions" />
          <View style={v.row}>
            <HudButton label="Export GPX" trailing="↓" onPress={async () => { const f = await exportGpx(); if (f) setMsg(`Saved ${f.split('/').pop()}`); }} />
            <HudButton label="Clear" onPress={() => clearPlan()} />
          </View>
          <Body mute small>GPX opens in OsmAnd, Organic Maps and most phone navigation apps, with the turns as route points.</Body>
        </View>
  );
}

function SelectedStreet({ picked }: { picked: Picked; flex?: number }) {
  if (!picked) return null;
  return (
    <Panel style={{ gap: 4 }}>
      <Heading>STREET</Heading>
      <Leader label="Name" value={picked.name || 'unnamed'} />
      <Leader label="Kind" value={CLASS_TEXT[picked.cls] ?? '—'} />
      <Leader label="Last driven" value={picked.last ? date(picked.last) : 'never'} />
      <Body small>{daysText(picked.last)}.</Body>
    </Panel>
  );
}

function JobLine({ id, job }: { id: string; job: Job }) {
  const pct = job.state === 'downloading' ? (job.total ? (100 * (job.got ?? 0)) / job.total : 0) : job.state === 'importing' ? 100 * (job.p ?? 0) : job.state === 'done' ? 100 : 0;
  const left = job.state === 'downloading' && job.rate && job.total ? ((job.total - (job.got ?? 0)) / job.rate) : 0;
  return (
    <View style={{ gap: 4 }}>
      {job.state === 'downloading' || job.state === 'importing' ? <Bar pct={pct} /> : null}
      {job.state === 'downloading' ? <Body small>{bytesText(job.got)} of {bytesText(job.total)}{job.rate ? ` · ${bytesText(job.rate)}/s · ${dur(left)} left` : ''}</Body> : null}
      {job.state === 'importing' ? <Body small>Importing streets: about {Math.round(pct)}% · {(job.ways ?? 0).toLocaleString()} streets so far</Body> : null}
      {job.state === 'done' ? <Body good small>Imported {(job.ways ?? 0).toLocaleString()} streets.</Body> : null}
      {job.state === 'paused' ? <Body small>Paused at {bytesText(job.got)} of {bytesText(job.total)}.</Body> : null}
      {job.state === 'error' ? <Body bad small>{job.error}</Body> : null}
      <View style={v.row}>
        {job.state === 'downloading' ? <HudButton label="Pause" onPress={() => pause(id)} /> : null}
        {job.state === 'paused' || job.state === 'error' ? <HudButton primary label="Resume" onPress={() => download(id)} /> : null}
      </View>
    </View>
  );
}

function Regions({ s }: { s: StreetsState }) {
  const t = useTheme();
  const [parent, setParent] = useState<string | null>(null);
  useEffect(() => { loadCatalog(); }, []);
  const cat = s.catalog;
  const byId = useMemo(() => new Map((cat ?? []).map((r) => [r.id, r])), [cat]);
  const kids = useMemo(() => (cat ?? []).filter((r) => r.parent === parent).sort((a, b) => a.name.localeCompare(b.name)), [cat, parent]);
  const hasKids = useMemo(() => new Set((cat ?? []).map((r) => r.parent).filter(Boolean) as string[]), [cat]);
  const here = parent ? byId.get(parent) : null;
  useEffect(() => { wantSizes([...(parent ? [parent] : []), ...kids.map((k) => k.id)]); }, [parent, kids]);
  const trail: Region[] = [];
  for (let x = here; x; x = x.parent ? byId.get(x.parent) : undefined) trail.unshift(x);
  const row = (r: Region, whole: boolean) => {
    const sz = s.sizes[r.id];
    const job = s.status?.jobs[r.id];
    const saved = s.status?.regions[r.id];
    return (
      <View key={`${r.id}${whole ? '*' : ''}`} style={[v.region, { borderColor: job ? t.acc : t.line }]}>
        <View style={v.regionHead}>
          <Pressable disabled={whole || !hasKids.has(r.id)} onPress={() => setParent(r.id)} style={{ flex: 1 }}>
            <Text style={[v.lineText, { color: t.fg }]} numberOfLines={1}>{whole ? `All of ${r.name}` : r.name}{!whole && hasKids.has(r.id) ? '  ›' : ''}</Text>
          </Pressable>
          <Text style={[v.lineText, { color: t.mute }]}>{sz === 'error' ? 'size ?' : sz ? bytesText(sz.bytes) : '…'}</Text>
          {!job || job.state === 'done' ? (
            <HudButton label={saved?.importedAt ? 'Again' : 'Download'} onPress={() => download(r.id)} />
          ) : null}
        </View>
        {job && job.state !== 'done' ? <JobLine id={r.id} job={job} /> : null}
      </View>
    );
  };
  return (
    <View style={{ gap: 6 }}>
      <Text style={[v.label, { color: t.mute }]}>DOWNLOAD A REGION</Text>
      <Body mute small>Whole continents, countries and states from download.geofabrik.de. Sizes are the download; the streets taken from it use about as much again. Imported on this computer, so nothing else is sent.</Body>
      {s.catalogError ? <Body bad small>{s.catalogError}</Body> : !cat ? <Body mute small>Reading the list of regions…</Body> : null}
      <View style={v.row}>
        <HudButton label="World" primary={!parent} onPress={() => setParent(null)} />
        {trail.map((x) => <HudButton key={x.id} label={x.name} primary={x.id === parent} onPress={() => setParent(x.id)} />)}
      </View>
      {here ? row(here, true) : null}
      {kids.map((r) => row(r, false))}
    </View>
  );
}

function StreetData({ s }: { s: StreetsState; flex?: number }) {
  const t = useTheme();
  const e = s.estimate;
  const f = s.status?.fetching;
  const st = s.status;
  const saved = Object.values(st?.regions ?? {});
  return (
    <Panel style={{ gap: 8 }}>
      <Heading>STREET DATA</Heading>
      <Text style={[v.label, { color: t.mute }]}>THIS AREA (OVERPASS)</Text>
      {e ? (
        <>
          <Leader label="Tiles in view" value={String(e.tiles)} />
          <Leader label="Not loaded yet" value={e.missing ? `${e.missing} · about ${bytesText(e.bytes)}` : 'none'} />
        </>
      ) : <Body mute small>Move the map to an area.</Body>}
      {e?.tooBig ? <Body small>That is more than {e.max} tiles: zoom in, or download a region below.</Body> : null}
      {f ? (
        <View style={{ gap: 4 }}>
          <Bar pct={f.total ? (100 * f.done) / f.total : 0} />
          <Body small>Tile {Math.min(f.done + 1, f.total)} of {f.total} · {bytesText(f.bytes)}</Body>
          <View style={v.row}><HudButton label="Stop" onPress={() => stopFetch()} /></View>
        </View>
      ) : (
        <View style={v.row}>
          <HudButton primary label="Fetch streets here" disabled={!e || !e.missing || e.tooBig} onPress={() => fetchHere(false)} />
          <HudButton label="Refresh" disabled={!e || e.tooBig || !e.tiles} onPress={() => fetchHere(true)} />
        </View>
      )}
      {s.lastFetch?.error ? <Body bad small>{s.lastFetch.error}</Body> : s.lastFetch ? <Body good small>Fetched {s.lastFetch.done} tile{s.lastFetch.done === 1 ? '' : 's'} ({bytesText(s.lastFetch.bytes)}).</Body> : null}
      <Body mute small>Overpass sees the box of each tile it is asked for. A downloaded region sends nothing.</Body>
      <Rule />
      {st && !st.osmium ? (
        <View style={[v.notice, { borderColor: t.bad }]}>
          <Body small>Importing a downloaded region needs python-osmium. Install it once, then press Import:</Body>
          <CopyCommand command="sudo pacman -S python-osmium" />
        </View>
      ) : null}
      {saved.length ? (
        <View style={{ gap: 6 }}>
          <Text style={[v.label, { color: t.mute }]}>ON THIS COMPUTER</Text>
          {saved.map((r) => {
            const job = st?.jobs[r.id];
            const busy = job && (job.state === 'downloading' || job.state === 'importing');
            return (
              <View key={r.id} style={[v.region, { borderColor: t.line }]}>
                <Text style={[v.lineText, { color: t.fg }]}>{r.name}</Text>
                <Body mute small>
                  {r.fileBytes ? `File ${bytesText(r.fileBytes)}` : r.partBytes ? `Partly downloaded ${bytesText(r.partBytes)}` : 'File deleted'}
                  {r.importedAt ? ` · ${(r.ways ?? 0).toLocaleString()} streets imported ${date(r.importedAt)}` : ' · not imported'}
                </Body>
                {job && job.state !== 'done' ? <JobLine id={r.id} job={job} /> : null}
                {!busy ? (
                  <View style={v.row}>
                    {r.fileBytes ? <HudButton primary={!r.importedAt} label={r.importedAt ? 'Import again' : 'Import'} disabled={!st?.osmium} onPress={() => importRegion(r.id)} /> : null}
                    {r.fileBytes || r.partBytes ? <HudButton label="Delete file" onPress={() => deleteFile(r.id)} /> : null}
                    {!r.fileBytes && !r.partBytes ? <HudButton label="Forget" onPress={() => forget(r.id)} /> : null}
                  </View>
                ) : null}
              </View>
            );
          })}
          <Body mute small>Deleting a file keeps the streets imported from it.</Body>
        </View>
      ) : null}
      <Regions s={s} />
      <Rule />
      <Leader label="Street tiles" value={st ? `${st.tiles.files} · ${bytesText(st.tiles.bytes)}` : '—'} />
      <View style={v.row}><HudButton label="Open folder" trailing="↗" onPress={() => openFolder()} /></View>
    </Panel>
  );
}

/** Drive > Streets. */
export function StreetsView() {
  const s = useStreets();
  const [hidden, setHidden] = useState<boolean[]>(BUCKETS.map(() => false));
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Picked>(null);
  useEffect(() => { refreshStatus(); }, []);
  useEffect(() => { setPicked(null); }, [s.coverage]);
  if (!streetsSupported()) return <Panel><Heading>STREETS</Heading><Body>Street coverage and route planning work in the desktop app.</Body></Panel>;
  return (
    <Screen>
      <Cell flex={3}>
        <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
          <Legend s={s} hidden={hidden} toggle={(i) => setHidden(hidden.map((h, j) => (j === i ? !h : h)))} />
          <MapStatus s={s} />
          <StreetsMap coverage={s.coverage} plan={s.plan} start={s.planner === 'coverage' ? s.start : null} stops={s.planner === 'custom' ? s.stops : []}
            hidden={hidden} picking={picking} selected={picked?.i ?? null} initial={s.view} onView={setView} onSelect={setPicked}
            onPick={(p: [number, number]) => { if (s.planner === 'custom') addStop(p); else { setStart(p); setPicking(false); } }} />
        </View>
      </Cell>
      <Col>
        <PlanPanel flex={4} s={s} picking={picking} setPicking={setPicking} />
        {picked ? <SelectedStreet flex={1} picked={picked} /> : null}
        <StreetData flex={1} s={s} />
      </Col>
    </Screen>
  );
}

const v = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 4, backgroundColor: 'rgba(10,10,13,0.94)' },
  swatch: { width: 10, height: 10, borderWidth: 1.5 },
  chipText: { fontFamily: MONO_MED, fontSize: 12, letterSpacing: 0.4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  label: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8 },
  lineText: { fontFamily: MONO, fontSize: 13 },
  input: { fontFamily: MONO, fontSize: 14, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5, backgroundColor: 'rgba(0,0,0,0.4)' },
  region: { borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6, gap: 4, backgroundColor: 'rgba(0,0,0,0.3)' },
  regionHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  notice: { borderWidth: 1, padding: 8, gap: 4 },
  code: { fontFamily: MONO, fontSize: 13 },
  stopRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stopNum: { fontFamily: MONO_MED, fontSize: 11, minWidth: 20, textAlign: 'center', paddingVertical: 1 },
  stopBtn: { fontFamily: MONO_MED, fontSize: 16, paddingHorizontal: 6 },
});
