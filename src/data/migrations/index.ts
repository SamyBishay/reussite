// Ordered migrations (brief §11). Each one takes the data written at version n-1 and
// returns it at version n. They run on load, before any write, after a local backup.
// A migration never drops a field it doesn't recognise.
import { COLLECTIONS, SCHEMA_VERSION } from '../schema';
import { type ReussiteDb, dumpAll, getLocal, setLocal } from '../db';
import { ZERO, after } from '../hlc';
import { recordCause } from '../writeCauses';
import type { StoredDoc } from '../../sync/protocol';
import { normDecision } from '../normalize';
import { goalFieldsFor } from '../../domain/goal';

export type Data = Record<string, Record<string, unknown>[]>;
export type Migration = (data: Data) => Data;

type Doc = Record<string, unknown> & { _hlc?: Record<string, string> };
const META = new Set(['id', '_v', '_hlc', '_del']);

/**
 * Replace a stored document's fields with `next`, keeping its bookkeeping. A changed field
 * keeps its clock; a new field gets the oldest clock, so it never wins over a real edit.
 */
function rewrite(doc: Doc, next: Record<string, unknown>, v: number): Doc {
  const out: Doc = { ...doc, _v: v, _hlc: { ...(doc._hlc ?? {}) } };
  for (const [k, val] of Object.entries(next)) {
    if (META.has(k)) continue;
    if (JSON.stringify(doc[k]) === JSON.stringify(val)) continue;
    if (!(k in doc)) out._hlc![k] = ZERO;
    out[k] = val;
  }
  return out;
}

/** 1 → 2 (phase 1): decisions get the structured shape: problem fields, option ids, items as objects, a status. */
const v2: Migration = data => ({
  ...data,
  decisions: (data.decisions ?? []).map(d => {
    const { id: _id, _v, _hlc, _del, ...fields } = d as Doc;
    return rewrite(d as Doc, normDecision(fields) as unknown as Record<string, unknown>, 2);
  }),
});

/**
 * 2 → 3 (phase 2b): the `memory` and `exchanges` collections arrive. Nothing stored changes: the
 * new collections start empty, and the bump is what keeps a device on schema 2 from reading a
 * schema 3 batch (it goes read-only instead of skipping the notes).
 */
const v3: Migration = data => data;

/**
 * 3 → 4 (phase 4): the `addresses` and `people` collections arrive, and steps may carry `addressId`,
 * `personId` and `offer`, all optional. Nothing stored changes; the bump keeps a device on schema 3 from
 * reading a schema 4 batch (it goes read-only instead of skipping addresses and people it doesn't know).
 */
const v4: Migration = data => data;

/**
 * 4 → 5 (phase 4b): steps may carry a `label` (a short name for calendars), places a `parentId` (an area of a
 * place) and days `areas` (half days spent in an area), all optional and none stored for what exists. The one
 * change to stored data: a standing obligation (`template`) has no quadrant, so its `urgent` and `important`
 * are cleared. Every device makes the same change by itself, so the field gets the clock right after its old
 * one (`after`): the same on every device, newer than the value it replaces wherever that is found (a copy
 * that has not migrated yet loses to it), and older than any edit made since. A field that is already off,
 * a document with no such field and every field not named here are left as they are.
 */
const v5: Migration = data => ({
  ...data,
  tasks: (data.tasks ?? []).map(t => {
    const d = t as Doc;
    if (d.template !== true) return t;
    const on = (['urgent', 'important'] as const).filter(k => d[k] === true);
    if (!on.length) return t;
    const out: Doc = { ...d, _v: 5, _hlc: { ...(d._hlc ?? {}) } };
    for (const k of on) { out[k] = false; out._hlc![k] = after(d._hlc?.[k]); }
    return out;
  }),
});

/**
 * 5 → 6 (event steps): a step may be `kind: 'event'` (something the person waits for, dormant until it happens) and carry a
 * `nudge` day, both optional. Nothing stored changes: a step written before reads as a task. The bump keeps a device on
 * schema 5 from reading a schema 6 batch (it goes read-only instead of showing an event as a step it can plan).
 */
