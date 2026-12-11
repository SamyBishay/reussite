// Deadlines, events and slots apart (plan 10 Nov). Three things a step can carry, each in its own field:
//   due (+ dueAt)   must be done by then; never in a calendar, never off a list;
//   at (+ dur)      happens then, an event (src/domain/lists.ts `fixedOn`, agenda.ts, calView.ts);
//   slot            time set aside to work on the step: a day, a start and a length. Movable, never an event.
// Pure: the clock is a day and an HH:MM reading, the instants come from dayOrder.
import { addDays, daysBetween, type DayKey } from './dates';
import { wallOf } from './zone';
import type { DayOrder } from './dayOrder';
import type { By, Slot, SlotLogEntry } from '../data/schema';

export const MAX_SLOT_LOG = 20;
const HHMM = /^\d{1,2}:\d{2}$/;
/** The shortest slot, in minutes. */
export const MIN_SLOT = 5;

const mins = (hhmm: string): number => Number(hhmm.slice(0, hhmm.indexOf(':'))) * 60 + Number(hhmm.slice(hhmm.indexOf(':') + 1));
/** Minutes since the day started (`dayStart`, HH:MM) for a clock reading: 01:00 of a day starting at 05:00 is late in that day. */
const intoDay = (hhmm: string, dayStart: string): number => (((mins(hhmm) - mins(dayStart)) % 1440) + 1440) % 1440;

export type DueState = 'ahead' | 'today' | 'passed' | 'carried';
/**
 * Where a deadline stands: `ahead` (a later day), `today` (today, its time not yet here or none), `passed` (today, its time has gone:
 * shown as passed, never red, the card stays) or `carried` (an earlier day: carried over, not "late").
 */
export function dueState(due: DayKey, dueAt: string | null | undefined, today: DayKey, now: string, dayStart = '00:00'): DueState {
  if (due > today) return 'ahead';
  if (due < today) return 'carried';
  return dueAt && HHMM.test(dueAt) && intoDay(dueAt, dayStart) <= intoDay(now, dayStart) ? 'passed' : 'today';
}

/** A fixed-time item's length when it has none, in minutes (the same 30 as the day's order). */
const EVENT_MINUTES = 30;
/**
 * An event (a step with `at`) is missed when its end has gone and it is not done: an earlier day, or today past `at + dur`. It stays on
 * Today, marked missed, with Move and Remove; it never leaves by itself. `day` is the event's day (its due date, else its list's).
 */
export function eventMissed(day: DayKey | null | undefined, at: string, dur: number | null | undefined, today: DayKey, now: string, dayStart = '00:00'): boolean {
  if (!day || !HHMM.test(at)) return false;
  if (day < today) return true;
  if (day > today) return false;
  return intoDay(now, dayStart) >= intoDay(at, dayStart) + (dur && dur > 0 ? dur : EVENT_MINUTES);
}

export type SlotState = 'ahead' | 'now' | 'passed';
/** Where a slot stands against the clock: `passed` once its end has gone (the step, if open, shows "slot passed" and offers Re-slot). */
export function slotState(s: Slot, today: DayKey, now: string, dayStart = '00:00'): SlotState {
  if (s.day > today) return 'ahead';
  if (s.day < today) return 'passed';
  const from = intoDay(s.at, dayStart), n = intoDay(now, dayStart);
  return n >= from + s.dur ? 'passed' : n >= from ? 'now' : 'ahead';
}

// ---------- the three rules of 11 Dec 2026 ----------
/** The clock, as the rules read it: today, the reading (HH:MM), the day-start rule. */
export interface Clock { today: DayKey; now: string; dayStart?: string }

/** Does a slot end after a deadline (`due` at `dueAt`; with no time, the deadline is the end of its day)? */
export function slotAfter(s: Slot, due: DayKey, dueAt?: string | null, dayStart = '00:00'): boolean {
  if (s.day !== due) return s.day > due;
  if (!dueAt || !HHMM.test(dueAt)) return false;
  return intoDay(s.at, dayStart) + s.dur > intoDay(dueAt, dayStart);
}

