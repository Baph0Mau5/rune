// War Rig > Biscuit: every Biscuit Rune sees, one of them as the Node Manager, and the nodes under it.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Body, Cell, Heading, HudButton, Leader, Panel, Rule, Screen, Tag } from '../hudkit';
import { MONO, MONO_MED, SANS_BOLD, useTheme } from '../ui';
import { BoardLive, connectBoard, getLink, LinkState, startLink, subscribeLink } from '../boards/link';
import type { ClusterNode } from '../boards/types';
import { mac } from '../privacy';
import {
  addAll, assignBoard, assignNode, canManage, discover, FleetState, getFleet, identify, makeNode, makeOff, managerNodes, nodeForBoard, refresh, removeAll,
  removeNode, restartBoard, sameChip, setFleetMode, setManager, startFleet, startWardrive, stopDiscovery, stopWardrive, subscribeFleet, turnManagerOn, unassign,
} from './fleet';

function useLinkState(): LinkState {
  const [s, setS] = useState<LinkState>(getLink());
  useEffect(() => { startLink(); return subscribeLink(setS); }, []);
  return s;
}
function useFleet(): FleetState {
  const [f, setF] = useState<FleetState>(getFleet());
  useEffect(() => { startFleet(); return subscribeFleet(setF); }, []);
  return f;
}
function useNow(ms = 1000) {
  const [n, setN] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setN(Date.now()), ms); return () => clearInterval(i); }, [ms]);
  return n;
}

const STATUS_TEXT: Record<string, string> = {
  off: 'not connected', connecting: 'connecting…', pairing: 'pairing…', connected: 'connected', lost: 'link lost', reconnecting: 'reconnecting…', waiting: 'not in range', error: 'error',
};
const ROLE_TEXT: Record<string, string> = { off: 'role Off', manager: 'role Manager', node: 'role Node' };
const ago = (sec: number) => (sec < 60 ? `${sec}s ago` : sec < 3600 ? `${Math.floor(sec / 60)}m ago` : `${Math.floor(sec / 3600)}h ago`);

export const otherMaker = (b: Pick<BoardLive, 'bmfr' | 'blink'>) => b.blink === 'ghostlink' || b.bmfr === 'Umbravox' || b.bmfr === 'MochiNet';

/** One row per Biscuit: the boards Rune keeps, then Biscuits a scan found that Rune has no card for. */
type Row = { address: string; name: string; model?: string; fw?: string; status: string; board?: BoardLive };
function biscuits(s: LinkState): Row[] {
  // Umbravox and other GhostLink boards ride the Biscuit path but have their own tabs (umbravox/views.tsx).
  const rows: Row[] = Object.values(s.boards).filter((b) => b.kind === 'biscuit' && !otherMaker(b))
    .map((b) => ({ address: b.address, name: b.name, model: b.bmodel, fw: b.bfw, status: b.status, board: b }));
  for (const f of s.found) if (f.kind === 'biscuit' && f.flavor !== 'ghostlink' && !s.boards[f.address]) rows.push({ address: f.address, name: f.name, status: f.connected ? 'connected' : 'off' });
  return rows.sort((a, b) => Number(b.status === 'connected') - Number(a.status === 'connected') || a.name.localeCompare(b.name));
}

export function BiscuitView() {
  const s = useLinkState();
  const f = useFleet();
  const now = useNow();
  return (
    <Screen>
      <Cell flex={1}><BiscuitList s={s} f={f} /></Cell>
      <Cell flex={1.3}><ManagerPanel s={s} f={f} now={now} /></Cell>
    </Screen>
  );
}

// ---------- every Biscuit ----------

