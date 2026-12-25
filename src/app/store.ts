// App state: IndexedDB is the source of truth; signals mirror it for the views.
// Every write goes through here, so it gets field clocks and respects read-only mode.
import { recordCause } from '../data/writeCauses';
import { signal, computed, batch, effect } from '@preact/signals';
import { liveQuery } from 'dexie';
import { ReussiteDb, getLocal, setLocal } from '../data/db';
import { create, patch, remove, fieldsOf, type Stored } from '../data/doc';
import { createClock, tick, type Clock } from '../data/hlc';
import { SCHEMA_VERSION, type UndoDoc, type Collection, type Day, type Project, type Session, type Task, type Place, type Decision, type Stay, type MemoryNote, type Exchange, type Address, type Person } from '../data/schema';
import { normAddress, normDay, normDecision, normExchange, normNote, normPerson } from '../data/normalize';
import { whereNow, zoneOfPlace } from '../domain/places';
import { localCards, zonesFor } from '../domain/cardZone';
import { deviceZone } from '../domain/zones';
import { parseSavedView, regionOf, resolveView, savedViewFor, type SavedView } from '../domain/view';
import { withDefaults, firstWritten, type Settings } from '../data/settings';
import { runMigrations } from '../data/migrations';
import { writeMerged, type Write } from '../data/syncstore';
import { lang, t } from '../i18n';
import { UndoLog, undoWrites } from '../ai/undo';

export type WithId<T> = T & { id: string };

export const db = new ReussiteDb();
let clock: Clock = createClock('pending');

/** The cards as they are stored, each on its own clock (`timeZone`, else its place's): what an edit or a change-set reads and writes. */
export const storedTasks = signal(new Map<string, WithId<Task>>());
export const sessions = signal(new Map<string, WithId<Session>>());
export const projects = signal(new Map<string, WithId<Project>>());
export const days = signal(new Map<string, WithId<Day>>());
export const decisions = signal(new Map<string, WithId<Decision>>());
export const places = signal(new Map<string, WithId<Place>>());
export const stays = signal(new Map<string, WithId<Stay>>());
export const memory = signal(new Map<string, WithId<MemoryNote>>());
export const exchanges = signal(new Map<string, WithId<Exchange>>());
export const addresses = signal(new Map<string, WithId<Address>>());
export const people = signal(new Map<string, WithId<Person>>());
export const settings = signal<Settings>(withDefaults(undefined));
export const ready = signal(false);
/** Data written by a newer version: look but don't touch, and ask to reload. */
export const readOnly = signal(false);
export const toastMsg = signal<string | null>(null);

const now = signal(Date.now());
/** This device's time zone; it can change while the app is open. */
const device = signal(deviceZone());
setInterval(() => { now.value = Date.now(); device.value = deviceZone(); }, 30_000);

/** Ticks every 30 seconds, so day changes and long timers are noticed. */
export const clockNow = now;

/**
 * Today, in the current place's time zone, and the current place: the stay that day belongs
 * to, else the place chosen by hand (brief §5, Places and stays).
 */
const where = computed(() => {
  void now.value;
  const s = settings.value;
  return whereNow(new Date(), s, id => zoneOfPlace(places.value, id), stays.value.values());
});
export const today = computed(() => where.value.today);
/** The place the person is in now: the planner and reminders follow it. */
export const here = computed(() => where.value.here);
export const currentStay = computed(() => where.value.stay);
export const hereZone = computed(() => zoneOfPlace(places.value, here.value));

/** The zones of the person's days (the place they are in each day, else this device's), for a card whose clock is another zone's. */
export const zones = computed(() => zonesFor(places.value, stays.value.values(), settings.value.here, settings.value.dayStart, device.value));
const localTasks = computed(() => localCards(storedTasks.value, places.value, projects.value, zones.value));
/**
 * The cards on the person's day and clock (src/domain/cardZone.ts): what every screen and rule reads. An appointment at 10:00 in France
 * is at 11:00 here while the person is in Cairo. Setting it sets the stored cards.
 */
