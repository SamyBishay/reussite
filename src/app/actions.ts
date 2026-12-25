// Write-side actions. Every write goes through store.ts (createDoc, update, upsert, removeDoc).
import { createDoc, update, upsert, removeDoc, today, toast, days, tasks, storedTasks, zones, stays, places, people, addresses, settings, saveSettings, db, newId } from './store';
import { T, stored, zoneOfCard, chains, slotsOfDay, rawPlan, dayDoc, whereOf, elapsedSec, running, isEvent, cardsOn, minutesOn, ratio, planOf, dayCards, type T as Tk } from './model';
import { projects, decisions } from './store';
import type { Address, By, Day, Person, Place, Project, Session, SessionSource, Slot, SlotLogEntry, Stay, Task, Verdict, Visit } from '../data/schema';
import { writeSlot } from '../domain/slots';
import { settleHands, slotDay } from '../domain/hands';
import { fieldsOf } from '../data/doc';
import { normAddress } from '../data/normalize';
import { seenAfter, visitPromptFor } from '../domain/offers';
import { addDays } from '../domain/dates';
import { occurrencesToPlace } from '../domain/agenda';
import { occurrenceOn, ownOf, ownPatch, toOwn, withZone } from '../domain/cardZone';
import { copyId, openCopiesOn, skippedCopy } from '../domain/standing';
import { parentProblem } from '../domain/places';
import { liveNextHeads, nudgeAfter } from '../domain/events';
import { withChain } from '../domain/chains';
import { releaseFrom } from '../domain/lists';
import { insertAfterCurrent, reorderSubset, reslot } from '../domain/planOrder';
import { dueRulePatches, finishEffects, newTaskFields, nextOccurrence, projectCompletes } from '../domain/effects';
import { offerFor, tickMilestone, measureOf } from '../domain/goal';
import { t } from '../i18n';

const nowISO = () => new Date().toISOString();

export const newTaskDoc = (title: string, suit: Task['suit'] | null, project: string | null, extra: Partial<Task> = {}): Task =>
  newTaskFields(title, suit, project, extra, projects.value, nowISO(), Date.now());
export const createTask = (doc: Task, cause = 'createTask') => createDoc('tasks', withZone(undefined, doc, places.value, projects.value, zones.value) as Task, undefined, cause);
/** Write fields of a card as they are stored: its day and times are on its own clock (`patchHere` takes the person's). */
export const patchTask = (id: string, p: Partial<Task>, cause = 'patchTask') => {
  const cur = stored(id);
  return update<Task>('tasks', id, cur ? withZone(cur, p, places.value, projects.value, zones.value) : p, cause);
};
/** The same for a day or a time picked on the person's own clock (a drag on the calendar, a day chip): written on the card's clock. */
const patchHere = (id: string, p: Partial<Task>, cause: string) => {
  const tk = T(id), cur = stored(id);
  return patchTask(id, tk && cur ? ownPatch(tk, p, zoneOfCard(cur), zones.value) : p, cause);
};

/**
 * A day's fields. A step that joins its list leaves any other day's (a card is on one list: src/domain/lists.ts).
 * `claim`, when given, is the steps to take off other days' lists instead of the ones that join.
 */
export async function writeDay(k: string, p: Partial<Day>, claim?: string[], cause = 'dayPatch') {
  if (Array.isArray(p.plan) || claim) {
    const had = new Set(rawPlan(k));
    for (const [k2, plan] of releaseFrom(days.value, k, claim ?? p.plan!.filter(id => !had.has(id)))) await update<Day>('days', k2, { plan }, cause);
  }
  return upsert<Day>('days', k, p, cause, { date: k });
}

const storedPlan = async (k: string): Promise<string[]> => { const d = await db.days.get(k) as (Partial<Day> & { _del?: unknown }) | undefined; return d && !d._del && Array.isArray(d.plan) ? d.plan : []; };
/** The person's own write of a day (`writeDay`), with the slots kept in step when the hand is written (src/domain/hands.ts). */
export async function dayPatch(k: string, p: Partial<Day>, claim?: string[], cause = 'dayPatch') {
  if (!Array.isArray(p.plan)) return writeDay(k, p, claim, cause);
  const before = await storedPlan(k);
  await writeDay(k, p, claim, cause);
  await settle([], new Map([[k, before]]), cause);
}
/**
 * Hands and slots made to agree after a write: a card just slotted goes into that day's hand, and one that left the hand of its slot's
 * day loses the slot. Read from the database, as the screen's signals may trail the write.
 */