const v6: Migration = data => data;

/**
 * 6 → 7 (SMART goals v2): additive, and undone by ignoring the new fields. A project gets an `outcome` (its `goal` copied, the
 * `goal` itself untouched; null when it has none), `measure: { kind: 'none' }` (no bar until the person picks one) and a `start`
 * (the day it was made; null when it has no creation date). A step gets `advances: null` (not said yet: it moves no bar). `smart`,
 * `goalBy`, `smartBy` and every other field stay as they are. Every new field takes the oldest clock (`rewrite`), so it never wins
 * over a real edit, and a document that already carries one (a device that migrated first, or a newer app) keeps it. Deleted
 * documents are left alone. What it did is counted by `goalsReport`.
 */
const v7: Migration = data => ({
  ...data,
  projects: (data.projects ?? []).map(p => {
    const d = p as Doc;
    if (d._del) return p;
    const f = goalFieldsFor(d);
    const next: Record<string, unknown> = {};
    if (!('outcome' in d)) next.outcome = f.outcome;
    if (!('measure' in d)) next.measure = f.measure;
    if (!('start' in d)) next.start = f.start;
    return rewrite(d, next, 7);
  }),
  tasks: (data.tasks ?? []).map(t => {
    const d = t as Doc;
    if (d._del) return t;
    return rewrite(d, 'advances' in d ? {} : { advances: null }, 7);
  }),
});

/**
 * 7 → 8 (an end date for standing items): a standing step may carry `until`, the last day it comes, optional, and none stored for what
 * exists (no end). Nothing stored changes; the bump keeps a device on schema 7 from reading a schema 8 batch (it goes read-only
 * instead of dropping the end date, or placing a series after the day it was told to stop).
 */
const v8: Migration = data => data;

/**
 * 8 → 9 (deadlines, events and slots apart): a step may carry `dueAt` (the time of its deadline), `slot` (work time set aside, a day,
 * a start and a length) and `slotLog` (where the slot has been), all optional. Nothing stored changes: a step written before reads as
 * having none, and an `at` already stored stays an event. The bump keeps a device on schema 8 from reading a schema 9 batch (it goes
 * read-only instead of dropping a slot or showing a deadline's time as nothing).
 */
const v9: Migration = data => data;

/**
 * 9 → 10 (missed appointments): a dropped step may carry `missed: true`, an appointment whose time passed without it (Missed, then New
 * time or Remove). Nothing stored changes. The bump keeps a device on schema 9 from reading a missed card as dropped by choice.
 */
const v10: Migration = data => data;

/**
 * 10 → 11 (Start here by hand): a day may carry `pick` (the card played or picked) and `later` (those passed with Not now). Nothing
 * stored changes. The bump keeps a device on schema 10 from reading a schema 11 batch and showing another card as Start here.
 */
const v11: Migration = data => data;

/**
 * 11 → 12 (a card's own time zone): a card may carry `timeZone`, the zone its `at`, `dueAt` and `due` are read in. None is stored for
 * what exists: a card with a place is read on its place's clock, one set to Anywhere follows the person as before (which zone it was
 * meant in is not known, so none is guessed). Nothing stored changes. The bump keeps a device on schema 11 from reading a schema 12
 * batch and showing an appointment at the wrong hour.
 */
const v12: Migration = data => data;

/** What the 6 → 7 migration did: projects given an outcome (they had a goal to copy), and steps given `advances`. */
export interface GoalsReport { outcomes: number; steps: number }
export function goalsReport(before: Data, after: Data): GoalsReport {
  let outcomes = 0, steps = 0;
  const was = new Map((before.projects ?? []).map(p => [p.id as string, p]));
  for (const p of after.projects ?? []) {
    const b = was.get(p.id as string);
    if (!(p as Doc)._del && b && !('outcome' in b) && typeof p.outcome === 'string' && p.outcome) outcomes++;
  }
  const wasT = new Map((before.tasks ?? []).map(t => [t.id as string, t]));
  for (const t of after.tasks ?? []) {
    const b = wasT.get(t.id as string);
    if (!(t as Doc)._del && b && !('advances' in b) && 'advances' in t) steps++;
  }
  return { outcomes, steps };
}

