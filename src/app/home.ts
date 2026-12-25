// Home's logic (brief §5): what happens to a line typed or dictated. The local parser reads it first
// (src/domain/parse.ts); one card made, moved or annotated in the person's own words, or one low-risk change, applies at once
// with a receipt and Undo, anything else opens the review; a question asks in the card; what the parser can't read goes to the AI with memory when
// one is set up (`routeUnknown`), else to the task sheet. Every applied change-set lands in an exchange, which
// keeps its Undo records, so Undo works from Home and from History, on any device.
import { signal, computed } from '@preact/signals';
import { db, newId, tasks, places, projects, memory, exchanges, addresses, today, settings, hereZone, toast, readOnly, clockNow, createDoc, update, removeDoc, recordWrites, applyUndo, getClock, type WithId } from './store';
import { T, addressesOn, spentOf, running } from './model';
import { addSession, addToday, startTask } from './actions';
import { openNewTask, flows, pauseTimer } from './sheets';
import { fieldsOf, type Stored } from '../data/doc';
import { normExchange } from '../data/normalize';
import type { Exchange, ExchangeTurn, Task, UndoDoc } from '../data/schema';
import { clarifyTimes } from './Timing';
import { parseHome, type HomeParse, type Intent, type ParseContext } from '../domain/parse';
import { parseMinutes } from '../domain/duration';
import { norm, type Named } from '../domain/names';
import { visitPromptFor } from '../domain/offers';
import { suitHistory } from '../domain/guess';
import { suggestFirstMove } from '../domain/firstMove';
import { planChanges, applyPlanned, isLowRisk } from '../ai/apply';
import { appWriter, snapshot, gen } from '../ai/writer';
import { openChangeReview } from '../ai/Review';
import { captureChanges, CAPTURE_LIMIT } from '../ai/capture';
import { wallOf } from '../domain/zone';
import { aiOn, askCapture, askChanges } from '../ai/ask';
import { homePrompt } from '../ai/context';
import type { ChangeSet } from '../ai/changeset';
import { t, fmtMin } from '../i18n';

/** An exchange stays open for a follow-up this long after its last turn; after that Home starts clean (brief §5). */
export const OPEN_MS = 10 * 60_000;
/** Exchanges are kept this many days, then emptied and tombstoned. */
export const KEEP_DAYS = 90;
const DAY_MS = 86_400_000;

// ---------- the card ----------
/**
 * What the card shows while an exchange is open and has something to say or ask. Only in memory (a
 * question is worth ten minutes, not a document that syncs); what was applied is in the exchange.
 * With none, the card shows the one nudge (src/views/Home.tsx).
 */
export type HomeCard =
  /** "done the dentist" matched several steps: which one? */
  | { kind: 'pick'; text: string; intent: Extract<HomeParse, { kind: 'pick' }>['intent']; candidates: Named[]; at: number }
  /** A step was just ticked done without a timer: how long did it take? The session joins the same Undo. */
  | { kind: 'duration'; task: string; exchange: string; cs: string; at: number }
  /** A change-set waiting for the person's yes in the review ("3 changes · Review"). */
  | { kind: 'review'; cs: ChangeSet; text: string; turn: TurnKind; title: string; at: number }
  /** What an AI said (a clarification, an answer), with an optional button (step 7). */
  | { kind: 'answer'; text: string; action?: { label: string; run: () => void }; at: number; /** "Asking…": the AI has not replied; Home stays where it is. */ asking?: true };

export const homeCard = signal<HomeCard | null>(null);
/** The card, unless it is older than ten minutes. */
export const cardNow = computed(() => {
  const c = homeCard.value;
  return c && clockNow.value - c.at < OPEN_MS ? c : null;
});
const live = (): HomeCard | null => { const c = homeCard.value; return c && Date.now() - c.at < OPEN_MS ? c : null; };
export const dismissCard = () => { homeCard.value = null; };

// ---------- the line ----------
/**
 * The one line Home shows under the greeting after a change was applied ("Created: Call the bank", "Changed: Call the bank"). Only in memory;
 * a tap opens the card (`id`), or History when it is not one card. It goes at the next input. Undo is in History (the exchange).
 */