export async function settle(slotted: string[], before: ReadonlyMap<string, readonly string[]>, cause: string, by: By = 'me') {
  const stored = (await db.days.toArray() as unknown as (Day & { id: string; _del?: unknown })[]).filter(d => !d._del);
  const ids = [...new Set([...slotted, ...[...before.values()].flat(), ...stored.flatMap(d => (Array.isArray(d.plan) ? d.plan : []))])];
  const found = new Map((await db.tasks.bulkGet(ids)).flatMap(d => (d && !d._del ? [[d.id, fieldsOf(d) as unknown as Task] as const] : [])));
  const { plans, unslot } = settleHands({ today: today.value, task: id => found.get(id), days: stored.map(d => [d.id, d]) }, { slotted, before });
  for (const [k, plan] of plans) await writeDay(k, { plan }, [], cause);
  for (const id of unslot) await patchTask(id, writeSlot(found.get(id)!, null, by, 'cleared', nowISO()), cause);
}

// ---------- sessions ----------
export async function addSession(taskId: string, m: number, why: string | null, source: SessionSource, d = today.value, cause = 'addSession') {
  await createDoc<Session>('sessions', { taskId, d, m: Math.max(1, Math.round(m)), why, at: nowISO(), source }, undefined, cause);
}
/** Editing a session makes it `corrected` (brief §5). */
export const editSession = (id: string, p: Partial<Session>) => update<Session>('sessions', id, { ...p, source: 'corrected' }, 'editSession');
export const deleteSession = (id: string) => removeDoc('sessions', id, 'deleteSession');

// ---------- the timer ----------
/** Start the timer, now or backdated ("I started earlier"). */
export async function startTask(id: string, startedAt?: Date, cause = 'startTask') {
  const cur = running();
  const tk = T(id);
  if (isEvent(tk)) return; // something waited for has no timer
  if (cur && cur.id !== id) await stopTimer(cur, 'switched', undefined, cause);
  // The first session freezes the estimate the learning uses (brief §5).
  const freeze = tk && tk.est0 == null && tk.est ? { est0: tk.est } : {};
  await patchTask(id, { started: (startedAt ?? new Date()).toISOString(), stillAt: null, ...freeze }, cause);
  await pickCard(id, cause); // played: it is Start here until done, passed or another is chosen
}

/** Start here by hand, for today: this card, and not passed any more. */
async function pickCard(id: string, cause: string) {
  const k = today.value, d = dayDoc(k), later = d?.later ?? [];
  if (d?.pick === id && !later.includes(id)) return;
  await dayPatch(k, { pick: id, later: later.filter(x => x !== id) }, undefined, cause);
}
/** "Start here" on a card of the hand: a timer running on another stops, as it does when another is started. */
export async function makeStartHere(id: string) {
  const cur = running(), tk = T(id);
  if (!tk) return;
  if (cur && cur.id !== id) await stopTimer(cur, 'switched', undefined, 'makeStartHere');
  await pickCard(id, 'makeStartHere');
  toast(t('startHereToast', { title: tk.title }));
}
/** "Not now": the card goes to the back of today's Start here queue. It keeps its place in the hand, its slot and its deadline. */
export async function notNow(id: string, others: number) {
  if (!others) { toast(t('notNowOnly')); return; }
  const cur = running();
  if (cur?.id === id) await stopTimer(cur, 'switched', undefined, 'notNow');
  const k = today.value, d = dayDoc(k);
  await dayPatch(k, { pick: d?.pick === id ? null : d?.pick ?? null, later: [...(d?.later ?? []).filter(x => x !== id), id] }, undefined, 'notNow');
}

/** Stop the timer. `minutes` overrides the clock ("I stopped at…") and saves the session as corrected. */
export async function stopTimer(tk: Tk, why: string | null, minutes?: number, cause = 'stopTimer') {
  const m = minutes ?? Math.max(1, Math.round(elapsedSec(tk) / 60));
  await addSession(tk.id, m, why, minutes != null ? 'corrected' : 'timer', sessionDay(tk), cause);
  await patchTask(tk.id, { started: null, stillAt: null }, cause); // the card keeps any resume note it already has
}
/** A timer started yesterday and stopped today belongs to the day it started. */
const sessionDay = (tk: Tk) => (tk.started && tk.started.slice(0, 10) < today.value && Date.now() - Date.parse(tk.started) < 36e5 * 30 ? addDays(today.value, -1) : today.value);

/** `addressId`: the address whose after-visit screen to show (a step that feeds it was just done and no visit came from it yet). */
export interface Finished {
  last: boolean; projectDone: string | null; nextId: string | null; addressId: string | null;
  /** The steps this one freed (the next heads of its chain; never an event, which stays dormant). */
  unlocked: string[];
  /** The step moves its project's goal and the project has a bar: what to offer (`advanceBy` for a count, a milestone to tick), else null. */
  goal: { projectId: string; kind: 'count' | 'milestones' } | null;
}

