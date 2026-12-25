// Read-side rules on plain data, shared by the app (src/app/model.ts wraps them over its signals)
// and by the connector in the relay Worker, which has no signals. Pure: nothing here reads a store.
import type { Day, Decision, MemoryNote, Place, Project, Session, Stay, Task } from '../data/schema';
import type { Point } from './estimates';
import { SOURCE_WEIGHT } from './estimates';
import { addDays, type DayKey } from './dates';
import { quadrant, type Quadrant } from './tasks';
import { onPage, type PlaceMap } from './places';
import { readSlot } from './slots';
import { ownOf } from './zone';

type WithId<T> = T & { id: string };
export type TaskW = WithId<Task>;

/** Everything the rules below look at. A Map of live documents (no tombstones) per collection. */
export interface Data {
  today: DayKey;
  tasks: ReadonlyMap<string, TaskW>;
  sessions: ReadonlyMap<string, WithId<Session>>;
  projects: ReadonlyMap<string, WithId<Project>>;
  days: ReadonlyMap<string, WithId<Day>>;
  decisions: ReadonlyMap<string, WithId<Decision>>;
  places: ReadonlyMap<string, WithId<Place>>;
  stays: ReadonlyMap<string, WithId<Stay>>;
  /** Memory notes, private ones too (the connector's names for `memory.*` changes; only built when asked for). */
  memory: ReadonlyMap<string, WithId<MemoryNote>>;
}

export const listOf = (a: unknown): string[] => (a == null || a === '' ? [] : Array.isArray(a) ? a.map(String) : [String(a)]);

export const whereOf = (t: Pick<Task, 'where' | 'project'>, projects: ReadonlyMap<string, Pick<Project, 'where'>>): string => t.where || projects.get(t.project)?.where || 'any';
/**
 * On a place's page: its own steps plus everything marked Anywhere. With `places`, an area counts as its
 * parent place (a step set to Heliopolis is on Cairo's page, and the other way round).
 */
export const inPlace = (t: Pick<Task, 'where' | 'project'>, place: string, projects: ReadonlyMap<string, Pick<Project, 'where'>>, places?: PlaceMap) => {
  const w = whereOf(t, projects);
  return places ? onPage(places, w, place) : w === 'any' || w === place;
};
/** Something the person waits for, not a step to do (schema 6): dormant until it happens, and kept out of every list of work. */
export const isEvent = (t: Pick<Task, 'kind'> | undefined): boolean => t?.kind === 'event';
/** An open work step: not a standing obligation, not a fixed commitment, not an event the person waits for. */
export const isOpen = <T extends Pick<Task, 'status' | 'template' | 'fixed'> & Partial<Pick<Task, 'kind'>>>(t: T | undefined): t is T => !!t && t.status === 'open' && !t.template && !t.fixed && t.kind !== 'event';
/** A standing obligation, daily ones above all, or a copy of one placed on a day (choir, a walk, seeing someone): it has a time, not a quadrant. */
export const isObligation = (t: Pick<Task, 'template' | 'from'>, tasks: ReadonlyMap<string, Pick<Task, 'template'>>): boolean => !!t.template || (!!t.from && !!tasks.get(t.from)?.template);
export const quadOf = (t: Pick<Task, 'urgent' | 'important'>): Quadrant => quadrant(t);

export const waitingOn = (t: Pick<Task, 'after'>, tasks: ReadonlyMap<string, TaskW>): TaskW[] =>
  listOf(t.after).map(id => tasks.get(id)).filter((x): x is TaskW => !!x && x.status !== 'done' && x.status !== 'dropped');
export const blocked = (t: Pick<Task, 'after'>, tasks: ReadonlyMap<string, TaskW>) => waitingOn(t, tasks).length > 0;