export type HomeLine = { kind: 'created' | 'changed'; title: string; id?: string; n: number };
export const homeLine = signal<HomeLine | null>(null);
/**
 * What the line says of a change-set: a step it made (an add, or a standing item with its copy for tonight) is "Created", whatever else it did is "Changed";
 * one card touched, or the one made, is what a tap opens. Several things with no name are "Changed: n changes", and a tap opens History.
 */
export function lineOf(undo: UndoDoc[], title: string, n: number, turn: TurnKind = 'changes'): HomeLine {
  const cards = new Map<string, boolean>();
  for (const u of undo) if (u.c === 'tasks') cards.set(u.id, (cards.get(u.id) ?? false) || !!u.created);
  const made = [...cards].filter(([, c]) => c).map(([id]) => id);
  if ((turn === 'add' || turn === 'standing') && made.length) {
    const id = made.find(i => T(i)?.title === title) ?? made[0]!;
    return { kind: 'created', title: title || T(id)?.title || '', id, n };
  }
  const only = cards.size === 1 && undo.every(u => u.c === 'tasks' || u.c === 'sessions' || u.c === 'days') ? [...cards.keys()][0]! : null;
  if (only) return { kind: made.length ? 'created' : 'changed', title: title || T(only)?.title || '', id: only, n };
  return { kind: 'changed', title: title || '', n };
}

// ---------- exchanges ----------
/** What a turn is kept as. A note added and several things at once are kept as `changes`: the stored kinds are unchanged. */
export type TurnKind = Exclude<Intent, 'note' | 'several'> | 'changes';
const turnOf = (i: Intent): TurnKind => (i === 'note' || i === 'several' ? 'changes' : i);

export const lastAt = (ex: Pick<Exchange, 'at' | 'turns'>): number => Date.parse(ex.turns[ex.turns.length - 1]?.at ?? ex.at) || 0;
const hasLive = (ex: Exchange): boolean => ex.changes.some(c => !ex.undone.includes(c));
/** Changes written by an exchange: what its turns say. */
export const changeCount = (ex: Exchange): number => ex.turns.reduce((n, x) => n + (x.n ?? 0), 0);

/** The newest exchange with a turn in the last ten minutes (any source), or one that Home can continue (`src` home). */
export function openExchange(now = clockNow.value, homeOnly = false): WithId<Exchange> | null {
  let best: WithId<Exchange> | null = null;
  for (const ex of exchanges.value.values()) {
    if ((homeOnly && ex.src !== 'home') || now - lastAt(ex) >= OPEN_MS) continue;
    if (!best || lastAt(ex) > lastAt(best)) best = ex;
  }
  return best;
}
/** Read from the database, not the signal, which lags a write by a moment. `mine`: every field was last written by this device. */
async function readExchange(id: string): Promise<(WithId<Exchange> & { mine: boolean }) | null> {
  const d = await db.table_('exchanges').get(id);
  if (!d || d._del) return null;
  const node = ':' + getClock().node;
  return { ...normExchange(fieldsOf(d as Stored<Record<string, unknown>>)), id, mine: Object.values(d._hlc).every(h => h.endsWith(node)) };
}
let lastWritten: string | null = null;
/**
 * The exchange a new turn joins: the newest of this device's with a turn in the last ten minutes and something not undone.
 * Never one another device wrote to: two devices adding turns before they sync would each write the whole `changes` and `undo`, and one would lose the other's.
 */
async function continuing(): Promise<WithId<Exchange> | null> {
  for (const id of new Set([lastWritten, openExchange(Date.now(), true)?.id])) {
    const ex = id ? await readExchange(id) : null;
    // Not one whose every change was undone; one with no change yet (an answer) is still open.
    if (ex?.mine && ex.src === 'home' && (hasLive(ex) || !ex.changes.length) && Date.now() - lastAt(ex) < OPEN_MS) { const { mine: _, ...rest } = ex; return rest; }
  }
  return null;
}

/**
 * Add a turn (and its change-set's Undo records, if any) to the open exchange, or start one. Only Home's own
 * exchanges are continued: one from a link or the inbox (`src`) is always an exchange of its own.
 */