type Timed = { status?: string; template?: boolean; kind?: string; at?: string | null; fixed?: boolean; due?: DayKey | null; dueAt?: string | null; slot?: unknown };
/** A card that is worked on (not an appointment, a standing card or something waited for) and still open. */
const workCard = (t: Timed) => t.status === 'open' && !t.template && t.kind !== 'event' && !t.at && !t.fixed;

/**
 * Rule 1, a deadline needs a slot before it: `none` (an open card with a deadline in the urgency window and no slot) or `late` (its
 * slot ends after the deadline); null when there is nothing to say. A deadline already gone (an earlier day, or today past its time)
 * is not asked about: it is carried over, and a slot "before" it cannot exist.
 */
export function deadlineGap(t: Timed, c: Clock, windowDays: number): 'none' | 'late' | null {
  if (!workCard(t) || !t.due || t.due < c.today || daysBetween(c.today, t.due) > windowDays) return null;
  if (dueState(t.due, t.dueAt, c.today, c.now, c.dayStart) === 'passed') return null;
  const s = readSlot(t.slot);
  if (!s) return 'none';
  return slotAfter(s, t.due, t.dueAt, c.dayStart) ? 'late' : null;
}

/**
 * Rule 3, a slot that passes unplayed must be re-slotted: an open work card whose slot's end has gone. It is not a free card (not in
 * Start here, the deal or the carry-over) until the person re-slots it, takes the slot off, plays it or drops it. Nothing moves it.
 */
export function needsReslot(t: Timed, c: Clock): boolean {
  if (!workCard(t)) return false;
  const s = readSlot(t.slot);
  return !!s && slotState(s, c.today, c.now, c.dayStart) === 'passed';
}

const hhmm = (m: number) => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
/**
 * Re-slot's quick choices for a passed slot, as long as it was: later today (from the next quarter hour, if it ends by the day's end)
 * and tomorrow at the same time; each left out (null) when it would end after the card's deadline.
 */
export function reslotChoices(s: Slot, c: Clock & { dayEnd: string }, due?: DayKey | null, dueAt?: string | null): { later: Slot | null; tomorrow: Slot | null } {
  const ds = c.dayStart ?? '00:00';
  const fits = (x: Slot) => !due || due < c.today || !slotAfter(x, due, dueAt, ds);
  const start = Math.ceil((mins(c.now) + 1) / 15) * 15;
  const end = intoDay(c.dayEnd, ds) || 1440;
  const later: Slot = { day: c.today, at: hhmm(start), dur: s.dur };
  const laterOk = start < 1440 && intoDay(later.at, ds) >= intoDay(c.now, ds) && intoDay(later.at, ds) + s.dur <= end && fits(later);
  const tomorrow: Slot = { day: addDays(c.today, 1), at: s.at, dur: s.dur };
  return { later: laterOk ? later : null, tomorrow: fits(tomorrow) ? tomorrow : null };
}

/**
 * Rule 2, a passed appointment is asked about once and never carried: the open appointments (`at`) whose end has gone, today's and
 * those of the last `lookback` days, oldest first. Each stays on its own day until answered: Happened (played that day) or Missed (New
 * time, a new card; or Remove). A running one is not asked. `dayOf` is the appointment's day (its due date, else its list's).
 */
export function passedAppointments<T extends Timed & { id: string; dur?: number | null; started?: string | null }>(
  tasks: Iterable<T>, dayOf: (t: T) => DayKey | undefined, c: Clock, lookback = 14,
): { id: string; day: DayKey }[] {
  const from = addDays(c.today, -lookback), out: { id: string; day: DayKey; at: string }[] = [];
  for (const t of tasks) {
    if (t.status !== 'open' || t.template || t.kind === 'event' || !t.at || t.started) continue;
    const day = dayOf(t);
    if (!day || day < from || !eventMissed(day, t.at, t.dur, c.today, c.now, c.dayStart)) continue;
    out.push({ id: t.id, day, at: t.at });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at)).map(({ id, day }) => ({ id, day }));
}