export const tasks = {
  get value(): Map<string, WithId<Task>> { return localTasks.value; },
  set value(m: Map<string, WithId<Task>>) { storedTasks.value = m; },
  subscribe: (f: (m: Map<string, WithId<Task>>) => void) => localTasks.subscribe(f),
};

// What the lists look at (the place menu's View, src/domain/view.ts): a region, one of its areas, or everywhere. Kept on
// this device (not synced), so the app reopens on the same area; it is tied to the region of "here" it was chosen in.
const VIEW_KEY = 'reussite.placeview'; // not 'reussite.view': that is the tab last open (nav.ts)
function readSavedView(): SavedView | null { try { return parseSavedView(localStorage.getItem(VIEW_KEY)); } catch { return null; } }
function keepView(v: SavedView | null) {
  savedView.value = v;
  try { if (v) localStorage.setItem(VIEW_KEY, JSON.stringify(v)); else localStorage.removeItem(VIEW_KEY); } catch { /* no storage: the view lasts for the session */ }
}
const savedView = signal<SavedView | null>(readSavedView());
/** The view in force: the saved one while it holds, else the region of "here". */
export const pageView = computed(() => resolveView(places.value, here.value, savedView.value));
/** The place page being looked at (brief §5): Today, Matrix, Projects and Calendar follow it. */
export const pagePlace = computed(() => pageView.value.page);
/** The area inside that page the lists are narrowed to, if the view is an area. */
export const viewArea = computed(() => pageView.value.area);
/** Every place at once: the lists ignore where a step is. */
export const viewAll = computed(() => pageView.value.all);
/** The page being looked at is another region's than the one the person is in. */
export const viewingElsewhere = computed(() => pagePlace.value !== regionOf(places.value, here.value));
/** Choose the view: a place or area id, 'all', or null for the region of "here". */
export function setView(id: string | null) { keepView(savedViewFor(places.value, here.value, id)); }
// Moving to another region, by a stay or by "I'm here", sends the view back to that region, and what was saved for the old one is forgotten.
effect(() => {
  const s = savedView.value;
  if (ready.value && s && s.region !== regionOf(places.value, here.value)) keepView(null);
});

let toastTimer = 0;
export function toast(m: string) {
  toastMsg.value = m;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toastMsg.value = null), 3400);
}

const live = <T>(c: Collection) => (docs: Stored<Record<string, unknown>>[]) => {
  const m = new Map<string, WithId<T>>();
  for (const d of docs) {
    if (d._del) continue;
    const f = fieldsOf(d);
    const norm = c === 'decisions' ? normDecision : c === 'memory' ? normNote : c === 'exchanges' ? normExchange : c === 'days' ? normDay : c === 'addresses' ? normAddress : c === 'people' ? normPerson : null;
    m.set(d.id, { ...((norm ? norm(f) : f) as T), id: d.id });
  }
  return m;
};

export async function start(): Promise<void> {
  const m = await runMigrations(db);
  if (m.status === 'newer') readOnly.value = true;
  // The goals migration (schema 7) says once what it did.
  if (m.status === 'migrated' && m.goals) window.setTimeout(() => toast(t('goalsMigrated', { p: m.goals!.outcomes, s: m.goals!.steps })), 600);
  let node = await getLocal<string>(db, 'node');
  if (!node) {
    node = Math.random().toString(36).slice(2, 10);
    await setLocal(db, 'node', node);
  }
  clock = createClock(node);
  const subs: [Collection, (m: Map<string, never>) => void][] = [
    ['tasks', v => (storedTasks.value = v)],
    ['sessions', v => (sessions.value = v)],
    ['projects', v => (projects.value = v)],
    ['days', v => (days.value = v)],
    ['decisions', v => (decisions.value = v)],
    ['places', v => (places.value = v)],
    ['stays', v => (stays.value = v)],
    ['memory', v => (memory.value = v)],
    ['exchanges', v => (exchanges.value = v)],
    ['addresses', v => (addresses.value = v)],
    ['people', v => (people.value = v)],
  ];
  const first: Promise<void>[] = [];
  for (const [c, set] of subs) {
    first.push(new Promise(res => {
      liveQuery(() => db.table_(c).toArray()).subscribe({ next: docs => { set(live(c)(docs) as never); res(); }, error: e => console.error(e) });
    }));
  }
  first.push(new Promise(res => {
    liveQuery(() => db.meta.get('settings')).subscribe({
      next: d => { const s = withDefaults(d ? (fieldsOf(d) as Partial<Settings>) : undefined, d ? firstWritten(d._hlc) : undefined); batch(() => { settings.value = s; lang.value = s.language; }); res(); },
      error: e => console.error(e),
    });
  }));
  await Promise.all(first);
  ready.value = true;
}