/**
 * Mark a step done, today or on another day. With a running timer, its time is saved
 * (or `minutes`, corrected). Without one, `typed` minutes are saved as `typed`; null means
 * "didn't time it". Repeating steps come back once, on their next date.
 */
export async function finishTask(tk: Tk, typed: number | null, day = today.value, minutes?: number, cause = 'finishTask'): Promise<Finished> {
  const k = today.value;
  const passing = liveNextHeads(tasks.value, tk.id);
  const wasLast = rawPlan(k).includes(tk.id) && planOf(k).filter(id => id !== tk.id && T(id)?.status === 'open' && !T(id)?.fixed).length === 0;
  const { patch, session } = finishEffects(tk, { today: k, day, nowIso: nowISO(), nowMs: Date.now(), typed, minutes });
  if (session) await addSession(tk.id, session.m, session.why, session.source, session.d, cause);
  await patchTask(tk.id, patch, cause);
  const passed = await placeFreed(tk.id, passing, false, isEvent(tk), cause);
  const nextId = tk.repeat ? await createNext(tk, day, cause) : null;
  const projectDone = await maybeCompleteProject(tk.project, cause);
  if (tk.personId) await seeStepPerson(tk.personId, day);
  const offer = offerFor(tk, projects.value.get(tk.project));
  return { last: wasLast && !passed && day === k, projectDone, nextId, addressId: visitPromptFor(tk, addresses.value), unlocked: passing, goal: offer ? { projectId: tk.project, kind: offer } : null };
}

/** A project whose real steps are all done moves to the Completed shelf. */
async function maybeCompleteProject(pid: string, cause: string): Promise<string | null> {
  if (!projectCompletes(pid, projects.value, tasks.value.values())) return null;
  await update<Project>('projects', pid, { status: 'done', doneAt: nowISO() }, cause);
  return pid;
}

export async function reopen(id: string) {
  const tk = T(id);
  await patchTask(id, { status: 'open', doneAt: null, doneDay: null, ...(tk?.missed ? { missed: false } : {}) }, 'reopen');
  const p = tk && projects.value.get(tk.project);
  if (p?.status === 'done') await update<Project>('projects', p.id, { status: 'active', doneAt: null }, 'reopen');
}
/** Drop a step for good (a repeating one stops repeating). Returns the steps it freed, as `finishTask` does. */
export async function dropTask(id: string, cause = 'dropTask'): Promise<string[]> {
  const passing = liveNextHeads(tasks.value, id);
  const ev = isEvent(T(id));
  await patchTask(id, { status: 'dropped', started: null }, cause);
  await placeFreed(id, passing, true, ev, cause);
  return passing;
}
/** What a drop says: "Dropped.", and the steps it freed when there are some. */
export const droppedLine = (freed: string[]) => {
  const names = freed.map(x => T(x)?.title).filter((x): x is string => !!x);
  return names.length ? t('droppedUnlocked', { what: names.join(', ') }) : t('dropped');
};

/**
 * When the head of a chain leaves (done, or dropped), the step that takes its place goes on the lists the old head
 * was on, from today on, right after it (in its place when it is dropped), unless it is already there. Today's list
 * loses a dropped step either way. True when a step was placed or was already on one of those lists.
 */
async function placeHeads(id: string, heads: string[], drop: boolean, cause: string): Promise<boolean> {
  const k0 = today.value;
  let placed = false;
  for (const [k, d] of [...days.value.entries()]) {
    if (!Array.isArray(d.plan)) continue;
    const at = d.plan.indexOf(id);
    if (at < 0) continue;
    // A card slotted for another day has its hand there.
    const add = k >= k0 ? heads.filter(h => !d.plan.includes(h) && (slotDay(T(h), k0) ?? k) === k) : [];
    if (k >= k0 && heads.some(h => d.plan.includes(h))) placed = true;
    const rm = drop && k === k0;
    if (!add.length && !rm) continue;
    if (add.length) placed = true;
    const next = [...d.plan];
    next.splice(at + 1, 0, ...add);
    await dayPatch(k, { plan: rm ? next.filter(x => x !== id) : next }, undefined, cause);
  }
  return placed;
}

/**
 * `placeHeads`, and for an event too: it is on no day's list, so the steps it frees have no place to take. They go on
 * today's list instead, unless a list from today on holds them already. True when a step was placed or was already on a list.
 */
async function placeFreed(id: string, heads: string[], drop: boolean, event: boolean, cause: string): Promise<boolean> {
  let placed = await placeHeads(id, heads, drop, cause);
  if (!event) return placed;
  const k0 = today.value;
  for (const h of heads) {
    if ([...days.value.entries()].some(([k, d]) => k >= k0 && Array.isArray(d.plan) && d.plan.includes(h))) { placed = true; continue; }
    await addToday(h, true, undefined, cause);
    placed = true;
  }
  return placed;
}

