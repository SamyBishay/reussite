// What the Calendar tab shows on each day (brief §16): only what is at a fixed time, as plain events for a calendar
// library to draw. Items with a time (`at`, one-off and standing items on their weekdays) sit on the hour grid at their
// time and length; a stay is a band over its days and a half day spent in an area is a label (both cheap, neither a
// task). Planned cards, due steps, decision checks, project dates and the review are not here: the calendar is not the
// task list. Pure: data in, events out; the app maps them onto its library.
import type { Address, Day, Place, Project, Stay, SuitId, Task } from '../data/schema';
import { addDays, type DayKey } from './dates';
import { DEFAULT_FIXED_MINUTES } from './ics';
import { shortLabel } from './label';
import { chainIndex, isWaiting } from './chains';
import { fixedOn, rawPlan, whereOf } from './lists';
import { inArea, type Half } from './areas';
import { locationOf } from './calItems';
import { copyId, standingDay, thingKey } from './standing';
import { ownOf, toLocal, type Zones } from './cardZone';
import { readSlot, slotState, slotAfter, eventMissed, type Clock } from './slots';

type WithId<T> = T & { id: string };

export interface CalViewData {
  tasks: ReadonlyMap<string, WithId<Task>>;
  days: ReadonlyMap<string, WithId<Day>>;
  projects: ReadonlyMap<string, WithId<Project>>;
  places: ReadonlyMap<string, WithId<Place>>;
  stays: ReadonlyMap<string, WithId<Stay>>;
  addresses: ReadonlyMap<string, WithId<Address>>;
}

export interface CalViewOptions {
  dayStart: string;
  /** The zones of the person's days, to put a series that keeps another zone's clock on their day and hour (cardZone.ts). None: at its own time. */
  zones?: Zones;
  /** The clock, to mark a slot that passed unplayed or ends after its card's deadline. None: slots are drawn plain. */
  clock?: Clock;
  /** Narrowed to one area: its steps and Anywhere's, and the half days spent there. Every step on the calendar follows it. */
  area?: string | null;
}

export type CalViewKind = 'fixed' | 'stay' | 'half' | 'projected' | 'slot';

export interface CalViewEvent {
  /** Unique in a view: `<kind>:<id>:<day>`. */
  id: string;
  kind: CalViewKind;
  /** The app's day. */
  day: DayKey;
  /** The calendar date it is drawn on: a time before the day starts is on the next date. */
  date: DayKey;
  /** A stay: its last date (inclusive). */
  endDate?: DayKey;
  /** Fixed-time items: HH:MM on `date`, and the end on the same date (never past 23:59). */
  time?: string;
  endTime?: string;
  taskId?: string;
  stayId?: string;
  /** A step's short name; for a stay or a half day, the name of the place or area. */
  title: string;
  /** The address or the place, short. */
  where?: string;
  suit?: SuitId;
  /** A half day spent in an area: `title` is the area's name. */
  half?: Half;
  done?: boolean;
  /** A projected block: a planned step laid out by the day's order (today only), drawn faded; not a fixed time, never dragged, never exported. */
  running?: boolean;
  /** A slot that passed on an open card (`passed`: drawn faded) or that ends after its card's deadline (`late`). */
  slotState?: 'passed' | 'late';
  /** Can be dragged: fixed-time steps not yet done (a standing item that has no copy on the day cannot). */
  movable: boolean;
}

const MIN = 60;
const toMin = (hhmm: string): number => { const [h, m] = hhmm.split(':').map(Number); return (h ?? 0) * MIN + (m ?? 0); };
const toClock = (n: number): string => String(Math.floor(n / MIN)).padStart(2, '0') + ':' + String(n % MIN).padStart(2, '0');
const HHMM = /^\d{1,2}:\d{2}$/;

/** Where a fixed time is drawn: on its day, or on the next date when it is before the day starts (01:00 of a day starting at 05:00). */
export function gridSlot(day: DayKey, at: string, dayStart: string): { date: DayKey; time: string } {
  const [h, m] = at.split(':');
  const time = String(h).padStart(2, '0') + ':' + m;
  return { date: time < dayStart ? addDays(day, 1) : day, time };
}

/** The inverse of `gridSlot`: the app's day and the time for a date and a time dropped on the grid. */
export function appSlot(date: DayKey, time: string, dayStart: string): { day: DayKey; at: string } {
  return { day: time < dayStart ? addDays(date, -1) : date, at: time };
}