export const byOrder = (a: { order?: number }, b: { order?: number }) => (a.order || 0) - (b.order || 0);
export function byPriority(a: TaskW, b: TaskW, d: Pick<Data, 'projects'>): number {
  const qa = quadOf(a), qb = quadOf(b);
  if (qa !== qb) return qa - qb;
  const da = a.due || '9999', db = b.due || '9999';
  if (da !== db) return da < db ? -1 : 1;
  const pa = d.projects.get(a.project)?.order || 0, pb = d.projects.get(b.project)?.order || 0;
  if (pa !== pb) return pa - pb;
  return byOrder(a, b);
}

export const rawPlan = (days: ReadonlyMap<string, Pick<Day, 'plan'>>, k: DayKey): string[] => (Array.isArray(days.get(k)?.plan) ? [...days.get(k)!.plan] : []);
const onPlan = (days: ReadonlyMap<string, Pick<Day, 'plan'>>, k: DayKey, id: string) => { const p = days.get(k)?.plan; return Array.isArray(p) && p.includes(id); };
const latest = new WeakMap<object, Map<string, DayKey>>();
/** For each step on some day's list, the latest day whose list holds it; built once per days map. */
function latestPlanDay(days: ReadonlyMap<string, Pick<Day, 'plan'>>): Map<string, DayKey> {
  let m = latest.get(days);
  if (m) return m;
  m = new Map();
  for (const [k, d] of days) if (Array.isArray(d.plan)) for (const id of d.plan) { const c = m.get(id); if (!c || k > c) m.set(id, k); }
  latest.set(days, m);
  return m;
}
/**
 * A card is on one day's list at most. Lists written before that rule may hold it on several days; the one that
 * owns it is the day it was done on, when that day's list holds it, else the latest day whose list holds it.
 * Undefined when no list holds it.
 */
export function ownerDay(d: Pick<Data, 'days' | 'tasks'>, id: string): DayKey | undefined {
  const t = d.tasks.get(id);
  if (t?.status === 'done' && t.doneDay && onPlan(d.days, t.doneDay, id)) return t.doneDay;
  return latestPlanDay(d.days).get(id);
}
/** The other days whose lists hold `ids` once they are on `k`'s: each with its list without them (a card is on one list). */
export function releaseFrom(days: Iterable<[string, Pick<Day, 'plan'>]>, k: DayKey, ids: Iterable<string>): [DayKey, string[]][] {
  const take = new Set(ids);
  if (!take.size) return [];
  const out: [DayKey, string[]][] = [];
  for (const [k2, d] of days) if (k2 !== k && Array.isArray(d.plan) && d.plan.some(x => take.has(x))) out.push([k2, d.plan.filter(x => !take.has(x))]);
  return out;
}
/** Each step in a chain to its chain's id (its head's): `ChainIndex.of` in src/domain/chains.ts, which imports this file. */
export interface ChainHeads { of: ReadonlyMap<string, string> }
/**
 * A day's list without steps that no longer exist or were dropped, or that another day's list owns. With `chains`, it is the
 * day's hand as cards: a chain is one card (DECISIONS 2026-10-23), so a step that waits in a chain stands for its chain and the
 * head takes its place, once, where the first of its steps is. A head that is something waited for, or that another day's list
 * holds, is not brought in; the waiting step is left as it is. Without this a list that held a waiting step and not its head
 * showed the chain on no screen but the suit pile (27 Nov 2026).
 */
export function planOf(d: Pick<Data, 'days' | 'tasks'>, k: DayKey, chains?: ChainHeads): string[] {
  const own = rawPlan(d.days, k).filter(id => d.tasks.has(id) && d.tasks.get(id)!.status !== 'dropped' && !isEvent(d.tasks.get(id)) && ownerDay(d, id) === k);
  if (!chains?.of.size) return own;
  const out: string[] = [], seen = new Set<string>();
  for (const id of own) {
    const h = chains.of.get(id);
    const head = h && h !== id && d.tasks.has(h) && !isEvent(d.tasks.get(h)) && (ownerDay(d, h) ?? k) === k ? h : id;
    if (!seen.has(head)) { seen.add(head); out.push(head); }
  }
  return out;
}