// ---------- events: something the person waits for ----------
/** "Still waiting": ask again on `day` (never today or earlier). */
export const snoozeEvent = (id: string, day: string) => patchTask(id, { nudge: nudgeAfter(today.value, day) }, 'snoozeEvent');
/** A step that became an event leaves every day's list: it is not something to do. */
export async function leaveLists(id: string) {
  for (const [k, d] of [...days.value.entries()]) if (Array.isArray(d.plan) && d.plan.includes(id)) await dayPatch(k, { plan: d.plan.filter(x => x !== id) }, undefined, 'leaveLists');
}

// ---------- repeating steps ----------
/** Create the next occurrence once; returns its id, or null when the series has ended. */
export async function createNext(tk: Tk, day: string, cause = 'createNext'): Promise<string | null> {
  // The series goes on from the card's own day and hour, not from what they are where the person is.
  const next = nextOccurrence(stored(tk.id) ?? tk, day, tasks.value.values());
  if (!next) return null;
  if ('existing' in next) return next.existing;
  return createTask(newTaskDoc(tk.title, tk.suit, tk.project, next.fields), cause);
}
/** "Skip this time": drop this occurrence and create the next. */
export async function skipThisTime(id: string) {
  const tk = T(id);
  if (!tk) return;
  await dropTask(id, 'skipThisTime');
  await createNext(tk, today.value, 'skipThisTime');
}
export const stopRepeating = (id: string) => patchTask(id, { repeat: null }, 'stopRepeating');

// ---------- a day's plan (any day: the day navigator and the calendar) ----------
export async function addToday(id: string, quiet = false, k = today.value, cause = 'addToday') {
  const p = rawPlan(k);
  if (p.includes(id)) return;
  p.push(id);
  await dayPatch(k, { plan: p }, undefined, cause);
  if (!quiet) toast(k === today.value ? t('addedToday') : t('plannedOn', { date: k }));
}
/**
 * A step the person adds by hand. On today it goes right after the step in progress, else at the top of what
 * is left, not at the bottom; on another day it goes last, as there is nothing in progress there.
 */
export async function addByHand(id: string, quiet = false, k = today.value) {
  if (k !== today.value) return addToday(id, quiet, k, 'addByHand');
  const p = rawPlan(k);
  if (p.includes(id)) return;
  const next = insertAfterCurrent(p, id, running()?.id ?? null, x => { const tk = T(x); return !!tk && tk.status === 'open'; });
  await dayPatch(k, { plan: next }, undefined, 'addByHand');
  if (!quiet) toast(t('addedToday'));
}
/** The day's list after a drag: the steps shown take each other's places, the rest stay put. */
export async function setPlanOrder(shown: string[], k = today.value) {
  // A fixed-time item shown on the list but not written on it yet joins it where it was dragged.
  const p = rawPlan(k), next = reorderSubset([...p, ...shown.filter(id => !p.includes(id))], shown);
  if (next.some((x, i) => x !== p[i])) await dayPatch(k, { plan: next }, undefined, 'setPlanOrder');
}
/** Take a card off a day's list: a chain is one card, so every step of it leaves (else the head would stand in for a step left on it). */
export const removeToday = (id: string, k = today.value) => { const off = new Set(withChain(chains.value, id)); return dayPatch(k, { plan: rawPlan(k).filter(x => !off.has(x)) }, undefined, 'removeToday'); };
/** One place earlier or later. With `shown` (the open cards in the order they are shown, which is the day's order and may differ from the list's), it is one place among those. */
export async function movePlan(id: string, dir: -1 | 1, k = today.value, shown?: readonly string[]) {
  if (shown) {
    const i = shown.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= shown.length) return;
    const next = [...shown];
    [next[i], next[j]] = [next[j]!, next[i]!];
    await setPlanOrder(next, k);
    return;
  }
  const p = rawPlan(k).includes(id) ? rawPlan(k) : dayCards(k);
  const i = p.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= p.length) return;
  [p[i], p[j]] = [p[j]!, p[i]!];
  await dayPatch(k, { plan: p }, undefined, 'movePlan');
}
/** "Plan it on…": put a step on a day's list (and so off any other day's). */
export const planOn = (id: string, k: string, cause = 'planOn') => addToday(id, true, k, cause);
export const dueOn = (id: string, k: string | null, at?: string | null, cause = 'dueOn') =>
  patchHere(id, { due: k, dueRule: null, ...(k ? (at !== undefined ? { dueAt: at || null } : {}) : { dueAt: null }) }, cause);
/**
 * Write a step's one slot (time set aside to work on it) and keep where it was in its log (src/domain/slots.ts). `reslotted` is a new
 * slot after the old one passed; it is only ever written by the person's confirm, never by the clock.
 */