/** The end of a fixed-time item on its drawn date: its length, at least 5 minutes, and the grid stops at 23:59. */
export function endClock(time: string, minutes: number | null | undefined): string {
  const len = minutes && minutes > 0 ? Math.max(5, Math.round(minutes)) : DEFAULT_FIXED_MINUTES;
  return toClock(Math.min(toMin(time) + len, 24 * MIN - 1));
}

/** The events of days `from`..`to`, in the order a day lists them. */
export function calViewEvents(data: CalViewData, o: CalViewOptions, from: DayKey, to: DayKey): CalViewEvent[] {
  const out: CalViewEvent[] = [];
  const ctx = { addresses: data.addresses, places: data.places, projects: data.projects };
  const where = (t: WithId<Task>) => locationOf(t, ctx, true) || undefined;
  const task = (t: WithId<Task>, day: DayKey, extra: Partial<CalViewEvent> = {}): CalViewEvent =>
    ({ id: `fixed:${t.id}:${day}`, kind: 'fixed', day, date: day, taskId: t.id, title: shortLabel(t), suit: t.suit, ...(where(t) ? { where: where(t) } : {}), movable: false, ...extra });

  // Stays: one band from the first to the last date, whatever part of it is in the window.
  for (const s of data.stays.values()) {
    if (s.to < from || s.from > to) continue;
    out.push({ id: `stay:${s.id}:${s.from}`, kind: 'stay', day: s.from, date: s.from, endDate: s.to, stayId: s.id, title: data.places.get(s.placeId)?.name ?? '', movable: false });
  }

  // A step that waits for another is inside its head's card, so it has no event of its own (a commitment never waits).
  const ix = chainIndex(data.tasks);
  const waiting = (t: WithId<Task>) => !t.fixed && isWaiting(ix, t.id);

  const lists = { days: data.days, tasks: data.tasks };
  const standing = [...data.tasks.values()].filter(t => t.template && t.status === 'open' && HHMM.test(t.at ?? '') && Array.isArray(t.weekdays) && t.weekdays.length);
  const copies = new Map<string, WithId<Task>[]>();
  // A one-off with a series' words and time stands in for it that day, as in the agenda.
  const ones = new Map<string, WithId<Task>[]>();
  for (const c of data.tasks.values()) {
    if (c.from) copies.set(c.from, [...(copies.get(c.from) ?? []), c]);
    else if (!c.template && c.at && c.kind !== 'event' && HHMM.test(c.at)) { const key = thingKey(c.title, c.at.padStart(5, '0')); ones.set(key, [...(ones.get(key) ?? []), c]); }
  }
  // A series' occurrences on the person's day `k`: the day on the series' own calendar and the person's clock. Its own day and time, unless it keeps another zone's.
  const away = new Map<string, { source: DayKey; at: string }[]>();
  for (const tpl of standing) {
    const zone = o.zones && ownOf(tpl)?.zone;
    if (zone) for (let on = addDays(from, -2); on <= addDays(to, 2); on = addDays(on, 1)) {
      const x = toLocal(on, tpl.at!, zone, o.zones!), key = tpl.id + ' ' + x.day;
      away.set(key, [...(away.get(key) ?? []), { source: on, at: x.at }]);
    }
  }
  const comesOn = (tpl: WithId<Task>, k: DayKey) => (o.zones && ownOf(tpl) ? away.get(tpl.id + ' ' + k) ?? [] : [{ source: k, at: tpl.at! }]);
  for (let k = from; k <= to; k = addDays(k, 1)) {
    const timed = fixedOn(lists, k).filter(t => !waiting(t) && HHMM.test(t.at ?? ''));
    for (const t of timed) {
      const slot = gridSlot(k, t.at!, o.dayStart);
      const done = t.status === 'done';
      // A passed appointment is not dragged to a new time: it is asked about (Happened / Missed, then New time makes a new one).
      const passed = !done && !!o.clock && eventMissed(k, t.at!, t.dur, o.clock.today, o.clock.now, o.clock.dayStart);
      out.push(task(t, k, { date: slot.date, time: slot.time, endTime: endClock(slot.time, t.dur ?? t.est), done, movable: !done && !passed }));
    }
    // A standing item on its weekdays, until a copy of it is placed on the day (the copy is the event then).
    const plan = new Set(rawPlan(data.days, k));
    for (const tpl of standing) for (const { source, at } of comesOn(tpl, k)) {
      const here = (c: WithId<Task>) => c.due === k || (!c.due && plan.has(c.id));
      const copied = (c: WithId<Task>) => (c.due ? (ownOf(c)?.due ?? c.due) === source : plan.has(c.id));
      if (!standingDay(tpl, source) || data.tasks.has(copyId(tpl.id, source)) || (copies.get(tpl.id) ?? []).some(copied) || (ones.get(thingKey(tpl.title, at.padStart(5, '0'))) ?? []).some(here)) continue;
      const slot = gridSlot(k, at, o.dayStart);
      out.push(task(tpl, k, { id: `fixed:${tpl.id}:${source}`, date: slot.date, time: slot.time, endTime: endClock(slot.time, tpl.dur ?? tpl.est) }));
    }
    // Slots: time set aside to work on a step, drawn in the same views as events but never one (kind 'slot'; the feed and the exports
    // never read this kind). A step with a time of its own is an event and keeps that; a slot on it is drawn too, set apart by its style.
    for (const t of data.tasks.values()) {
      const sl = readSlot(t.slot);
      if (!sl || sl.day !== k || t.template || t.kind === 'event' || t.status === 'dropped' || waiting(t)) continue;
      const g = gridSlot(k, sl.at, o.dayStart), done = t.status === 'done';
      const st = !done && !t.at && o.clock && slotState(sl, o.clock.today, o.clock.now, o.clock.dayStart) === 'passed' ? 'passed' : !done && t.due && !t.at && slotAfter(sl, t.due, t.dueAt, o.dayStart) ? 'late' : null;
      out.push({ id: `slot:${t.id}:${k}`, kind: 'slot', ...(st ? { slotState: st } : {}), day: k, date: g.date, time: g.time, endTime: endClock(g.time, sl.dur), taskId: t.id, title: shortLabel(t), suit: t.suit, ...(where(t) ? { where: where(t) } : {}), done, movable: !done });
    }
    for (const a of data.days.get(k)?.areas ?? []) {
      const name = data.places.get(a.placeId)?.name;
      if (name && (!o.area || o.area === a.placeId)) out.push({ id: `half:${a.half}:${k}`, kind: 'half', day: k, date: k, half: a.half, title: name, movable: false });
    }
  }
  // Narrowed to an area: a step shows if it is set to the area or to Anywhere.
  return o.area ? out.filter(e => !e.taskId || inArea(whereOf(data.tasks.get(e.taskId)!, data.projects), o.area!)) : out;
}

