// Missed rows (boards/sdpull.ts), under SIGINT > Uploads (user, 2026-12-24): runs whose boards' SD
// files were not checked yet, a check's progress and result, files still waiting on a board, and
// the rare file whose receipts the board could not give (that one still asks before an upload copy).
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Body, Heading, HudButton, Panel } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { CardCheck, SdCard, SdOffer, SdPull, SdRun, acceptSdOffer, boardsForCard, cardsSupported, checkConnectedBoards, checkSdCard, findSdCards, pickSdCard, subscribeCardCheck, checkRunSd, checkableBoards, clearSdResult, dismissSdOffer, forgetSdRun, retrySdPull, subscribeSdOffers, subscribeSdPulls, subscribeSdRuns, svcLabel } from './sdpull';
import { getLink } from './link';

function useSdPulls() {
  const [s, set] = useState<Record<string, SdPull>>({});
  useEffect(() => subscribeSdPulls(set), []);
  return s;
}
function useSdRuns() {
  const [r, set] = useState<Record<string, SdRun>>({});
  useEffect(() => subscribeSdRuns(set), []);
  return r;
}
function useSdOffers() {
  const [o, set] = useState<SdOffer[]>([]);
  useEffect(() => subscribeSdOffers(set), []);
  return o;
}

const pad = (n: number) => String(n).padStart(4, '0');
const list = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

/** One line under a board: copying, waiting, done, or why not. */
export function SdPullLine({ address }: { address: string }) {
  const s = useSdPulls()[address];
  if (!s) return null;
  if (s.job) {
    const pct = s.job.size ? Math.min(99, Math.floor((s.job.got / s.job.size) * 100)) : null;
    return <Body small mute>{`Copying SD file ${pad(s.job.file)} to this PC${pct != null ? `: ${pct}%` : '…'}${s.queue.length ? ` · ${s.queue.length} more after it` : ''}`}</Body>;
  }
  if (s.unsupported) {
    return (
      <View style={{ gap: 4 }}>
        <Body small bad>{s.error}</Body>
        <View style={{ flexDirection: 'row' }}><HudButton label="Try again" onPress={() => retrySdPull(address)} /></View>
      </View>
    );
  }
  if (s.error) return <Body small bad>{s.error}</Body>;
  const more = s.queue.length ? ` · ${s.queue.length} more after it` : '';
  if (s.checking) return <Body small mute>{`Checking SD file ${pad(s.checking)} for missed rows${more}`}</Body>;
  if (s.queue.length) return <Body small mute>{`${s.queue.length} SD file${s.queue.length === 1 ? '' : 's'} from the last run waiting to be copied`}</Body>;
  if (s.done.length) return <Body small good>{`SD log copied to this PC: file${s.done.length === 1 ? '' : 's'} ${s.done.map(pad).join(', ')}`}</Body>;
  return null;
}

const runWhen = (r: SdRun) => new Date(r.started).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const nFiles = (r: SdRun) => Object.values(r.boards).reduce((a, b) => a + b.files.length, 0);
export function resultText(x: NonNullable<SdRun['result']>) {
  const parts = [];
  if (x.uploads) parts.push(`${(x.rows ?? 0).toLocaleString()} missed row${x.rows === 1 ? '' : 's'} from ${x.uploads} file${x.uploads === 1 ? '' : 's'} added to the uploads`);
  if (x.copied) parts.push(`${x.copied} file${x.copied === 1 ? '' : 's'} with no missed rows`);
  if (x.waiting) parts.push(`${x.waiting} waiting for a board to connect`);
  if (x.unknown) parts.push(`${x.unknown} need a yes below`);
  if (x.failed) parts.push(`${x.failed} could not be copied`);
  return parts.length ? `${parts.join(' · ')}.` : 'Nothing missed: every SD file already reached all three services.';
}