export async function setSlot(id: string, to: Slot | null, why: SlotLogEntry['why'] = 'set', by: By = 'me', cause = 'setSlot') {
  const tk = T(id);
  if (!tk) return;
  const w = writeSlot(tk, to, by, why, new Date().toISOString());
  if (!('slot' in w)) return;
  await patchTask(id, w, cause);
  if (w.slot) await settle([id], new Map(), cause, by);
}
/**
 * A step left open on day `k`, shelved: off that day's list and with no due date, and still open (it stays in the Matrix and its
 * project, and comes back when a day is planned). "Another day" with no day: putting it aside is not dropping it.
 */
export async function shelve(id: string, k: string) {
  await removeToday(id, k);
  await patchTask(id, { due: null, dueRule: null }, 'shelve');
}
/**
 * A fixed-time step moved on the calendar's hour grid: to a day and a time. One with a due date is due that day;
 * one that is only on a day's list is planned on the new day.
 */
export async function moveFixed(id: string, k: string, at: string) {
  const tk = T(id);
  if (!tk) return;
  if (tk.due) await patchHere(id, { at, due: k, dueRule: null }, 'moveFixed');
  else { await planOn(id, k, 'moveFixed'); await patchTask(id, { at }, 'moveFixed'); }
}
/**
 * A passed appointment answered Missed (DECISIONS 2026-12-11): it is closed as missed (`dropped` with `missed: true`, kept for the
 * history) and, with New time, a new appointment is made on the day and at the time picked, with the same title, suit, project,
 * length, lead, place, address and person. A repeating one goes on with its next occurrence; the new card is a one-off.
 */
export async function missAppointment(id: string, to?: { day: string; at: string }): Promise<{ freed: string[]; newId: string | null }> {
  const tk = T(id);
  if (!tk) return { freed: [], newId: null };
  const freed = await dropTask(id, 'missAppointment');
  await patchTask(id, { missed: true }, 'missAppointment');
  if (tk.repeat) await createNext(tk, today.value, 'missAppointment');
  if (!to) return { freed, newId: null };
  // The new time is picked on the person's clock; the new card keeps the old one's zone.
  const cur = stored(id) ?? tk, zone = zoneOfCard(cur);
  const own = zone ? toOwn(to.day, to.at, zone, zones.value) : to;
  const newId = await createTask(newTaskDoc(tk.title, tk.suit, tk.project, {
    ...(cur.timeZone ? { timeZone: cur.timeZone } : {}), at: own.at, dur: tk.dur ?? null, lead: tk.lead ?? null, due: own.day, where: tk.where, addressId: tk.addressId ?? null, personId: tk.personId ?? null,
    note: tk.note, label: tk.label, urgent: tk.urgent, important: tk.important, est: tk.est, estBy: tk.estBy, prev: id,
  }), 'missAppointment');
  return { freed, newId };
}
/**
 * Plan my day writes slots, never a time (`at`): once a day's plan is accepted, each open planned step gets the slot the day's order
 * gives it (replacing an earlier one, which stays in its log). Called after the check-in's and the morning's plan are written.
 */
export async function planDaySlots(k: string, cause = 'planDaySlots') {
  const stored = await db.days.get(k);
  if (!stored || stored._del) return;
  // The day's write is committed, while the screen's live query may still show the previous hand.
  const day = { ...fieldsOf(stored), id: stored.id } as unknown as Day & { id: string };
  for (const [id, slot] of slotsOfDay(k, day)) await setSlot(id, slot, 'planned', undefined, cause);
}
/** A done step moved to another day changes its done date. */
export const moveDone = (id: string, k: string) => patchTask(id, { doneDay: k, doneAt: k + 'T12:00:00.000Z' }, 'moveDone');

/** `extra` is what a picked offer sets on the copy (title, starter, link, the address or person); it wins over the standing item's own. */
export async function cloneTemplate(id: string, k = today.value, at?: string, extra: Partial<Task> = {}, copy?: string, cause = 'cloneTemplate') {
  const tk = T(id);
  if (!tk) return null;
  // A copy with a time is due that day, or it falls out of the day's fixed times and the calendar.
  // `k` and `at` are the person's; a series on another zone's clock has its copy on its own day and hour.
  const zone = zoneOfCard(tk);
  let time = at ?? tk.at ?? null, due = k;
  if (time && zone) ({ day: due, at: time } = at ? toOwn(k, at, zone, zones.value) : { day: occurrenceOn(time, zone, k, zones.value).source, at: time });
  const nid = await createDoc('tasks', newTaskDoc(tk.title, tk.suit, tk.project, {
    est: tk.est ?? null, estBy: tk.estBy ?? null, where: whereOf(tk), from: id, note: tk.note || '', starter: tk.starter ?? null,
    app: tk.app ?? null, link: tk.link ?? null, at: time, dur: tk.dur ?? tk.est ?? null, due: time ? due : null, important: true,
    ...(tk.timeZone ? { timeZone: tk.timeZone } : {}), ...extra,
  }), copy, cause);
  await addToday(nid, true, k, cause);
  return nid;
}

