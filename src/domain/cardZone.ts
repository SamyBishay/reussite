// The time zone of a card's own clock. An appointment at 10:00 in France is at 11:00 for someone in Cairo: `at` and `dueAt` (with the
// day they are on, `due`) are read in the card's zone, not in that of wherever the person happens to be.
//   the card's zone   `timeZone` when it has one, else its place's; none = the time follows the person ("medicine at 9:00")
//   a day's zone      the place the person is in that day (a stay, else the one chosen by hand): `placeOfDay`, src/domain/zone.ts
// Cards are stored in their own zone and turned into the person's day and clock once, where they are read (`localCards`: the app's
// store and the connector's view), so every rule after that compares like with like. What is written goes back with `ownPatch`.
// Slots are the person's own time and are never converted. Pure: no store, no clock.
import type { DayKey } from './dates';
import type { Project, Task } from '../data/schema';
import { addDays, dayKey } from './dates';
import { whereOf } from './lists';
import { rootOf, zoneOfPlace, type PlaceMap, type StayLike } from './places';
import { OWN, atOnDay, placeOfDay, validZone, wallOf, type OwnTime } from './zone';
export { ownOf, type OwnTime } from './zone';

/** A day and a clock reading (HH:MM) on it, by the day-start rule: 01:00 of a day that starts at 05:00 is on the next calendar date. */
export interface DayTime { day: DayKey; at: string }
/** Which zone each day's clock is read in. */
export interface Zones { dayStart: string; zoneOfDay: (k: DayKey) => string | undefined }
type Projects = ReadonlyMap<string, Pick<Project, 'where'>>;
type Zoned = Pick<Task, 'where' | 'project'> & Partial<Pick<Task, 'timeZone'>>;

/** The zones of the person's days. `device` stands in for a place with no zone (Anywhere); without it that is this runtime's. */
export function zonesFor(places: PlaceMap, stays: Iterable<StayLike>, here: string, dayStart: string, device?: string): Zones {
  const list = [...stays], known = new Map<DayKey, string | undefined>();
  return {
    dayStart,
    zoneOfDay: k => {
      if (!known.has(k)) known.set(k, placeOfDay(k, list, here, id => zoneOfPlace(places, id)).timeZone ?? device);
      return known.get(k);
    },
  };
}

/** The zone a card's times are written in; undefined when they follow the person. */
export function cardZone(t: Zoned, places: PlaceMap, projects: Projects): string | undefined {
  const own = validZone(t.timeZone);
  if (own) return own;
  const where = whereOf(t, projects);
  return where === 'any' ? undefined : validZone(zoneOfPlace(places, where));
}

const HHMM = /^\d{1,2}:\d{2}$/;
const isTime = (v: unknown): v is string => typeof v === 'string' && HHMM.test(v);
/** The nearest days first; a zone can be 26 hours from another, so two days either side. */
const NEAR = [0, 1, -1, 2, -2];

/** A day and time on the clock of `zone`, as the person's day and clock. */
export function toLocal(day: DayKey, at: string, zone: string, z: Zones): DayTime {
  if (z.zoneOfDay(day) === zone) return { day, at };
  const instant = atOnDay(day, at.padStart(5, '0'), z.dayStart, zone);
  for (const n of NEAR) {
    const k = addDays(day, n), theirs = z.zoneOfDay(k);
    if (dayKey(new Date(instant), z.dayStart, theirs) === k) return { day: k, at: wallOf(instant, theirs) };
  }
  // Travelling west leaves hours that belong to no day (the old day has ended on its clock, the next has not begun): the start of the next.
  let k = addDays(day, -2);
  while (atOnDay(k, z.dayStart, z.dayStart, z.zoneOfDay(k)) <= instant) k = addDays(k, 1);
  return { day: k, at: z.dayStart };
}

/** The person's day and clock, as a day and time on the clock of `zone`. */
export function toOwn(day: DayKey, at: string, zone: string, z: Zones): DayTime {
  const theirs = z.zoneOfDay(day);
  if (theirs === zone) return { day, at };
  const instant = atOnDay(day, at.padStart(5, '0'), z.dayStart, theirs);
  return { day: dayKey(new Date(instant), z.dayStart, zone), at: wallOf(instant, zone) };
}