function guard(): boolean {
  if (readOnly.value) return false;
  return true;
}

const afterWrites: (() => void)[] = [];
/** Called after every local write (not after merged ones): sync uses it to push soon, notifications to refresh the schedule. */
export const onLocalWrite = (f: () => void) => { afterWrites.push(f); };
const afterWrite = () => { for (const f of afterWrites) f(); };
/** This device's clock, for sync. */
export const getClock = () => clock;

export const newId = (p: string) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** Set while `recordWrites` runs: local writes are noted here (never merged ones; `putMerged` doesn't look). */
let recording: UndoLog | null = null;
let recordQueue: Promise<unknown> = Promise.resolve();

/**
 * Run `fn` (an applied change-set) and keep what its local writes replaced, as `UndoDoc` records for
 * `applyUndo` (src/ai/undo.ts). Only the writes made while `fn` runs are noted, so wrap just the apply,
 * never anything the person can do at the same time. Two runs never overlap. Forget in Memory must not
 * go through here: a record holds the text it replaced.
 */
export function recordWrites<T>(fn: () => Promise<T>): Promise<{ result: T; undo: UndoDoc[] }> {
  const run = async () => {
    const log = (recording = new UndoLog());
    try {
      const result = await fn();
      return { result, undo: log.docs };
    } finally {
      recording = null;
    }
  };
  const next = recordQueue.then(run, run);
  recordQueue = next.catch(() => undefined);
  return next;
}

/**
 * Put back what recorded writes replaced. A field changed since is left alone; something the change-set
 * created is tombstoned, except what is made again under the same id (a day: src/ai/undo.ts), which is emptied.
 * Returns how many documents were touched and how many fields were kept.
 */
export async function applyUndo(undo: UndoDoc[], at = Date.now()): Promise<{ restored: number; kept: number }> {
  const cur = new Map<string, Stored<Record<string, unknown>>>();
  for (const d of undo) {
    const doc = await db.table_(d.c).get(d.id);
    if (doc && !doc._del) cur.set(d.c + '/' + d.id, doc as Stored<Record<string, unknown>>);
  }
  // A step it made that has sessions logged since, or a project that has steps added since, stays.
  const made = new Set(undo.filter(d => d.created).map(d => d.c + '/' + d.id));
  const used = (c: Collection, id: string) =>
    c === 'tasks' ? [...sessions.value.values()].some(s => s.taskId === id && !made.has('sessions/' + s.id))
      : c === 'projects' ? [...tasks.value.values()].some(x => x.project === id && !made.has('tasks/' + x.id))
        // An address or a person a step made since feeds stays: taking it away would leave that step pointing at nothing.
        : c === 'addresses' ? [...tasks.value.values()].some(x => x.addressId === id && !made.has('tasks/' + x.id))
          : c === 'people' ? [...tasks.value.values()].some(x => x.personId === id && !made.has('tasks/' + x.id))
            : false;
  let restored = 0, kept = 0;
  for (const u of undoWrites(undo, (c, id) => cur.get(c + '/' + id), { now: at, used })) {
    if (u.remove) { await removeDoc(u.c, u.id, 'undo'); restored++; }
    if (u.patch) { await update(u.c, u.id, u.patch, 'undo'); restored++; }
    kept += (u.kept?.length ?? 0) + (u.inUse ? 1 : 0);
  }
  return { restored, kept };
}

/**
 * Create a document; returns its id. Every field gets the same fresh clock. A given id (a series' copy of a day) may already be taken by a
 * document another device made, received since the screen was drawn: what is there stays. Creating never writes over a live document.
 */
export async function createDoc<T extends object>(c: Collection, fields: T, id = newId(c[0]!), cause = 'createDoc'): Promise<string> {
  if (!guard()) return id;
  const table = db.table_(c);
  const doc = await db.transaction('rw', table, db.local, async () => {
    const cur = await table.get(id);
    if (cur && !cur._del) return null;
    const next = create(id, fields, SCHEMA_VERSION, tick(clock));
    await table.put(next as never);
    await recordCause(db, c, cur, next as never, cause);
    return next;
  });
  if (doc) { recording?.created(c, id, doc as never); afterWrite(); }
  return id;
}

export async function update<T extends object>(c: Collection, id: string, changes: Partial<T>, cause = 'update'): Promise<void> {
  if (!guard()) return;
  try {
    let was: unknown, now: unknown;
    await db.transaction('rw', db.table_(c), db.local, async () => {
      const cur = await db.table_(c).get(id);
      if (!cur) throw new Error('missing ' + c + '/' + id);
      const next = patch(cur, changes as Record<string, unknown>, clock, SCHEMA_VERSION);
      await db.table_(c).put(next);
      await recordCause(db, c, cur, next, cause);
      was = cur; now = next;
    });
    recording?.updated(c, id, was as never, now as never, Object.keys(changes));
    afterWrite();
  } catch (e) {
    console.error(e);
    toast(t('saveFailed'));
  }
}

/**
 * Write `fields` on a document whose id is known beforehand (a day, the settings), making it with `fresh` too if this is its first write.
 * The read and the write are one transaction: of two first writes at once, the second adds to the first instead of replacing it. Only what
 * was said is written. A default nobody chose would carry a fresh clock, and beat the same field set earlier on another device.
 */
export async function upsert<T extends object>(c: Collection, id: string, fields: Partial<T>, cause = 'upsert', fresh: Partial<T> = {}): Promise<void> {
  if (!guard()) return;
  const table = db.table_(c);
  try {
    const { was, now } = await db.transaction('rw', table, db.local, async () => {
      const cur = await table.get(id);
      const was = cur && !cur._del ? cur : undefined;
      const now = was ? patch(was, fields as Record<string, unknown>, clock, SCHEMA_VERSION) : create(id, { ...fresh, ...fields }, SCHEMA_VERSION, tick(clock));
      await table.put(now as never);
      await recordCause(db, c, cur, now as never, cause);
      return { was, now };
    });
    if (was) recording?.updated(c, id, was as never, now as never, Object.keys(fields));
    else recording?.created(c, id, now as never);
    afterWrite();
  } catch (e) {
    console.error(e);
    toast(t('saveFailed'));
  }
}

export async function removeDoc(c: Collection, id: string, cause = 'removeDoc'): Promise<void> {
  if (!guard()) return;
  const table = db.table_(c);
  const removed = await db.transaction('rw', table, db.local, async () => {
    const cur = await table.get(id);
    if (!cur) return false;
    const next = remove(cur, clock);
    await table.put(next);
    await recordCause(db, c, cur, next, cause);
    return true;
  });
  if (removed) { recording?.removed(c, id); afterWrite(); }
}

/**
 * Documents received from another device, already merged and carrying their own clocks: put
 * as they are (sync's only way in, invariant 4). Throws in read-only mode, so a sync round
 * stops without marking what it pulled as applied.
 */
export async function putMerged(writes: Write[]): Promise<void> {
  if (readOnly.value) throw new Error('read-only');
  await writeMerged(db, writes);
}

export const saveSettings = (changes: Partial<Settings>, cause = 'saveSettings') => upsert<Settings>('meta', 'settings', changes, cause);