export async function addTurn(turn: ExchangeTurn, applied?: { cs: string; undo: UndoDoc[] }, src: Exchange['src'] = 'home', exchangeId?: string): Promise<{ exchange: string }> {
  const ex = exchangeId ? await readExchange(exchangeId) : src === 'home' ? await continuing() : null;
  const changes = applied ? { changes: [...(ex?.changes ?? []), applied.cs], undo: { ...(ex?.undo ?? {}), [applied.cs]: applied.undo } } : {};
  if (ex) {
    await update<Exchange>('exchanges', ex.id, { turns: [...ex.turns, turn], ...changes }, `home:${ex.id}`);
    return { exchange: ex.id };
  }
  const id = exchangeId ?? newId('e');
  await createDoc<Exchange>('exchanges', { at: turn.at, text: turn.text, turns: [turn], changes: [], undo: {}, undone: [], src, ...changes }, id, `home:${id}`);
  if (src === 'home') lastWritten = id;
  return { exchange: id };
}

/**
 * A change-set that came from outside Home (a one-tap link already sent, or the relay's inbox) and was applied: its own exchange, so History lists it
 * and Undo takes it back. `paste` stays for the exchanges recorded when "Paste the reply" was still on the screens.
 */
export async function recordArrival(cs: ChangeSet, src: 'link' | 'inbox' | 'paste', n: number, undo: UndoDoc[]): Promise<void> {
  await addTurn({ at: new Date().toISOString(), text: cs.note.slice(0, 200) || t(src === 'link' ? 'arrivedLink' : src === 'paste' ? 'arrivedPaste' : 'arrivedInbox'), kind: 'changes', n }, { cs: gen.id('c'), undo }, src);
}

/** The morning's change-set, ticked on the planning screen (src/flows/morning.tsx): an exchange of Home's own, so its receipt and Undo show on Home and in History. */
export async function recordPlanning(cs: ChangeSet, n: number, undo: UndoDoc[]): Promise<void> {
  await addTurn({ at: new Date().toISOString(), text: t('mornRequest'), kind: 'changes', reply: cs.note || undefined, n }, { cs: gen.id('c'), undo });
}

/** A trip planned by the AI with the person's key (Plan this trip, src/ai/ui.tsx), ticked on the review screen: an exchange of Home's own, with its receipt and Undo, as the morning's. */
export async function recordTrip(cs: ChangeSet, n: number, undo: UndoDoc[], text: string): Promise<void> {
  await addTurn({ at: new Date().toISOString(), text: text.slice(0, 200), kind: 'changes', reply: cs.note || undefined, n }, { cs: gen.id('c'), undo });
}

/** The Sunday review's goal changes, ticked on the review screen (src/flows/reviewai.tsx): an exchange of Home's own, with its receipt and Undo, as the morning's. */
export async function recordReview(cs: ChangeSet, n: number, undo: UndoDoc[]): Promise<void> {
  await addTurn({ at: new Date().toISOString(), text: t('grRequest'), kind: 'changes', reply: cs.note || undefined, n }, { cs: gen.id('c'), undo });
}

/** The receipt line of an exchange: what one change did, else how many changes. */
export function receiptLine(ex: Exchange): string {
  const applied = ex.turns.filter(x => x.n);
  const only = applied.length === 1 && applied[0]!.n === 1 ? applied[0]! : null;
  const title = only?.reply ?? '';
  if (only && title) {
    if (only.kind === 'add') return t('receiptAdded', { title });
    if (only.kind === 'standing') return t('receiptStanding', { title });
    if (only.kind === 'done') return t('receiptDone', { title });
    if (only.kind === 'move') return t('receiptMoved', { title });
    if (only.kind === 'drop') return t('receiptDropped', { title });
  }
  const n = changeCount(ex);
  return n ? t('receiptChanges', { n }) : ex.turns.find(x => x.kind === 'answer')?.reply ?? '';
}

/** Put back everything the exchange's change-sets wrote, newest first; later edits to the same fields stay. */
export async function undoExchange(id: string): Promise<void> {
  const ex = await readExchange(id);
  if (!ex || readOnly.value) return;
  // All its change-sets at once, so a step one of them made and a later one edited counts as untouched.
  const { kept } = await applyUndo(ex.changes.filter(cs => !ex.undone.includes(cs)).flatMap(cs => ex.undo[cs] ?? []));
  await update<Exchange>('exchanges', id, { undone: [...ex.changes] }, 'undo');
  const c = homeCard.value;
  if (c && ((c.kind === 'duration' && c.exchange === id) || c.kind === 'review')) homeCard.value = null;
  homeLine.value = null;
  toast(kept ? t('undoneKept', { n: kept }) : t('undoneOk'));
}
export const canUndo = hasLive;