/** A card holds one day (`due`) for its appointment and its deadline's time: when the two fall on different days, the deadline stops at the edge of that day. */
function sameDay(x: DayTime, day: DayKey, dayStart: string): string {
  if (x.day === day) return x.at;
  if (x.day < day) return dayStart;
  const m = (Number(dayStart.slice(0, 2)) * 60 + Number(dayStart.slice(3)) + 1439) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

/**
 * A stored card with its day and times on the person's clock. The same object when nothing changes. A standing card keeps its time, as
 * the difference is not the same all year: its days are converted one by one (`occurrenceOn`, agenda.ts, calView.ts).
 */
export function localCard<T extends Task>(t: T, places: PlaceMap, projects: Projects, z: Zones): T {
  if (t.kind === 'event' || !(isTime(t.at) || isTime(t.dueAt))) return t;
  const zone = cardZone(t, places, projects);
  if (!zone) return t;
  if (t.template) return isTime(t.at) ? { ...t, [OWN]: { zone, due: null, at: t.at, dueAt: null } satisfies OwnTime } : t;
  if (!t.due) return t;
  const at = isTime(t.at) ? toLocal(t.due, t.at, zone, z) : null;
  const by = isTime(t.dueAt) ? toLocal(t.due, t.dueAt, zone, z) : null;
  const day = (at ?? by)!.day, dueAt = by && sameDay(by, day, z.dayStart);
  if (day === t.due && (!at || at.at === t.at) && (!by || dueAt === t.dueAt)) return t;
  return { ...t, due: day, ...(at ? { at: at.at } : {}), ...(by ? { dueAt } : {}), [OWN]: { zone, due: t.due, at: at ? t.at! : null, dueAt: by ? t.dueAt! : null } satisfies OwnTime };
}

/** Every card on the person's clock. The same map when none is on another. */
export function localCards<T extends Task>(tasks: ReadonlyMap<string, T>, places: PlaceMap, projects: Projects, z: Zones): Map<string, T> {
  let out: Map<string, T> | undefined;
  for (const [id, t] of tasks) {
    const x = localCard(t, places, projects, z);
    if (x !== t) (out ??= new Map(tasks)).set(id, x);
  }
  return out ?? (tasks as Map<string, T>);
}

/** The occurrence of a series at `at` on the clock of `zone` that falls on the person's day `k`: the day it is on its own calendar, and the person's clock. */
export function occurrenceOn(at: string, zone: string | undefined, k: DayKey, z: Zones): { source: DayKey; at: string } {
  if (zone) for (const n of NEAR) {
    const source = addDays(k, n), x = toLocal(source, at, zone, z);
    if (x.day === k) return { source, at: x.at };
  }
  return { source: k, at };
}

/**
 * A change to a card's day or times made on the person's clock (a drag, a day picked), as it is stored. `cur` is the card as it is read
 * (`localCard`): a new day keeps the hour the person sees, and the card's own day and hour follow.
 */
export function ownPatch(cur: Pick<Task, 'due' | 'at' | 'dueAt'>, p: Partial<Task>, zone: string | undefined, z: Zones): Partial<Task> {
  const due = 'due' in p ? p.due : cur.due, at = 'at' in p ? p.at : cur.at, dueAt = 'dueAt' in p ? p.dueAt : cur.dueAt;
  if (!zone || !due || !(isTime(at) || isTime(dueAt))) return p;
  const a = isTime(at) ? toOwn(due, at, zone, z) : null, b = isTime(dueAt) ? toOwn(due, dueAt, zone, z) : null;
  const day = (a ?? b)!.day;
  return { ...p, due: day, ...(a ? { at: a.at } : {}), ...(b ? { dueAt: sameDay(b, day, z.dayStart) } : {}) };
}

/**
 * What a write says of the card's zone. A one-off given a time while it is set to Anywhere keeps the zone the person is in that day, so
 * it stays at that moment when they travel; a card with a place reads its place's, and needs none of its own. A standing card and its
 * copies follow the person unless told otherwise. A zone given in the write is left alone. `cur` is the stored card, none for a new one.
 */
export function withZone(cur: Task | undefined, p: Partial<Task>, places: PlaceMap, projects: Projects, z: Zones): Partial<Task> {
  if ('timeZone' in p || !['at', 'dueAt', 'where', 'due', 'kind'].some(k => k in p)) return p;
  const next = { where: '', project: '', ...cur, ...p } as Task;
  const timed = (t: Partial<Task> | undefined) => !!t && (isTime(t.at) || isTime(t.dueAt));
  if (!timed(next)) return cur?.timeZone ? { ...p, timeZone: null } : p;
  const where = whereOf(next, projects), placed = where === 'any' ? undefined : validZone(zoneOfPlace(places, where));
  if (placed) return cur?.timeZone && 'where' in p && rootOf(places, whereOf(cur, projects)) !== rootOf(places, where) ? { ...p, timeZone: null } : p;
  if (next.template || next.from || next.kind === 'event' || !next.due || next.timeZone || (timed(cur) && cur?.due)) return p;
  const zone = z.zoneOfDay(next.due);
  // UTC is what a browser that hides its zone says: a guess, so nothing is kept.
  return zone && !/^(Etc\/)?(UTC|GMT)$/.test(zone) ? { ...p, timeZone: zone } : p;
}

/** A zone's short name: the card's place or the first place in that zone, else the zone's own city ("Europe/Paris" → Paris). */
export function zoneName(zone: string, places: ReadonlyMap<string, { name: string; timeZone?: string; parentId?: string | null; order?: number }>, where = 'any'): string {
  const at = where === 'any' ? undefined : places.get(rootOf(places, where));
  if (at?.timeZone === zone) return at.name;
  const same = [...places].filter(([id, p]) => p.timeZone === zone && rootOf(places, id) === id).sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0))[0];
  return same?.[1].name ?? zone.slice(zone.lastIndexOf('/') + 1).replace(/_/g, ' ');
}