/** Fixed-time items on a day: commitments and timed steps due that day, and timed steps on its
 *  list with no due date (copies of timed standing items saved before they were given one). */
export const fixedOn = (d: Pick<Data, 'days' | 'tasks'>, k: DayKey): TaskW[] => {
  return [...d.tasks.values()].filter(t => t.at && (t.due === k || (!t.due && ownerDay(d, t.id) === k)) && t.status !== 'dropped' && !t.template && !isEvent(t))
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
};

/** A day's cards: its list, with each of its fixed-time items that is not on it yet slotted in before the
 *  first timed card that comes later (else at the end). The calendar shows the timed ones; this is the same
 *  set of steps as a list, so a change to one is a change to the other. */
export const dayCards = (d: Pick<Data, 'days' | 'tasks'>, k: DayKey, chains?: ChainHeads): string[] => {
  const out = planOf(d, k, chains);
  const on = new Set(out);
  for (const f of fixedOn(d, k)) {
    if (on.has(f.id)) continue;
    const i = out.findIndex(id => { const at = d.tasks.get(id)?.at; return !!at && at > f.at!; });
    out.splice(i < 0 ? out.length : i, 0, f.id);
    on.add(f.id);
  }
  return out;
};

/** A list's cards with the done ones set apart: the open ones in their order, then the done ones in theirs (one "N done" fold under every list). */
export function splitDone(ids: readonly string[], isDone: (id: string) => boolean): { open: string[]; done: string[] } {
  const open: string[] = [], done: string[] = [];
  for (const id of ids) (isDone(id) ? done : open).push(id);
  return { open, done };
}

/** Steps on yesterday's list still open and not on `k`'s list; one slotted for a later day has its day and is not carried. */
export const yesterdayOpen = (d: Pick<Data, 'days' | 'tasks'>, k: DayKey, prev: DayKey) => {
  const plan = rawPlan(d.days, k);
  return rawPlan(d.days, prev).filter(id => isOpen(d.tasks.get(id)) && !plan.includes(id) && ownerDay(d, id) === prev && !((readSlot(d.tasks.get(id)!.slot)?.day ?? '') > k));
};

/**
 * The cards Home's box put in the hand of a day before yesterday (`typed`: `fromTheBox`, hands.ts), still open and in no later hand, each with that
 * day, the oldest first. A day said on Home was a deadline until 25 December 2026, in sight until it was answered. A hand is only asked about the
 * next day, so without this a day away from the app would lose the card.
 */
export const typedOpen = (d: Pick<Data, 'days' | 'tasks'>, k: DayKey, typed: ReadonlyMap<DayKey, ReadonlySet<string>>): { id: string; day: DayKey }[] =>
  [...typed].filter(([day]) => day < addDays(k, -1)).sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([day, ids]) => yesterdayOpen(d, k, day).filter(id => ids.has(id)).map(id => ({ id, day })));

/** Decisions whose check date has come. */
export const decisionsToCheck = (decisions: Iterable<WithId<Decision>>, k: DayKey) => [...decisions].filter(d => d.status === 'decided' && d.reviewOn && d.reviewOn <= k);