/** Exchanges older than 90 days are emptied (they hold what was typed and the text Undo would put back) and then tombstoned. Safe to repeat. */
export async function pruneExchanges(now = Date.now()): Promise<void> {
  for (const ex of [...exchanges.value.values()]) {
    if (now - lastAt(ex) < KEEP_DAYS * DAY_MS) continue;
    await update<Exchange>('exchanges', ex.id, { text: '', turns: [], changes: [], undo: {}, undone: [] }, 'pruneExchanges');
    await removeDoc('exchanges', ex.id, 'pruneExchanges');
  }
}

// ---------- a line ----------
function parseContext(): ParseContext {
  return {
    today: today.value,
    now: Date.now(),
    dayStart: settings.value.dayStart,
    zone: hereZone.value,
    places: [...places.value.values()].map(p => ({ id: p.id, name: p.name })),
    // Something waited for is not a step to name ("done X"): it is answered with "It happened".
    tasks: [...tasks.value.values()].filter(x => x.kind !== 'event').map(x => ({ id: x.id, title: x.title, status: x.status, template: x.template, note: x.note ?? '', running: !!x.started, at: x.at, slot: x.slot, due: x.due, dueAt: x.dueAt })),
    notes: [...memory.value.values()].filter(n => !n.private).flatMap(n => [n.name, ...n.aliases]),
    // What a new card's suit, project and first move are guessed from (src/domain/guess.ts, firstMove.ts): the open projects, the suits as the
    // person named them, the suits their own cards went to, and the first move's sentence in the app's language.
    projects: [...projects.value.values()].filter(p => p.status === 'active' && p.id !== 'inbox').map(p => ({ id: p.id, name: p.name, suit: p.suit })),
    suits: settings.value.suits,
    history: suitHistory([...tasks.value.values()].filter(x => x.status !== 'dropped' && !x.template && x.kind !== 'event' && x.src !== 'home').map(x => ({ title: x.title, suit: x.suit }))),
    firstMove: title => { const k = suggestFirstMove(title); return k ? t(k) : null; },
  };
}

const FILLER = new Set(['the', 'a', 'an', 'one', 'that', 'this', 'it', 'my', 'le', 'la', 'les', 'l', 'un', 'une', 'celui', 'celle', 'ci', 'mon', 'ma', 'mes', 'of', 'du', 'de', 'des']);
/** Of the candidates a question offered, the one that a follow-up names (every word that matters is in one title: "the bank one"). */
function narrow(candidates: Named[], text: string): Named | null {
  const want = norm(text).split(' ').filter(w => w && !FILLER.has(w));
  if (!want.length) return null;
  const hit = candidates.filter(c => { const have = new Set(norm(c.name).split(' ')); return want.every(w => have.has(w)); });
  return hit.length === 1 ? hit[0]! : null;
}

/**
 * Send a line from Home's input. True when it was taken (the input empties); false when nothing came of
 * it (it stays, to be fixed). A follow-up within ten minutes answers the card's question or joins the
 * open exchange.
 */
export async function submitHome(raw: string): Promise<boolean> {
  const text = raw.trim();
  if (!text || readOnly.value) return false;
  homeLine.value = null;
  const card = live();
  if (card?.kind === 'pick') {
    const one = narrow(card.candidates, text);
    if (one) return choose(card, one);
  }
  if (card?.kind === 'duration') {
    const m = parseMinutes(text);
    if (m) { await saveDuration(card, m, text); return true; }
  }
  homeCard.value = null;
  const p = parseHome(text, parseContext());
  switch (p.kind) {
    case 'changes': {
      // A long sentence is a card as it stands; with an AI on, the AI reads it instead, as it always did.
      const first = p.cs.changes[0];
      if (p.long && aiOn.value && first?.op === 'task.create') return askHome(text, { prefill: first.set as Partial<Task>, hand: handOf(p.cs) });
      if (p.clarify && !(await clarifyTimes(p.cs, p.clarify))) return false;
      return run(text, p.cs, turnOf(p.intent), p.title, atOnce(p.intent));
    }
    case 'act': return act(text, p);
    case 'pick': homeCard.value = { kind: 'pick', text, intent: p.intent, candidates: p.candidates, at: Date.now() }; return true;
    case 'sheet': openRead(p); return true;
    case 'unknown': return routeUnknown(text, p);
  }
}