/** SIGINT > Uploads: everything about missed rows. Shows nothing when there is nothing to say. */
export function MissedLogs(_: { flex?: number } = {}) {
  const t = useTheme();
  const runs = Object.values(useSdRuns()).sort((a, b) => b.started - a.started);
  const pulls = useSdPulls();
  const offers = useSdOffers();
  const card = useCardCheck();
  const waiting = Object.entries(pulls).filter(([, p]) => p.queue.length && !p.job);
  const busy = Object.entries(pulls).filter(([, p]) => p.job);
  const [listing, setListing] = useState(false);
  // The card flow: which runs it is for (empty: any card), the cards found, the one chosen.
  const [cardFor, setCardFor] = useState<string[] | null>(null);
  const boards = checkableBoards();
  const anyChecking = runs.some((r) => r.checking) || !!card;
  const bt = async () => { setListing(true); try { await checkConnectedBoards(); } finally { setListing(false); } };
  return (
    <Panel style={{ gap: 10 }}>
      <Heading>MISSED ROWS</Heading>
      <Body small mute>Rows on a board's SD card that WiGLE, WDG or WarDrift never got from you (that network, that day, by any path) go into the uploads. Rows a service has are not sent again.</Body>
      <View style={v.ways}>
        <View style={[v.way, { borderColor: t.accLine }]}>
          <Text style={[v.wayHead, { color: t.acc }]}>OVER BLUETOOTH</Text>
          <ProsCons pros={['The card stays in the board']}
            cons={['Slow: about a minute a file', 'The board stays on and linked until done']} />
          <View style={v.btnRow}>
            <HudButton primary label={listing ? 'Asking the boards…' : 'Check connected boards'} disabled={listing || anyChecking || !boards.length} onPress={bt} />
            <Body small mute>{boards.length ? `${boards.length} with a card linked` : 'None linked'}</Body>
          </View>
        </View>
        <View style={[v.way, { borderColor: t.accLine }]}>
          <Text style={[v.wayHead, { color: t.acc }]}>FROM THE SD CARD</Text>
          <ProsCons pros={['Fast: a whole card in seconds', 'Board can be off, away or on old firmware']}
            cons={['Turn the board off, take the card out, use a card reader']} />
          {cardsSupported()
            ? <View style={v.btnRow}><HudButton primary={!boards.length} label="Read a card" disabled={anyChecking || cardFor !== null} onPress={() => setCardFor([])} /></View>
            : <Body small mute>Reading cards needs the desktop app.</Body>}
        </View>
      </View>
      {card ? <Body small mute>{card.step === 'copying'
        ? `Copying ${card.card.files} SD file${card.card.files === 1 ? '' : 's'} from the card to ${card.board}…`
        : `Checking SD file ${card.done + 1} of ${card.total} for missed rows`}</Body> : null}
      {cardFor !== null && !card ? <CardFlow runIds={cardFor} onClose={() => setCardFor(null)} /> : null}
      {runs.map((r) => (
        <View key={r.id} style={{ gap: 4 }}>
          <Body small>{`${r.id.startsWith('boards-') ? 'Boards check' : r.id.startsWith('card-') ? 'Card check' : 'Run'} ${runWhen(r)}: ${nFiles(r)} SD file${nFiles(r) === 1 ? '' : 's'}${Object.keys(r.boards).length ? ` on ${Object.values(r.boards).map((b) => b.board).join(', ')}` : ''}`}</Body>
          {r.result
            ? <>
                <Body small good={!r.result.failed && !r.result.unknown}>{resultText(r.result)}</Body>
                <View style={{ flexDirection: 'row' }}><HudButton label="OK" onPress={() => clearSdResult(r.id)} /></View>
              </>
            : r.checking
              ? Object.keys(r.boards).map((a) => <SdPullLine key={a} address={a} />)
              : <>
                  {Object.keys(r.boards).every((a) => getLink().boards[a]?.status !== 'connected') ? <Body small mute>None of these boards is connected now: over Bluetooth, their files are copied when they connect.</Body> : null}
                  <View style={v.btnRow}>
                    <HudButton primary label="Over Bluetooth" disabled={anyChecking} onPress={() => { checkRunSd(r.id); }} />
                    {cardsSupported() ? <HudButton label="From the card" disabled={anyChecking || cardFor !== null} onPress={() => setCardFor([r.id])} /> : null}
                    <HudButton label="Skip" onPress={() => forgetSdRun(r.id)} />
                  </View>
                </>}
        </View>
      ))}
      {busy.filter(([a]) => !runs.some((r) => r.checking && r.boards[a])).map(([a]) => <SdPullLine key={a} address={a} />)}
      {waiting.map(([a, p]) => (p.unsupported || p.error
        ? <SdPullLine key={a} address={a} />
        : <Body key={a} small mute>{`${p.board}: ${p.queue.length} SD file${p.queue.length === 1 ? '' : 's'} waiting for it to connect`}</Body>))}
      {offers.length ? <SdUploadOffers /> : null}
    </Panel>
  );
}

function ProsCons({ pros, cons }: { pros: string[]; cons: string[] }) {
  const t = useTheme();
  return (
    <View style={{ gap: 2 }}>
      {pros.map((x) => <Text key={x} style={[v.pc, { color: t.fg }]}><Text style={{ color: t.acc }}>+ </Text>{x}</Text>)}
      {cons.map((x) => <Text key={x} style={[v.pc, { color: t.mute }]}><Text style={{ color: t.bad }}>− </Text>{x}</Text>)}
    </View>
  );
}