/** migrations[i] upgrades from version i+1 to version i+2. Version 1 is the first v2 schema. */
export const MIGRATIONS: Migration[] = [v2, v3, v4, v5, v6, v7, v8, v9, v10, v11, v12];

export function migrateData(data: Data, from: number, to = SCHEMA_VERSION, list = MIGRATIONS): Data {
  let out = data;
  for (let v = from; v < to; v++) {
    const m = list[v - 1];
    if (!m) throw new Error('Missing migration from schema ' + v + ' to ' + (v + 1));
    out = m(out);
  }
  return out;
}

/**
 * Documents received from another device that wrote an older schema, brought up to the current
 * one with the same migrations. They are partial (only the changed fields), so fields that the
 * migration would add as defaults are left out: a default can't tell "unset" from "reset", and
 * readers fill defaults anyway (normDecision). Fields that are present are converted and keep
 * their clocks (a field a migration changed on its own takes the clock the migration gave it). Newer or current documents pass through.
 */
export function upgradeEntries<E extends { c: string; d: { _v: number } }>(entries: readonly E[], list = MIGRATIONS, to = SCHEMA_VERSION): E[] {
  return entries.map(e => {
    const from = e.d?._v;
    if (typeof from !== 'number' || from >= to || from < 1) return e;
    const src = e.d as unknown as Doc;
    const up = migrateData({ [e.c]: [src] }, from, to, list)[e.c]?.[0] as Doc | undefined;
    if (!up) return e;
    const d: Doc = { id: src.id, _v: to, _hlc: {} };
    for (const k of Object.keys(src)) if (!META.has(k)) { d[k] = up[k]; const h = src._hlc?.[k] !== undefined ? up._hlc?.[k] ?? src._hlc[k] : undefined; if (h !== undefined) d._hlc![k] = h; }
    if (src._del !== undefined) d._del = src._del;
    return { ...e, d: d as unknown as E['d'] };
  });
}

export type MigrateResult = { status: 'current' } | { status: 'migrated'; from: number; goals?: GoalsReport } | { status: 'newer'; found: number };

/**
 * Bring the local database up to SCHEMA_VERSION. If the data was written by a newer
 * version, return 'newer': the app must stay read-only and ask to reload.
 */
export async function runMigrations(db: ReussiteDb, list = MIGRATIONS, target = SCHEMA_VERSION): Promise<MigrateResult> {
  const found = (await getLocal<number>(db, 'schema')) ?? target;
  if (found > target) return { status: 'newer', found };
  if (found === target) {
    await setLocal(db, 'schema', target);
    return { status: 'current' };
  }
  const before = await dumpAll(db, COLLECTIONS);
  await db.backups.add({ at: new Date().toISOString(), reason: 'before migration ' + found + '→' + target, schema: found, data: before });
  const after = migrateData(before as Data, found, target, list);
  await db.transaction('rw', [db.local, ...COLLECTIONS.map(c => db.table_(c))], async () => {
    for (const c of COLLECTIONS) {
      const previous = new Map((before[c] as StoredDoc[]).map(d => [d.id, d]));
      const docs = (after[c] ?? []) as StoredDoc[];
      await db.table_(c).clear();
      await db.table_(c).bulkPut(docs);
      for (const d of docs) await recordCause(db, c, previous.get(d.id), d, 'migration');
    }
    await setLocal(db, 'schema', target);
  });
  // The goals migration (schema 7) says what it did; the app shows it once and Settings keeps it.
  if (found < 7 && target >= 7) {
    const goals = goalsReport(before as Data, after);
    await setLocal(db, 'goalsReport', { at: new Date().toISOString(), from: found, ...goals });
    return { status: 'migrated', from: found, goals };
  }
  return { status: 'migrated', from: found };
}