/**
 * Tonight's copy of a standing series made after the morning (or without one): every standing item that is on `today` by its weekday, not
 * ended and not yet over, and that nothing stands in for, gets its copy on today's list, once. The copy's id is the series' and the day's
 * (`copyId`), so two devices that place it at once make one, and a copy the person moved, dropped or shelved is not made again.
 */
const placing = new Set<string>();
export async function placeStandingToday(): Promise<void> {
  const k = today.value;
  // A copy made here for a series that no longer exists (an Undo took the series back) goes with it: it was never the person's own step.
  for (const c of tasks.value.values()) {
    if (c.from && !tasks.value.has(c.from) && c.id === copyId(c.from, ownOf(c)?.due ?? k) && c.status === 'open' && !c.started) await removeDoc('tasks', c.id, 'placeStandingToday');
  }
  const data = { tasks: tasks.value, days: days.value, decisions: decisions.value, places: places.value, stays: stays.value };
  for (const { tpl, day } of occurrencesToPlace(data, settings.value, k, Date.now())) {
    const id = copyId(tpl.id, day);
    if (placing.has(id) || tasks.value.has(id)) continue;
    placing.add(id);
    try {
      // Read from storage, not the screen: another device's copy (played, or called off) may have arrived a moment ago.
      const there = await db.tasks.get(id) as { _del?: unknown } | undefined;
      if (!there || there._del) await cloneTemplate(tpl.id, k, undefined, {}, id, 'placeStandingToday');
    } finally { placing.delete(id); }
  }
}
/**
 * Call off one day of a standing series ("no choir this Monday"): its open copies on that day are dropped; when the day has no copy yet,
 * one is made dropped under the day's id (`copyId`), so that nothing places it and no calendar, feed or reminder shows it. The series goes on.
 * `k` is the day on the series' own calendar.
 */
export async function skipStanding(id: string, k: string, cause = 'skipStanding'): Promise<void> {
  const tk = T(id);
  if (!tk?.template) return;
  const open = openCopiesOn(storedTasks.value.values(), id, k);
  for (const c of open) await dropTask(c.id, cause);
  if (open.length || T(copyId(id, k))) return;
  await createDoc('tasks', newTaskDoc(tk.title, tk.suit, tk.project, { where: whereOf(tk), ...skippedCopy(tk, id, k) }), copyId(id, k), cause);
}
/**
 * Carry steps to a day's list; each carry counts (at 3, the step is too big or hides a decision). `release` false
 * leaves them on the list they come from too, for a flow that writes the day's final list itself (the check-in).
 */
export async function carry(ids: string[], k = today.value, release = true) {
  const plan = rawPlan(k);
  const add = ids.filter(id => !plan.includes(id));
  if (add.length) await dayPatch(k, { plan: plan.concat(add) }, release ? undefined : [], 'carry');
  for (const id of add) await patchTask(id, { carried: (T(id)!.carried || 0) + 1 }, 'carry');
}
export async function setFirst(id: string, k = today.value) {
  const tk = T(id);
  if (!tk) return;
  const p = rawPlan(k).filter(x => x !== id);
  p.unshift(id);
  const later = (dayDoc(k)?.later ?? []).filter(x => x !== id);
  await dayPatch(k, { plan: p, first: { id, title: tk.title }, ...(k === today.value ? { pick: id, later } : {}) }, undefined, 'setFirst');
  if (k === today.value) toast(t('startHereToast', { title: tk.title }));
}
export async function closeDay(firstId: string | null, newTitle: string) {
  const k = today.value;
  const r = running();
  if (r) await stopTimer(r, 'close', undefined, 'closeDay');
  let id = firstId, title = firstId ? T(firstId)?.title ?? '' : '';
  if (!id && newTitle.trim()) {
    title = newTitle.trim();
    id = await createTask(newTaskDoc(title, 'S', 'inbox', { src: 'close' }), 'closeDay');
  }
  // Optional Later cards that weren't played go back to Later, with no carry count.
  const optional = (dayDoc(k)?.optional ?? []).filter(x => T(x)?.status === 'open');
  if (optional.length) await dayPatch(k, { plan: rawPlan(k).filter(x => !optional.includes(x)) }, undefined, 'closeDay');
  await dayPatch(k, { closed: nowISO(), summary: { cards: cardsOn(k).length, minutes: Math.round(minutesOn(k)), ratio: ratio.value.v } }, undefined, 'closeDay');
  if (id) {
    const tk = addDays(k, 1), td = dayDoc(tk);
    const plan = [id, ...(td?.plan ?? []).filter(x => x !== id)];
    await dayPatch(tk, { plan, first: { id, title } }, undefined, 'closeDay');
  }
  toast(id ? t('dayClosedFirst', { title }) : t('dayClosedToast'));
}