/** Find the card (or let the user pick its folder), choose the board it came from, then check it. */
function CardFlow({ runIds, onClose }: { runIds: string[]; onClose: () => void }) {
  const [cards, setCards] = useState<SdCard[] | null>(null);
  const [chosen, setChosen] = useState<SdCard | null>(null);
  const [boards, setBoards] = useState<string[]>([]);
  const [error, setError] = useState<string | undefined>();
  const look = async () => {
    setCards(null); setError(undefined);
    try { const c = await findSdCards(); setCards(c); if (c.length === 1) choose(c[0]); } catch (e: any) { setCards([]); setError(String(e?.message ?? e)); }
  };
  const choose = async (c: SdCard) => { setChosen(c); setBoards(await boardsForCard(c.model)); };
  const pick = async () => { try { const c = await pickSdCard(); if (c) { setCards([c]); choose(c); } else setError('No Sigil logs in that folder.'); } catch (e: any) { setError(String(e?.message ?? e)); } };
  const go = async (board: string) => {
    if (!chosen) return;
    onClose();
    try { await checkSdCard(chosen, board, runIds); } catch { /* the result row says what went wrong */ }
  };
  useEffect(() => { look(); }, []);
  const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  return (
    <View style={{ gap: 6 }}>
      {cards === null ? <Body small mute>Looking for a card…</Body> : null}
      {cards && !cards.length ? <Body small>No card found. Turn the board off, put its SD card in a reader on this PC and wait for it to show up, then look again.</Body> : null}
      {cards && cards.length > 1 && !chosen ? cards.map((c) => (
        <View key={c.dir} style={v.btnRow}><HudButton label={`${c.label}: ${c.files} logs`} onPress={() => choose(c)} /></View>
      )) : null}
      {chosen ? <>
        <Body small>{`${chosen.label}: ${chosen.files} log${chosen.files === 1 ? '' : 's'}, ${kb(chosen.bytes)}${chosen.model ? `, from a ${chosen.model}` : ''}. Which board is it from?`}</Body>
        <View style={v.btnRow}>{boards.map((b) => <HudButton key={b} primary={boards.length === 1} label={b} onPress={() => go(b)} />)}</View>
        {!boards.length ? <Body small mute>No Sigil board known yet: connect it once so Rune learns its name.</Body> : null}
      </> : null}
      {error ? <Body small bad>{error}</Body> : null}
      <View style={v.btnRow}>
        {!chosen ? <HudButton label="Look again" onPress={look} /> : null}
        <HudButton label="Choose folder…" onPress={pick} />
        <HudButton label="Cancel" onPress={onClose} />
      </View>
    </View>
  );
}

function useCardCheck() {
  const [c, set] = useState<CardCheck | null>(null);
  useEffect(() => subscribeCardCheck(set), []);
  return c;
}

const v = StyleSheet.create({
  ways: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  way: { flexGrow: 1, flexBasis: 210, borderWidth: 1, borderLeftWidth: 3, padding: 8, gap: 6, backgroundColor: 'rgba(0,0,0,0.3)' },
  wayHead: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8 },
  pc: { fontFamily: MONO, fontSize: 11, lineHeight: 15 },
  btnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
});

/** Files whose receipts the board could not give: an upload copy only on a yes (a service that already has it would count it twice). */
function SdUploadOffers() {
  const offers = useSdOffers();
  if (!offers.length) return null;
  return (
    <View style={{ gap: 10 }}>
      {offers.map((o) => {
        const who = list(o.missing.map(svcLabel));
        const rows = o.rows != null ? `${o.rows.toLocaleString()} missed rows` : 'its rows';
        return (
          <View key={o.id} style={{ gap: 4 }}>
            <Body small>{o.unknown
              ? `${o.board} file ${pad(o.file)} (${rows}): the board did not say which services already have it.`
              : `${o.board} file ${pad(o.file)} (${rows}) never reached ${who}.`}</Body>
            {o.made
              ? <Body small good>{`Added: ${o.made}, sent with the next upload.`}</Body>
              : <>
                  <Body small mute>{`Add it to the uploads so these rows earn credit${o.unknown ? '? If a service already has it, it may count twice there.' : ` on ${who}? The services that already have it are skipped.`}`}</Body>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <HudButton primary label="Add to uploads" onPress={() => acceptSdOffer(o.id)} />
                    <HudButton label="Skip" onPress={() => dismissSdOffer(o.id)} />
                  </View>
                </>}
            {o.error ? <Body small bad>{o.error}</Body> : null}
          </View>
        );
      })}
    </View>
  );
}