function BiscuitList({ s, f }: { s: LinkState; f: FleetState }) {
  const t = useTheme();
  const rows = biscuits(s);
  if (!s.supported) return <Panel><Heading>BISCUITS</Heading><Body>Bluetooth works in the Linux desktop app for now.</Body></Panel>;
  return (
    <Panel style={{ gap: 10 }}>
      <Heading>{`BISCUITS (${rows.length})`}</Heading>
      <Body mute small>Every board running Biscuit firmware that Rune keeps or a scan found. Make one Pro or Ultra the Manager, then assign the others to it as its nodes.</Body>
      {rows.length === 0 ? <Body mute>No Biscuits yet. Scan and connect them on War Rig &gt; Rune Link.</Body> : null}
      {rows.map((r) => {
        const isManager = f.manager === r.address;
        const a = f.assigned[r.address];
        const node = f.manager && !isManager ? nodeForBoard(r.address, s) : undefined;
        const up = r.status === 'connected';
        const managed = canManage({ bmodel: r.model });
        return (
          <View key={r.address} style={[st.card, { borderColor: isManager ? '#5A3E85' : t.line2, backgroundColor: isManager ? 'rgba(18,13,25,0.9)' : 'rgba(17,17,21,0.9)' }]}>
            <View style={st.head}>
              <Text style={[st.title, { color: t.fg }]}>{r.name}</Text>
              {isManager ? <Tag kind="violet">◆ MANAGER</Tag> : null}
              {a || (node && node.pending === false) ? <Tag kind="lime">NODE</Tag> : null}
              <Tag kind={up ? 'lime' : 'plain'}>{(STATUS_TEXT[r.status] ?? r.status).toUpperCase()}</Tag>
            </View>
            <Body mute small>{[r.model ?? 'Biscuit', r.fw ? `firmware ${r.fw}` : 'firmware not reported', r.board?.bnodes ? ROLE_TEXT[r.board.bnodes.role] : null, mac(r.address)].filter(Boolean).join(' · ')}</Body>
            {a ? <Body mute small>{assignedText(a.state, f.managerName)}</Body> : null}
            {!a && node ? <Body mute small>{node.pending ? 'Found by the Manager, not saved yet.' : `Saved on the Manager${node.online === false ? ', offline' : ''}.`}</Body> : null}
            {a && !up && a.state === 'saved' ? <Body mute small>Its own link is closed while it is a node: it reports through the Manager.</Body> : null}
            <View style={st.row}>
              {!r.board || (!up && r.status === 'off') ? <HudButton label="Connect" onPress={() => connectBoard(r.address)} /> : null}
              {isManager
                ? <HudButton label="Stop being Manager" danger onPress={() => setManager(null)} />
                : up && managed && !a ? <HudButton label="Make Manager" primary={!f.manager} onPress={() => setManager(r.address)} /> : null}
              {f.manager && !isManager && !a ? <HudButton label="Assign to Manager" primary trailing="→" onPress={() => assignBoard({ address: r.address, name: r.name })} /> : null}
              {a ? <HudButton label="Unassign" danger onPress={() => unassign(a.key)} /> : null}
            </View>
            {up && !isManager ? (
              <View style={st.row}>
                {r.board?.bnodes?.role !== 'node' ? <HudButton label="Set role Node" onPress={() => makeNode(r.address)} /> : null}
                {r.board?.bnodes && r.board.bnodes.role !== 'off' ? <HudButton label="Set role Off" onPress={() => makeOff(r.address)} /> : null}
                <HudButton label="Restart" onPress={() => restartBoard(r.address)} />
              </View>
            ) : null}
            {up && !isManager && r.board?.bnodes?.role === 'node' ? <Body mute small>In Node mode: restart it to join a Manager's fleet. Then open discovery on the Manager.</Body> : null}
            {up && !managed && !isManager ? <Body mute small>{`${r.model} is single-chip: it can be a node, not a Manager.`}</Body> : null}
          </View>
        );
      })}
      <Rule />
      <Body mute small>A Biscuit joins as a node only in Node mode: Set role Node, then Restart. Once the Manager claims it, the node closes its Bluetooth to Rune until its next restart, and its rows reach Rune through the Manager.</Body>
    </Panel>
  );
}

function assignedText(state: string, manager?: string) {
  const m = manager ?? 'the Manager';
  return state === 'saved' ? `Node of ${m}.` : state === 'adding' ? `Found: asking ${m} to save it…` : `Assigned to ${m}: waiting for it to show up in discovery (set role Node and restart it first).`;
}

// ---------- the Manager ----------

function ManagerPanel({ s, f, now }: { s: LinkState; f: FleetState; now: number }) {
  const t = useTheme();
  const [armed, setArmed] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => { if (!armed) return; const i = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(i); }, [armed]);
  const m = f.manager ? s.boards[f.manager] : undefined;
  if (!f.manager) {
    return (
      <Panel style={{ gap: 8 }}>
        <Heading>BISCUIT FLEET</Heading>
        <Body mute>No Manager yet. Connect a Biscuit Pro or Ultra and press Make Manager beside it.</Body>
        <Body mute small>The Manager gathers its nodes' Wi-Fi and Bluetooth sightings over ESP-NOW and relays them to Rune with the node's MAC on each row. Secure holds up to 6 active nodes (encrypted), Extended up to 20 (unencrypted); either remembers 30.</Body>
      </Panel>
    );
  }
  const up = m?.status === 'connected';
  const cfg = m?.bnodes;
  const nodes = managerNodes(s);
  const saved = nodes.filter((n) => !n.pending).sort((a, b) => b.lastAt - a.lastAt);
  const nearby = nodes.filter((n) => n.pending);
  const left = Math.max(0, Math.ceil((f.discoverUntil - now) / 1000));
  const waiting = Object.values(f.assigned).filter((a) => a.state !== 'saved');
  const slots = Math.max(cfg?.maxActive ?? 20, saved.length);
  const picked = saved.find((n) => n.id === pick) ?? null;
  const asking = nearby.filter((n) => n.event === 'rejected' && n.eventAt && now - n.eventAt < 15000);
  return (
    <Panel style={{ gap: 10 }}>
      <Heading>{`BISCUIT FLEET · ${cfg ? (cfg.encrypt ? 'SECURE' : 'EXTENDED') : 'SETUP NOT READ'} · ${slots} MAX`}</Heading>
      <View style={st.fleetRow}>
        {/* the Manager */}
        <View style={[st.mgr, { borderColor: '#3A2A55', backgroundColor: '#120D19' }]}>
          <Text style={[st.band, { backgroundColor: t.violet }]}>◆ NODE MANAGER</Text>
          <View style={{ padding: 10, gap: 5 }}>
            <Text style={[st.mgrName, { color: t.fg }]} numberOfLines={1}>{f.managerName ?? m?.name ?? mac(f.manager)}</Text>
            <Leader label="Link" value={STATUS_TEXT[m?.status ?? 'off'] ?? '—'} />
            <Leader label="Fleet" value={cfg ? `${cfg.encrypt ? 'Secure' : 'Extended'} (${cfg.maxActive})` : '—'} />
            <Leader label="Role" value={cfg ? `${cfg.role}${cfg.enabled ? '' : ', off'}` : 'not read yet'} />
            <Leader label="Nodes" value={`${saved.length} saved · ${saved.filter((n) => n.online).length} on`} />
          </View>
          {up && cfg && (cfg.role !== 'manager' || !cfg.enabled) ? <View style={{ paddingHorizontal: 10, paddingBottom: 8 }}><Body bad small>Not acting as Manager yet: press Manager on. If it was a node, restart it afterwards.</Body></View> : null}
          {!up ? <View style={{ paddingHorizontal: 10, paddingBottom: 8 }}><Body bad small>Not connected: commands wait until it is (War Rig › Rune Link).</Body></View> : null}
        </View>
        {/* the saved nodes as slots */}
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={[st.label, { color: t.mute }]}>SAVED NODES</Text>
            <Text style={[st.label, { color: t.fg }]}>{`${saved.length}/${slots}`}</Text>
          </View>
          <View style={st.slots}>
            {Array.from({ length: slots }, (_, i) => {
              const n = saved[i];
              if (!n) return <View key={i} style={[st.slot, { borderColor: '#26262C', backgroundColor: '#0E0E12' }]} />;
              const sel = n.id === pick;
              const type = n.ntype === 'ultra' ? 'ULT' : n.ntype === 'pro' ? 'PRO' : n.ntype === 'c5' ? 'C5' : 'NODE';
              return (
                <Pressable key={n.id} onPress={() => setPick(sel ? null : n.id)} accessibilityRole="button" accessibilityState={{ selected: sel }}
                  accessibilityLabel={`${n.name || type} ${n.online === false ? 'offline' : 'online'}`}>
                  {({ hovered, focused }: any) => (
                    <View style={[st.slot, { borderColor: sel ? t.violet2 : hovered || focused ? t.sub : '#3A3A44', backgroundColor: sel ? '#1A1226' : '#111115' }]}>
                      <Text style={[st.slotType, { color: n.ntype === 'ultra' || n.ntype === 'pro' ? t.violet2 : t.sub }]}>{type}</Text>
                      <View style={[st.pip, n.online === false ? { borderWidth: 1, borderColor: t.mute } : { backgroundColor: t.acc }]} />
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>
          <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
            <Text style={[st.legend, { color: t.mute }]}><Text style={{ color: t.acc }}>■</Text> online</Text>
            <Text style={[st.legend, { color: t.mute }]}>□ offline</Text>
            <Text style={[st.legend, { color: t.mute }]}>pick a slot for its details</Text>
          </View>
        </View>
      </View>

      {picked ? (
        <View style={[st.box, { borderColor: t.violet2 }]}>
          <Text style={[st.band, { backgroundColor: t.violet2 }]}>{(picked.name || 'NODE').toUpperCase()}</Text>
          <NodeRow n={picked} now={now} s={s} f={f}>
            <HudButton label="Identify" disabled={!up} onPress={() => identify(picked.id)} />
            <HudButton label="Remove" danger disabled={!up} onPress={() => { removeNode(picked.id); setPick(null); }} />
          </NodeRow>
        </View>
      ) : null}

      {/* discovery */}
      <View style={[st.box, { borderColor: left || nearby.length ? t.alert : t.line2, borderStyle: 'dashed', backgroundColor: left || nearby.length ? 'rgba(26,17,8,0.8)' : 'transparent' }]}>
        <View style={[st.head, { padding: 8, paddingBottom: 0 }]}>
          <Text style={[st.label, { color: left || nearby.length ? t.alert : t.mute }]}>{asking.length ? 'ASKING TO JOIN' : left ? `DISCOVERY OPEN · ${left} S` : nearby.length ? 'FOUND, NOT SAVED' : 'FIND NODES'}</Text>
          {left ? <Tag kind="alert">OPEN</Tag> : null}
        </View>
        <View style={{ padding: 8, gap: 6 }}>
          {nearby.map((n) => (
            <NodeRow key={n.id} n={n} now={now} s={s} f={f}>
              <HudButton label="Add" primary disabled={!up} onPress={() => assignNode(n)} />
              <HudButton label="Identify" disabled={!up} onPress={() => identify(n.id)} />
            </NodeRow>
          ))}
          {left && !nearby.length ? <Body mute small>Power on the nodes (in Node mode). Each one shows here as the Manager hears it.</Body> : null}
          {left && nearby.length ? <Body mute small>Add them before the window closes: the Manager forgets found nodes that were not added.</Body> : null}
          {!left && !nearby.length ? <Body mute small>Open discovery, then power on the nodes in Node mode.</Body> : null}
          {!left && f.missed ? <Body bad small>{`Discovery closed with ${f.missed} found node${f.missed === 1 ? '' : 's'} not added, so the Manager dropped ${f.missed === 1 ? 'it' : 'them'}. Find nodes again and press Add all while they show.`}</Body> : null}
          {waiting.length ? <Body mute small>{`Waiting for: ${waiting.map((a) => a.name).join(', ')}`}</Body> : null}
        </View>
      </View>
      <View style={st.row}>
        {left ? <HudButton label="Stop discovery" onPress={stopDiscovery} /> : <HudButton label="Open discovery · 30 s" primary disabled={!up} onPress={discover} />}
        {left ? <HudButton label="Keep open (+30 s)" disabled={!up} onPress={discover} /> : null}
        {nearby.length ? <HudButton label={f.bulkUntil > now ? 'Adding…' : 'Add all'} primary disabled={!up || f.bulkUntil > now} onPress={addAll} /> : null}
      </View>

      <Rule />
      <Text style={[st.label, { color: t.mute }]}>MANAGER</Text>
      <View style={st.row}>
        <HudButton label="Refresh" disabled={!up} onPress={refresh} />
        <HudButton label="Manager on" disabled={!up} onPress={turnManagerOn} />
        <HudButton label="Secure (6)" primary={cfg?.encrypt === true} disabled={!up} onPress={() => setFleetMode('secure')} />
        <HudButton label="Extended (20)" primary={cfg?.encrypt === false} disabled={!up} onPress={() => setFleetMode('extended')} />
        <HudButton label="Restart" disabled={!up} onPress={() => f.manager && restartBoard(f.manager)} />
      </View>
      <View style={st.row}>
        <HudButton label="Nodes: wardrive" disabled={!up || !saved.length} onPress={startWardrive} />
        <HudButton label="Nodes: stop" disabled={!up || !saved.length} onPress={stopWardrive} />
        <HudButton label={armed ? 'Press again to remove all' : 'Remove all'} danger disabled={!up || !saved.length} onPress={() => { if (armed) { setArmed(false); removeAll(); } else setArmed(true); }} />
      </View>

      <Rule />
      <Text style={[st.label, { color: t.mute }]}>MANAGER REPLIES</Text>
      <Body mute small>What Rune sent and what the boards answered. The commands are the ones Biscuit Manager sends; an ERROR here is the board refusing (for example BUSY while another node job runs).</Body>
      {f.lines.length === 0 ? <Body mute small>Nothing sent yet.</Body> : f.lines.slice(-12).map((l, i) => (
        <Text key={`${l.at}-${i}`} style={[st.mono, { color: l.bad ? t.bad : l.dir === 'out' ? t.mute : t.fg }]} numberOfLines={2}>
          {`${new Date(l.at).toLocaleTimeString()} ${l.dir === 'out' ? '→' : '←'} ${l.line}`}
        </Text>
      ))}
    </Panel>
  );
}

function NodeRow({ n, now, s, f, children }: { n: ClusterNode; now: number; s: LinkState; f: FleetState; children: React.ReactNode }) {
  const t = useTheme();
  // A node Rune also knows as a board shows that board's name.
  const board = Object.values(s.boards).find((b) => b.kind === 'biscuit' && b.address !== f.manager && sameChip(b.address, n.id));
  const sec = Math.max(0, Math.round((now - n.lastAt) / 1000));
  const bits = [n.online === false ? 'offline' : n.online ? 'online' : `heard ${ago(sec)}`];
  if (n.rssi != null && n.online) bits.push(`${n.rssi} dBm`);
  if (n.ntype && n.ntype !== 'unknown') bits.push(n.ntype === 'c5' ? 'C5' : n.ntype === 'pro' ? 'Pro' : 'Ultra');
  if (n.pending && n.event === 'rejected' && n.eventAt && now - n.eventAt < 15000) bits.push('asking to join: add it');
  if (n.rx) bits.push(`${n.rx.toLocaleString()} rows relayed`);
  if (n.batt) bits.push(`${n.batt}%`);
  if (n.fw) bits.push(`fw ${n.fw}`);
  if (n.encrypted != null) bits.push(n.encrypted ? 'encrypted' : 'unencrypted');
  return (
    <View style={[st.node, { borderColor: n.online === false ? t.line2 : t.acc }]}>
      <Text style={[st.nodeName, { color: t.fg }]}>{`${n.name || board?.name || 'Node'}  `}<Text style={{ color: t.mute }}>{mac(n.id)}</Text></Text>
      <Body mute small>{bits.join(' · ')}</Body>
      <View style={st.row}>{children}</View>
    </View>
  );
}

const st = StyleSheet.create({
  card: { borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8, gap: 3 },
  head: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  title: { fontFamily: MONO_MED, fontSize: 15, letterSpacing: 0.4 },
  node: { borderLeftWidth: 2, paddingLeft: 10, paddingVertical: 2, gap: 2 },
  nodeName: { fontFamily: MONO_MED, fontSize: 14 },
  mono: { fontFamily: MONO, fontSize: 12 },
  fleetRow: { flexDirection: 'row', gap: 12, flexWrap: 'wrap' },
  mgr: { width: 220, borderWidth: 1 },
  band: { fontFamily: MONO_MED, fontSize: 10, letterSpacing: 2, color: '#000', paddingHorizontal: 10, paddingVertical: 5 },
  mgrName: { fontFamily: SANS_BOLD, fontSize: 18 },
  label: { fontFamily: MONO_MED, fontSize: 10, letterSpacing: 2 },
  slots: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  slot: { width: 40, height: 40, borderWidth: 1, padding: 4, justifyContent: 'space-between' },
  slotType: { fontFamily: MONO_MED, fontSize: 9 },
  pip: { width: 6, height: 6 },
  legend: { fontFamily: MONO, fontSize: 10 },
  box: { borderWidth: 1 },
});