// ---------- projects ----------
export const patchProject = (id: string, p: Partial<Project>, cause = 'patchProject') => update<Project>('projects', id, p, cause);

/** Tick a milestone of a project's goal on a day (`day` null opens it again). */
export async function tickGoalMilestone(projectId: string, milestoneId: string, day: string | null = today.value): Promise<void> {
  const p = projects.value.get(projectId);
  if (!p) return;
  await patchProject(projectId, { measure: tickMilestone(measureOf(p), milestoneId, day) }, 'tickGoalMilestone');
}
/** Swap a step with its neighbour in its project's order. */
export async function moveStep(id: string, dir: -1 | 1) {
  const tk = T(id);
  if (!tk) return;
  const sib = [...tasks.value.values()].filter(x => x.project === tk.project && x.status === 'open' && !x.template).sort((a, b) => (a.order || 0) - (b.order || 0));
  const i = sib.findIndex(x => x.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= sib.length) return;
  const a = sib[i]!, b = sib[j]!;
  const oa = a.order || 0, ob = b.order || 0;
  await patchTask(a.id, { order: oa === ob ? ob + dir : ob }, 'moveStep');
  await patchTask(b.id, { order: oa }, 'moveStep');
}
/** A project's open steps after a drag: the same `order` numbers, handed out in the new sequence. */
export async function setStepOrder(sequence: string[]) {
  const cur = sequence.map(id => T(id)).filter((x): x is Tk => !!x).sort((a, b) => (a.order || 0) - (b.order || 0));
  for (const c of reslot(cur, sequence)) await patchTask(c.id, { order: c.order }, 'setStepOrder');
}
export async function moveProject(id: string, dir: -1 | 1) {
  const p = projects.value.get(id);
  if (!p) return;
  const sib = [...projects.value.values()].filter(x => x.suit === p.suit && x.status !== 'done' && x.status !== 'dropped' && x.id !== 'inbox').sort((a, b) => (a.order || 0) - (b.order || 0));
  const i = sib.findIndex(x => x.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= sib.length) return;
  const a = sib[i]!, b = sib[j]!;
  const oa = a.order || 0, ob = b.order || 0;
  await patchProject(a.id, { order: oa === ob ? ob + dir : ob }, 'moveProject');
  await patchProject(b.id, { order: oa }, 'moveProject');
}

// ---------- places and stays ----------
export async function addPlace(name: string): Promise<string> {
  const n = name.trim();
  const same = [...places.value.values()].find(p => p.name.toLowerCase() === n.toLowerCase());
  if (same) return same.id;
  return createDoc<Place>('places', { name: n, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, order: places.value.size }, undefined, 'addPlace');
}

/** An area of a place (Cairo → Heliopolis): a place that has a parent. One level; the same name under the same place is the same area. Returns its id, or null when the parent can not hold areas. */
export async function addArea(parentId: string, name: string): Promise<string | null> {
  const n = name.trim();
  if (!n || parentProblem(places.value, null, parentId)) return null;
  const same = [...places.value.values()].find(p => p.parentId === parentId && p.name.toLowerCase() === n.toLowerCase());
  if (same) return same.id;
  const parent = places.value.get(parentId)!;
  return createDoc<Place>('places', { name: n, timeZone: parent.timeZone, order: places.value.size, parentId }, undefined, 'addArea');
}
/**
 * Take an area away (a tombstone). What was set to it goes back to its place, so nothing falls off every page: steps, projects,
 * addresses, people, stays, the current place, and a half day spent there is cleared.
 */