/** What was read of a line the sheet opens with: a card's fields, and the day whose hand it goes in once saved. */
type Read = { prefill: Partial<Task>; hand?: string };
const openRead = (r: Read) => openNewTask(r.prefill, undefined, undefined, r.hand);
const handOf = (cs: ChangeSet) => cs.changes.flatMap(c => (c.op === 'day.update' ? [c.date] : []))[0];
/** One card of the person's, in their own words: made, moved, or given a note. It goes in at once, with the hand of the day it was said for. */
const atOnce = (i: Intent) => i === 'add' || i === 'move' || i === 'note';

/** The timer, said in words: start a card (it joins today's hand, and Today shows it running), pause the one that runs, or log time spent on a card. */
async function act(text: string, p: Extract<HomeParse, { kind: 'act' }>): Promise<boolean> {
  if (p.act === 'pause') {
    const cur = running();
    if (!cur) { showAnswer(t('homeNoTimer')); return true; }
    pauseTimer(cur.id);
    return true;
  }
  const tk = p.id ? T(p.id) : undefined;
  if (!tk) return false;
  if (p.act === 'start') {
    await addToday(tk.id, true);
    await startTask(tk.id);
    // Today is where a timer shows. (Asked for here: `nav` reads the address bar when it loads, which this module's tests have none of.)
    void import('./nav').then(nav => nav.go('today'));
    return true;
  }
  const exchangeId = (await continuing())?.id ?? newId('e');
  const { undo } = await recordWrites(() => addSession(tk.id, p.min!, null, 'typed', undefined, `home:${exchangeId}`));
  await addTurn({ at: new Date().toISOString(), text, kind: 'duration', reply: tk.title }, { cs: gen.id('c'), undo }, 'home', exchangeId);
  homeLine.value = { kind: 'changed', title: tk.title, id: tk.id, n: 1 };
  toast(t('homeTimeSaved', { t: fmtMin(p.min!) }));
  return true;
}

/** The person tapped (or named) one of the candidates: read the same line again with only that step to find. */
export async function choose(card: Extract<HomeCard, { kind: 'pick' }>, pick: Named): Promise<boolean> {
  const ctx = parseContext();
  // The line is read again and means the picked card, however it named it (a name that was only nearly right, too).
  const p = parseHome(card.text, { ...ctx, only: pick.id });
  homeCard.value = null;
  if (p.kind === 'act') return act(card.text, p);
  return p.kind === 'changes' ? run(card.text, p.cs, turnOf(p.intent), p.title, atOnce(p.intent)) : false;
}

/**
 * Where a line the parser can't read goes (brief §5): to the AI with memory when one is set up, otherwise
 * to the task sheet, filled with what was read.
 */
export async function routeUnknown(text: string, p: Extract<HomeParse, { kind: 'unknown' }>): Promise<boolean> {
  if (p.reason === 'empty') return false;
  if (!aiOn.value) { openRead(p); return true; }
  return askHome(text, p);
}

/**
 * Ask the AI about a line, with the earlier turns of the open exchange (the last ten minutes). Its reply is a
 * change-set: changes go through `run` (one low-risk change at once, else the review), no change means an
 * answer for the card (an "outside" reply is just that answer: the AI said it only helps with the list). A failure is
 * one plain sentence and a button to the sheet; nothing is written.
 */
async function askHome(text: string, read: Read): Promise<boolean> {
  const turns = (await continuing())?.turns ?? [];
  const { system, user, notes } = homePrompt(text, turns);
  const asking = { kind: 'answer' as const, text: t('homeAsking'), at: Date.now(), asking: true as const };
  homeCard.value = asking;
  const r = await askChanges('home', 'quick', system, user, { notes });
  if (homeCard.value === asking) homeCard.value = null;
  if (r.ok) return run(text, r.cs, 'changes', '');
  if (r.error === 'cancelled') return false;
  if (r.error !== 'empty') {
    showAnswer(r.message, { label: t('homeAddAsStep'), run: () => { dismissCard(); openRead(read); } });
    return true;
  }
  showAnswer(r.message);
  await addTurn({ at: new Date().toISOString(), text, kind: 'answer', reply: r.message });
  return true;
}

/** Show an answer on the card (an AI's reply, a clarification); the card clears after ten minutes or on OK. */
export function showAnswer(text: string, action?: { label: string; run: () => void }) {
  homeCard.value = { kind: 'answer', text, action, at: Date.now() };
}