/** A well-formed slot, or null: a day, a start as HH:MM, a length of at least five minutes (rounded to whole minutes). */
export function readSlot(v: unknown): Slot | null {
  if (!v || typeof v !== 'object') return null;
  const { day, at, dur } = v as Record<string, unknown>;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || typeof at !== 'string' || !HHMM.test(at) || typeof dur !== 'number' || !Number.isFinite(dur)) return null;
  return { day, at: at.padStart(5, '0'), dur: Math.max(MIN_SLOT, Math.round(dur)) };
}

export const sameSlot = (a: Slot | null | undefined, b: Slot | null | undefined): boolean =>
  !a && !b ? true : !!a && !!b && a.day === b.day && a.at === b.at && a.dur === b.dur;

/** The last end of a slot, as HH:MM (the grid stops at 23:59). */
export function slotEnd(s: Slot): string {
  const n = Math.min(mins(s.at) + s.dur, 24 * 60 - 1);
  return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
}

/**
 * The patch that writes a step's one slot and keeps where it has been: `slot` and `slotLog` (the last 20 writes, newest last). Writing
 * the slot it already has changes nothing (an empty patch). `why`: planned (Plan my day), set (the sheet), moved (a drag), reslotted
 * (the person confirmed a new slot after the old one passed), cleared.
 */
export function writeSlot(cur: { slot?: Slot | null; slotLog?: SlotLogEntry[] | null }, to: Slot | null, by: By, why: SlotLogEntry['why'], nowIso: string): { slot: Slot | null; slotLog: SlotLogEntry[] } | Record<string, never> {
  const from = readSlot(cur.slot);
  const next = to ? readSlot(to) : null;
  if (sameSlot(from, next)) return {};
  const log = [...(Array.isArray(cur.slotLog) ? cur.slotLog : []), { from, to: next, at: nowIso, by, why: next ? why : 'cleared' }];
  return { slot: next, slotLog: log.slice(-MAX_SLOT_LOG) };
}

/**
 * Plan my day's slots: the accepted order of the day as one slot per planned step, at the time `dayOrder` projects it and as long as
 * the order gives it. Fixed items are not slots, and a step that starts after the day's end (it did not fit) gets none.
 */
export function slotsFor(o: DayOrder, day: DayKey, end: number, zone?: string): Map<string, Slot> {
  const out = new Map<string, Slot>();
  for (const x of o.order) {
    if (x.kind !== 'step' || x.start >= end) continue;
    out.set(x.id, { day, at: wallOf(x.start, zone), dur: Math.max(MIN_SLOT, Math.round((Math.min(x.end, end) - x.start) / 60_000)) });
  }
  return out;
}

export interface TimeCounts { steps: number; due: number; dueAt: number; at: number; fixed: number; standing: number; slot: number; atFromAi: number }
type Counted = { template?: boolean; _del?: unknown; due?: string | null; dueAt?: string | null; at?: string | null; fixed?: boolean; slot?: unknown; src?: string; by?: string };
/**
 * How many steps carry each of the three times, for the owner to see what exists (counts only, no titles). `atFromAi`: a one-off, not
 * fixed, step with an `at` that an AI made (`src` or `by` is `ai`): the `at` that planning, not the person, probably wrote. A step
 * the person made and an AI later gave an `at` is not told apart; that is the limit of the stored data.
 */
export function timeCounts(tasks: Iterable<Counted>): TimeCounts {
  const c: TimeCounts = { steps: 0, due: 0, dueAt: 0, at: 0, fixed: 0, standing: 0, slot: 0, atFromAi: 0 };
  for (const t of tasks) {
    if (t._del) continue;
    if (t.template) { c.standing++; continue; }
    c.steps++;
    if (t.due) c.due++;
    if (t.dueAt) c.dueAt++;
    if (t.fixed) c.fixed++;
    if (readSlot(t.slot)) c.slot++;
    if (t.at) { c.at++; if (!t.fixed && (t.src === 'ai' || t.by === 'ai')) c.atFromAi++; }
  }
  return c;
}
