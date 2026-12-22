// The agenda: everything that happens at a clock time on a dated day, as instants (brief §8).
// Fixed-time items (one-off and standing), the check-in, the close of the day, the
// weekly review and decision checks. Push notifications (notify.ts), the planner's fixed lines and
// the calendar exports all read it, so they agree on what is when. Pure: no store, no clock.
import { factsOf, reviewWaits } from './start';
import type { Day, Decision, Place, Stay, Task } from '../data/schema';
import { addDays, type DayKey } from './dates';
import { isoDow } from './repeat';
import { atOnDay, placeOfDay } from './zone';
import { zoneOfPlace } from './places';
import { ownOf, toLocal, zonesFor } from './cardZone';
import { copyId, standingDay, thingKey } from './standing';

type WithId<T> = T & { id: string };

/** The documents the agenda reads: maps of live documents by id (tombstones removed), the cards on the person's clock (`localCards`, cardZone.ts). */
export interface AgendaData {
  tasks: ReadonlyMap<string, WithId<Task>>;
  days: ReadonlyMap<string, WithId<Day>>;
  decisions: ReadonlyMap<string, WithId<Decision>>;
  places: ReadonlyMap<string, WithId<Place>>;
  stays: ReadonlyMap<string, WithId<Stay>>;
}

/** The settings it reads (the app's `Settings` has all of them). */
export interface AgendaSettings {
  dayStart: string;
  /** The place chosen by hand: where a day outside every stay belongs. */
  here: string;
  morningAt: string;
  eveningAt: string;
  reviewDay: number;
  reviewTime: string;
  /** Default minutes of notice before a fixed-time item. */
  notifyLead: number;
  /** A new install's set-up time (the simple start): its review waits. Absent or empty for an install from before. */
  simpleSince?: string;
}

export type AgendaKind = 'fixed' | 'checkin' | 'close' | 'review' | 'decision';

export interface AgendaEvent {
  /** Stable for the same thing on the same day: `fixed:<rootId>:<day>` (the day on the card's own calendar), `checkin:<day>`, … */
  id: string;
  kind: AgendaKind;
  /** The day it belongs to (by the day-start rule), which may differ from the calendar date of `at`. */
  day: DayKey;
  /** The start, epoch milliseconds. */
  at: number;
  /** The clock reading at the place (HH:MM). */
  time: string;
  /** The place the day belongs to, and its zone (undefined = this device's). */
  place: string;
  zone: string | undefined;
  // fixed
  /** The step shown: the check-in's copy or the one-off; the standing item itself when nothing was placed. */
  taskId?: string;
  /** The standing item a copy came from, else the step itself: the same thing has the same root. */
  rootId?: string;
  /** Not yet placed on the day: `taskId` is the standing item. */
  template?: boolean;
  /** The day on the card's own calendar, when its time zone puts it on another than `day`: the one a series' copy is named and dated by. */
  source?: DayKey;
  title?: string;
  /** Minutes before `at` to leave. */
  lead?: number;
  dur?: number | null;
  // decision
  decisionId?: string;
}

const TIME = /^(\d{1,2}):(\d{2})$/;
/** HH:MM, zero-padded, or null for anything else. */
export function clockOf(s: unknown): string | null {
  const m = typeof s === 'string' ? TIME.exec(s.trim()) : null;
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return m[1]!.padStart(2, '0') + ':' + m[2];
}
const leadOf = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 24 * 60) : null);

/**
 * Every timed event on days `from`..`to` (inclusive), soonest first.
 *
 * Fixed-time items: a step with `at` that is due that day (or, with no due date, on that day's
 * list); a standing item (`template`) with `weekdays` and `at` on each matching day up to its `until`,
 * unless a copy of it was already placed that day (the copy is the event, or, done or dropped, there is none)
 * or a one-off with the same words and time stands in for it (a series made the morning of its first day
 * next to a one-off for tonight must not be two).
 * Done and dropped items have no event. The check-in, the close and the review are left out of
 * days where they were already done.
 */