/** Data points for personal estimates: done steps with a frozen estimate and recorded time. */
export function estPointsOf(tasks: Iterable<TaskW>, sessions: Iterable<Pick<Session, 'taskId' | 'm' | 'source'>>): (Point & { id: string; title: string })[] {
  const by = new Map<string, { m: number; wm: number }>();
  for (const s of sessions) {
    const m = Number(s.m) || 0;
    if (m <= 0) continue;
    const cur = by.get(s.taskId) ?? { m: 0, wm: 0 };
    cur.m += m;
    cur.wm += m * (SOURCE_WEIGHT[s.source as keyof typeof SOURCE_WEIGHT] ?? 0.5);
    by.set(s.taskId, cur);
  }
  const out: (Point & { id: string; title: string })[] = [];
  for (const t of tasks) {
    const x = by.get(t.id);
    const est0 = t.est0 ?? null;
    if (t.status !== 'done' || !x || !est0 || !t.doneDay || isEvent(t)) continue;
    out.push({ id: t.id, title: t.title, est0, real: x.m, w0: x.wm / x.m, doneDay: t.doneDay, app: t.app ?? null, project: t.project, suit: t.suit, by: t.estBy ?? 'me' });
  }
  return out;
}

// ---------- compact lines (what an AI is given) ----------
const one = (s: string) => s.replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
export const oneLine = one;

export const projName = (projects: ReadonlyMap<string, Pick<Project, 'name'>>, id: string) => (id === 'inbox' ? 'Inbox' : projects.get(id)?.name ?? id);

/**
 * `id | title | Q1 | due | est | project`, as v1 sent them. Something the person waits for (an event, schema 6) says so
 * after its title, with its check date, and has no quadrant, due date or estimate: it is not a step to do or to schedule.
 */
export function stepLine(t: Pick<TaskW, 'id' | 'title' | 'project' | 'due' | 'est' | 'status' | 'urgent' | 'important'> & Partial<Pick<TaskW, 'kind' | 'nudge' | 'dueAt'>>, d: Pick<Data, 'projects'>, chain?: { after: number; due: string | null } | 'waiting'): string {
  const event = t.kind === 'event';
  const done = t.status === 'done' ? (event ? ' (happened)' : ' (played)') : t.status === 'dropped' ? ' (dropped)' : '';
  // The head of a chain says how many steps wait after it and the earliest due date in the chain.
  const note = chain === 'waiting' ? ' (waiting)' : chain ? ` (+${chain.after} after${chain.due ? ', chain due ' + chain.due : ''})` : '';
  const wait = event && t.status === 'open' ? ` [waiting for${t.nudge ? ', check ' + t.nudge : ''}]` : '';
  // A time kept on another zone's clock: the day and time shown are the person's, and what is stored (what a change writes) is said beside them.
  const own = ownOf(t), kept = own?.due ? ` (its own clock: ${[own.due, own.at ? 'at ' + own.at : '', own.dueAt ? 'dueAt ' + own.dueAt : '', own.zone].filter(Boolean).join(' ')})` : '';
  return [t.id, one(t.title) + wait + done + note, event ? '-' : 'Q' + quadOf(t), (t.due ? t.due + (t.dueAt ? ' ' + t.dueAt : '') + kept : '-'), t.est ? t.est + 'm' : '-', one(projName(d.projects, t.project))].join(' | ');
}
export const STEP_HEADER = 'Cards (id | title | quadrant: Q1 now, Q2 protect, Q3 quick, Q4 later | due | estimate | project):';

/** A decision as compact lines: problem, options with their columns, and the choice. */
export function decisionLines(d: WithId<Decision>): string {
  const L = [`Decision ${d.id}: ${one(d.title)} (${d.status})`];
  for (const [k, v] of Object.entries(d.problem)) if (v) L.push(`problem.${k}: ${one(v)}`);
  for (const o of d.options) {
    L.push(`option "${one(o.name)}"${o.screened ? ' (screened out: ' + one(o.screened) + ')' : ''}`);
    for (const c of ['pros', 'cons', 'prosNot', 'consNot'] as const) if (o[c].length) L.push(`  ${c}: ${o[c].map(i => one(i.text)).join('; ')}`);
  }
  if (d.chosen) L.push(`chosen: ${one(d.chosen)}; why: ${one(d.why)}; falsifier: ${one(d.falsifier)}; check on ${d.reviewOn ?? '-'}`);
  return L.join('\n');
}