/** A planned step of today's order (src/domain/dayOrder.ts): where it is projected to start and end, in epoch ms. `running`: its timer is on. */
export interface ProjectedStep { taskId: string; start: number; end: number; running?: boolean }

/**
 * Today's planned steps as faded blocks between the fixed items. `steps` are the order's steps, `wall` the clock reading (HH:MM) of an
 * instant in the day's zone; a block is drawn where `gridSlot` puts its start and ends on the same date at 23:59 at the latest. The
 * running step ends at the clock when it overruns, so the blocks after it have moved on by themselves. Unknown or finished steps, steps with a time of their own and
 * blocks with no room on the grid give nothing. Never movable, and not part of any export (this is not `calViewEvents`).
 */
export function projectedEvents(data: Pick<CalViewData, 'tasks'>, o: Pick<CalViewOptions, 'dayStart'>, day: DayKey, steps: readonly ProjectedStep[], wall: (ms: number) => string): CalViewEvent[] {
  const out: CalViewEvent[] = [];
  for (const s of steps) {
    const t = data.tasks.get(s.taskId);
    if (!t || t.status !== 'open' || HHMM.test(t.at ?? '')) continue; // a step with a time of its own is a fixed item, drawn by `calViewEvents`
    const slot = gridSlot(day, wall(s.start), o.dayStart);
    const end = endClock(slot.time, (s.end - s.start) / 60_000);
    if (end <= slot.time) continue;
    out.push({
      id: `projected:${t.id}:${day}`, kind: 'projected', day, date: slot.date, time: slot.time, endTime: end, taskId: t.id, title: shortLabel(t), suit: t.suit,
      ...(s.running ? { running: true } : {}), movable: false,
    });
  }
  return out;
}