export function agenda(data: AgendaData, s: AgendaSettings, from: DayKey, to: DayKey): AgendaEvent[] {
  const out = new Map<string, AgendaEvent>();
  const stays = [...data.stays.values()];
  const zoneOf = (id: string) => zoneOfPlace(data.places, id);
  const where = new Map<DayKey, ReturnType<typeof placeOfDay>>();
  const at = (k: DayKey) => { let w = where.get(k); if (!w) where.set(k, (w = placeOfDay(k, stays, s.here, zoneOf))); return w; };
  const inRange = (k: DayKey) => k >= from && k <= to;
  const zones = zonesFor(data.places, stays, s.here, s.dayStart);
  // `instant`: known from the card's own clock; else the clock reading on the day is.
  const put = (e: Omit<AgendaEvent, 'place' | 'zone' | 'at' | 'time'> & { clock: string; instant?: number }) => {
    if (out.has(e.id)) return;
    const w = at(e.day);
    const { clock, instant, ...rest } = e;
    out.set(e.id, { ...rest, time: clock, at: instant ?? atOnDay(e.day, clock, s.dayStart, w.timeZone), place: w.placeId, zone: w.timeZone });
  };

  // Which days' lists a step is on, for steps without a due date.
  const planDays = new Map<string, DayKey[]>();
  for (const d of data.days.values()) {
    if (!inRange(d.date) || !Array.isArray(d.plan)) continue;
    for (const id of d.plan) { const l = planDays.get(id); if (l) l.push(d.date); else planDays.set(id, [d.date]); }
  }

  // Fixed-time steps, and the days a copy of a standing item already covers.
  const placed = new Set<string>();
  /** An occurrence on the card's own calendar: which day, and the moment, when it has a clock of its own. */
  const onOwn = (day: DayKey, source: DayKey, at: string, zone: string) => ({ ...(source === day ? {} : { source }), instant: atOnDay(source, at, s.dayStart, zone) });
  const fixed = (t: WithId<Task>, k: DayKey, clock: string, tpl: WithId<Task> | undefined, own = ownOf(t)) => put({
    id: 'fixed:' + (t.from ?? t.id) + ':' + (own?.due ?? k), kind: 'fixed', day: k, clock, ...(own?.due && own.at ? onOwn(k, own.due, clockOf(own.at) ?? own.at, own.zone) : {}), taskId: t.id, rootId: t.from ?? t.id, title: t.title,
    lead: leadOf(t.lead) ?? leadOf(tpl?.lead) ?? leadOf(s.notifyLead) ?? 30, dur: t.dur ?? tpl?.dur ?? t.est ?? null,
  });
  for (const t of data.tasks.values()) {
    if (t.template || t.kind === 'event' || (!t.at && !t.from)) continue;
    const root = t.from ?? t.id;
    const tpl = t.from ? data.tasks.get(t.from) : undefined;
    for (const k of t.due ? [t.due] : planDays.get(t.id) ?? []) {
      placed.add(root + ':' + (ownOf(t)?.due ?? k));
      if (!inRange(k)) continue;
      const clock = clockOf(t.at);
      if (clock && !t.from) placed.add(thingKey(t.title, clock) + ':' + k);
      if (clock && t.status === 'open') fixed(t, k, clock, tpl);
    }
  }
  for (const tpl of data.tasks.values()) {
    const clock = clockOf(tpl.at);
    if (!tpl.template || tpl.status !== 'open' || !clock) continue;
    // A series on the clock of another zone: its days are its own calendar's, and each is on the person's day and hour (the difference changes in the year).
    const zone = ownOf(tpl)?.zone, reach = zone ? 2 : 0;
    for (let on = addDays(from, -reach); on <= addDays(to, reach); on = addDays(on, 1)) {
      if (!standingDay(tpl, on) || placed.has(tpl.id + ':' + on) || data.tasks.has(copyId(tpl.id, on))) continue;
      const { day: k, at: time } = zone ? toLocal(on, clock, zone, zones) : { day: on, at: clock };
      if (!inRange(k) || placed.has(thingKey(tpl.title, time) + ':' + k)) continue;
      put({
        id: 'fixed:' + tpl.id + ':' + on, kind: 'fixed', day: k, clock: time, ...(zone ? onOwn(k, on, clock, zone) : {}), taskId: tpl.id, rootId: tpl.id, template: true, title: tpl.title,
        lead: leadOf(tpl.lead) ?? leadOf(s.notifyLead) ?? 30, dur: tpl.dur ?? tpl.est ?? null,
      });
    }
  }

  // The day's own times.
  const morning = clockOf(s.morningAt), evening = clockOf(s.eveningAt), review = clockOf(s.reviewTime);
  // A new install's review waits until the deck is a week old and holds ten cards (src/domain/start.ts); an install from before has no `simpleSince`.
  const since = s.simpleSince ?? '';
  const deck = since ? factsOf(data.tasks.values(), [], data.days.values()) : null;
  for (let k = from; k <= to; k = addDays(k, 1)) {
    const d = data.days.get(k);
    if (morning && !d?.checkin) put({ id: 'checkin:' + k, kind: 'checkin', day: k, clock: morning });
    if (evening && !d?.closed) put({ id: 'close:' + k, kind: 'close', day: k, clock: evening });
    if (review && isoDow(k) === s.reviewDay && !d?.review && !(deck && reviewWaits(since, k, deck))) put({ id: 'review:' + k, kind: 'review', day: k, clock: review });
  }
  // A decision is checked on its review date, in the morning.
  if (morning) {
    for (const dec of data.decisions.values()) {
      if (dec.status !== 'decided' || !dec.reviewOn || !inRange(dec.reviewOn)) continue;
      put({ id: `decision:${dec.id}:${dec.reviewOn}`, kind: 'decision', day: dec.reviewOn, clock: morning, decisionId: dec.id, title: dec.title });
    }
  }

  return [...out.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

/** The fixed-time items of one day that are still to come or going on (not done, not dropped). */
export const fixedOnDay = (data: AgendaData, s: AgendaSettings, k: DayKey): AgendaEvent[] => agenda(data, s, k, k).filter(e => e.kind === 'fixed');

/** The length, in minutes, a fixed-time item takes up when it has none of its own (src/domain/dayOrder.ts reads the same). */
const DEFAULT_MINUTES = 30;

/**
 * The standing items whose occurrence on day `k` has no card yet and is still to come or going on at `now` (epoch ms): the ones to place on
 * that day's list. A series that offers an address or a person is left to the check-in, which asks. Nothing for a copy already made (even
 * one the person moved), a one-off that stands in for it, an `until` passed, or a time long gone.
 */
export const standingToPlace = (data: AgendaData, s: AgendaSettings, k: DayKey, now: number): WithId<Task>[] => occurrencesToPlace(data, s, k, now).map(o => o.tpl);

/** The same, each with the day it is on the series' own calendar: what its copy is named and dated by. */
export function occurrencesToPlace(data: AgendaData, s: AgendaSettings, k: DayKey, now: number): { tpl: WithId<Task>; day: DayKey }[] {
  const out: { tpl: WithId<Task>; day: DayKey }[] = [];
  for (const e of fixedOnDay(data, s, k)) {
    if (!e.template || !e.taskId) continue;
    const tpl = data.tasks.get(e.taskId);
    if (!tpl || tpl.offer || e.at + (e.dur && e.dur > 0 ? e.dur : DEFAULT_MINUTES) * 60_000 <= now) continue;
    out.push({ tpl, day: e.source ?? k });
  }
  return out;
}