/**
 * Apply a change-set the person's words (or an AI's reply) made: one low-risk change, or what `now` says (`atOnce`), goes in at once, with a
 * receipt and Undo; anything else opens the review, with its Undo recorded and its receipt written once applied.
 */
export async function run(text: string, cs: ChangeSet, turn: TurnKind, title: string, now = false, reviewed?: () => void): Promise<boolean> {
  const plan = planChanges(cs, snapshot(), gen);
  if (!plan.items.length) { toast(cs.note || t('chgNoneLeft')); return false; }
  const first = cs.changes[0];
  const done = cs.changes.length === 1 && first?.op === 'task.done' ? first.id : null;
  const timed = !!(done && (T(done)?.started || spentOf(done) > 0));
  let exchangeId: string | undefined;
  const cause = async () => {
    exchangeId = (await continuing())?.id ?? newId('e');
    return `home:${exchangeId}`;
  };
  const record = async (n: number, undo: UndoDoc[]) => {
    homeCard.value = null;
    const id = gen.id('c');
    const { exchange } = await addTurn({ at: new Date().toISOString(), text, kind: turn, reply: title || cs.note || undefined, n }, { cs: id, undo }, 'home', exchangeId);
    homeLine.value = lineOf(undo, title, n, turn);
    // A step ticked done with no timer running: how long did it take? (With one, its time was saved.)
    if (done && !timed) homeCard.value = { kind: 'duration', task: done, exchange, cs: id, at: Date.now() };
    // A step that feeds an address asks how it was, as when it is ticked on Today.
    const fed = done ? T(done) : undefined, a = fed && visitPromptFor(fed, addresses.value);
    if (fed && a && addressesOn()) flows.visit(a, { stepId: fed.id, day: fed.doneDay ?? today.value });
  };
  if (!reviewed && (now || isLowRisk(cs, plan))) {
    const writer = appWriter(await cause());
    const { result: n, undo } = await recordWrites(() => applyPlanned(plan, () => true, writer));
    // A card and its place in a hand are one thing done.
    if (n) await record(now ? 1 : n, undo); else toast(t('chgNothing'));
    return true;
  }
  if (!reviewed) homeCard.value = { kind: 'review', cs, text, turn, title, at: Date.now() };
  return openChangeReview(cs, { request: text, record: true, cause, onApplied: (n, undo) => {
    if (n) { reviewed?.(); void record(n, undo); }
  } });
}

/** Explicit capture always reviews, even one card. Keep the draft until Apply. Never fall through to the general AI. */
export async function captureHome(text: string, applied: () => void, signal: AbortSignal) {
  if (readOnly.value || !text.trim()) return;
  if (text.length > CAPTURE_LIMIT) { toast(t('captureLimit')); return; }
  const result = await askCapture({ text: text.trim(), day: today.value, now: wallOf(Date.now(), hereZone.value) }, { signal });
  if (signal.aborted || readOnly.value) return;
  if (!result.ok) { if (result.error !== 'cancelled') toast(result.message); return; }
  if (!result.data.cards.length) { toast(t('captureNone')); return; }
  await run(text, captureChanges(result.data), 'changes', '', false, applied);
}

/** Reopen the review a card holds. */
export function reviewAgain(card: Extract<HomeCard, { kind: 'review' }>) {
  void run(card.text, card.cs, card.turn, card.title);
}

/** The time a step took, saved as typed; it joins the Undo of the exchange that ticked it done. */
export async function saveDuration(card: Extract<HomeCard, { kind: 'duration' }>, minutes: number, said = fmtMin(minutes)): Promise<void> {
  const tk = T(card.task);
  homeCard.value = null;
  if (!tk) return;
  const { undo } = await recordWrites(() => addSession(tk.id, minutes, 'done', 'typed', tk.doneDay ?? today.value, `home:${card.exchange}`));
  const ex = await readExchange(card.exchange);
  if (ex) {
    await update<Exchange>('exchanges', ex.id, {
      undo: { ...ex.undo, [card.cs]: [...(ex.undo[card.cs] ?? []), ...undo] },
      turns: [...ex.turns, { at: new Date().toISOString(), text: said, kind: 'duration', reply: tk.title }],
    }, `home:${ex.id}`);
  }
  toast(t('homeTimeSaved', { t: fmtMin(minutes) }));
}