export async function removeArea(id: string): Promise<void> {
  const area = places.value.get(id), up = area?.parentId;
  if (!area || !up || !places.value.has(up)) return;
  for (const x of tasks.value.values()) if (x.where === id) await patchTask(x.id, { where: up }, 'removeArea');
  for (const x of projects.value.values()) if (x.where === id) await patchProject(x.id, { where: up }, 'removeArea');
  for (const x of addresses.value.values()) if (x.placeId === id) await update<Address>('addresses', x.id, { placeId: up }, 'removeArea');
  for (const x of people.value.values()) if (x.placeId === id) await update<Person>('people', x.id, { placeId: up }, 'removeArea');
  for (const x of stays.value.values()) if (x.placeId === id) await update<Stay>('stays', x.id, { placeId: up }, 'removeArea');
  for (const d of days.value.values()) if (d.areas?.some(a => a.placeId === id)) await update<Day>('days', d.date, { areas: d.areas.filter(a => a.placeId !== id) }, 'removeArea');
  if (settings.value.here === id) await saveSettings({ here: up }, 'removeArea');
  await removeDoc('places', id, 'removeArea');
}
export async function saveStay(id: string | null, s: Stay, cause = 'saveStay'): Promise<string> {
  const sid = id ?? await createDoc<Stay>('stays', s, undefined, cause);
  if (id) await update<Stay>('stays', id, s, cause);
  await syncDueRules(sid, s, cause);
  return sid;
}
export const removeStay = (id: string) => removeDoc('stays', id, 'removeStay');
/** "Before I leave" steps move with their stay's dates, so they turn urgent on their own. */
export async function syncDueRules(stayId: string, s: Pick<Stay, 'to'> | undefined = stays.value.get(stayId), cause = 'syncDueRules') {
  if (!s) return;
  for (const x of dueRulePatches(stayId, s, storedTasks.value.values())) await patchTask(x.id, { due: x.due }, cause);
}

// ---------- addresses and people (phase 4) ----------
type AddressFields = Pick<Address, 'name'> & Partial<Omit<Address, 'name'>>;

/** A new address; its id. Unset fields get their defaults (state *want to go*, category *other*, by the person). */
export const createAddress = (a: AddressFields): Promise<string> =>
  createDoc<Address>('addresses', { category: 'other', placeId: 'any', mapsUrl: null, street: null, state: 'want', visits: [], by: 'me', note: '', ...a, name: a.name.trim() }, undefined, 'createAddress');
export const editAddress = (id: string, p: Partial<Address>) => update<Address>('addresses', id, p, 'editAddress');
/** Remove an address (a tombstone; its visits go with it). */
export const removeAddress = (id: string) => removeDoc('addresses', id, 'removeAddress');

/** The address as stored now, not as the screen last saw it, so two quick edits don't overwrite each other. */
async function currentAddress(id: string): Promise<Address | null> {
  const d = await db.table_('addresses').get(id);
  return d && !d._del ? normAddress(fieldsOf(d) as Record<string, unknown>) : null;
}

/**
 * Record a visit: the day (default today), how it was, whether to go back, and the step that took the person
 * there if any. The address becomes *been*. Returns the visit's id, or null when the address is gone.
 * A second visit from the same step replaces the first (the after-visit screen opened twice writes one).
 */
export async function recordVisit(addressId: string, v: { note?: string; verdict: Verdict; day?: string; stepId?: string | null }): Promise<string | null> {
  const cur = await currentAddress(addressId);
  if (!cur) return null;
  const same = v.stepId ? cur.visits.find(x => x.stepId === v.stepId) : undefined;
  const visit: Visit = { id: same?.id ?? newId('v'), day: v.day ?? today.value, note: (v.note ?? '').trim(), verdict: v.verdict, stepId: v.stepId ?? null };
  await update<Address>('addresses', addressId, { visits: same ? cur.visits.map(x => (x === same ? visit : x)) : [...cur.visits, visit], state: 'been' }, 'recordVisit');
  return visit.id;
}
/** Edit or remove one visit (an empty `patch` is not allowed; to remove pass `null`). */
export async function editVisit(addressId: string, visitId: string, patch: Partial<Pick<Visit, 'day' | 'note' | 'verdict'>> | null): Promise<void> {
  const cur = await currentAddress(addressId);
  if (!cur) return;
  const visits = patch ? cur.visits.map(x => (x.id === visitId ? { ...x, ...patch } : x)) : cur.visits.filter(x => x.id !== visitId);
  await update<Address>('addresses', addressId, { visits }, 'editVisit');
}

type PersonFields = Pick<Person, 'name'> & Partial<Omit<Person, 'name'>>;
export const createPerson = (p: PersonFields): Promise<string> =>
  createDoc<Person>('people', { placeId: 'any', reach: null, note: '', lastSeen: null, ...p, name: p.name.trim() }, undefined, 'createPerson');
export const editPerson = (id: string, p: Partial<Person>) => update<Person>('people', id, p, 'editPerson');
export const removePerson = (id: string) => removeDoc('people', id, 'removePerson');
/** Set when the person was last seen (a date); `null` clears it. */
export const setLastSeen = (id: string, day: string | null) => update<Person>('people', id, { lastSeen: day }, 'setLastSeen');

/** A step that feeds a person was done on `day`: their last seen becomes that day, never an earlier one than it already is. */
async function seeStepPerson(personId: string, day: string): Promise<void> {
  const p = people.value.get(personId);
  if (!p) return;
  const next = seenAfter(p.lastSeen, day);
  if (next !== p.lastSeen) await setLastSeen(personId, next);
}
