// The connector's Writer for change-sets: the same job as the app's (src/ai/writer.ts), producing
// stored documents instead of calling store.ts. What each write means lives in src/domain/effects.ts,
// shared with the app, so a step ticked done here is exactly a step ticked done by hand.
import type { Writer } from '../../../src/ai/apply';
import type { Collection, Day, Place, Project, Session, Stay, Task } from '../../../src/data/schema';
import { dueRulePatches, finishEffects, newTaskFields, nextOccurrence, projectCompletes } from '../../../src/domain/effects';
import { seenAfter } from '../../../src/domain/offers';
import { releaseFrom } from '../../../src/domain/lists';
import { settleHands } from '../../../src/domain/hands';
import { writeSlot } from '../../../src/domain/slots';
import { withZone } from '../../../src/domain/cardZone';
import { copyId, openCopiesOn, skippedCopy } from '../../../src/domain/standing';
import type { Edits } from './space';
import type { View } from './view';

/** Same shape as the app's ids: a letter, the time in base 36, a few random characters. */
export const newId = (prefix: string) => prefix + Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(3)), b => (b % 36).toString(36)).join('');

type TaskDoc = Task & { id: string };

export interface Made { collection: Collection; id: string }

export function docWriter(e: Edits, view: View, now: () => Date = () => new Date()): Writer & { made: Made[] } {
  const made: Made[] = [];
  const today = view.today;
  const liveTasks = (): Iterable<TaskDoc> => e.live('tasks') as unknown as Iterable<TaskDoc>;
  const task = (id: string) => e.get('tasks', id) as unknown as TaskDoc | undefined;
  const create = (c: Collection, fields: object, id = newId(c[0]!)) => { e.createDoc(c, id, fields); made.push({ collection: c, id }); return id; };
  // A step that joins a day's list leaves any other day's (a card is on one list), as in the app's dayPatch.
  const dayPatch = (k: string, p: Partial<Day>) => {
    if (Array.isArray(p.plan)) {
      const cur = e.get('days', k)?.plan, had = new Set(Array.isArray(cur) ? (cur as string[]) : []);
      const others = [...e.live('days')].map(d => [d.id, d as unknown as Day] as [string, Day]);
      for (const [k2, plan] of releaseFrom(others, k, p.plan.filter(id => !had.has(id)))) e.update('days', k2, { plan });
    }
    if (e.get('days', k)) e.update('days', k, p);
    else create('days', { date: k, plan: [], launches: [], first: null, checkin: null, closed: null, summary: null, ...p }, k);
  };
  /** Steps of the project already done and held only by the cold part (not loaded): enough of them to count as "two or more". */
  const coldDone = (pid: string): TaskDoc[] =>
    Array.from({ length: Math.min(view.cold?.x.done[pid] ?? 0, 2) }, () => ({ project: pid, template: false, status: 'done' }) as unknown as TaskDoc);
  const projectsNow = () => new Map([...e.live('projects')].map(p => [p.id, p as unknown as Project & { id: string }]));

  /** A one-off given a time keeps the zone it was given in, as in the app (`withZone`). A place made in this same change-set is known by the time the card is. */
  const zoned = (cur: TaskDoc | undefined, p: Partial<Task>, projects: ReturnType<typeof projectsNow>) =>
    withZone(cur, p, new Map([...e.live('places')].map(x => [x.id, x as unknown as Place])), projects, view.zones);

  const w: Writer & { made: Made[] } = {
    made,
    async createTask(f) {
      const { title, suit, project, ...extra } = f;
      const t = now();
      const projects = projectsNow();
      return create('tasks', zoned(undefined, newTaskFields(title, suit ?? null, project ?? null, extra, projects, t.toISOString(), t.getTime()), projects));
    },
    async create(c, fields) { return create(c, fields); },
    async update(c, id, patch) { e.update(c, id, c === 'tasks' ? zoned(task(id), patch as Partial<Task>, projectsNow()) as Record<string, unknown> : patch); },
    async finish(id, day) {
      const tk = task(id);
      if (!tk || tk.status !== 'open') return;
      const t = now();
      const { patch, session } = finishEffects(tk, { today, day, nowIso: t.toISOString(), nowMs: t.getTime() });
      if (session) create('sessions', { taskId: id, d: session.d, m: session.m, why: session.why, at: t.toISOString(), source: session.source } satisfies Session);
      e.update('tasks', id, patch);
      // A step that feeds a person sets their last seen, as ticking it by hand does. Nothing of the person is read out.
      const who = tk.personId ? e.get('people', tk.personId) : undefined;
      if (who) { const seen = seenAfter(typeof who.lastSeen === 'string' ? who.lastSeen : null, day); if (seen !== who.lastSeen) e.update('people', who.id, { lastSeen: seen }); }
      if (tk.repeat) {
        const next = nextOccurrence(tk, day, liveTasks());
        if (next && 'fields' in next) {
          const projects = projectsNow();
          create('tasks', newTaskFields(tk.title, tk.suit, tk.project, next.fields, projects, t.toISOString(), t.getTime()));
        }
      }
      if (projectCompletes(tk.project, projectsNow(), [...liveTasks(), ...coldDone(tk.project)])) e.update('projects', tk.project, { status: 'done', doneAt: t.toISOString() });
    },
    async drop(id) {
      e.update('tasks', id, { status: 'dropped', started: null });
      const plan = e.get('days', today)?.plan;
      if (Array.isArray(plan) && plan.includes(id)) dayPatch(today, { plan: plan.filter((x: string) => x !== id) });
    },
    async skip(id, k) {
      const tpl = task(id);
      if (!tpl?.template) return;
      const open = openCopiesOn(liveTasks(), id, k);
      for (const c of open) {
        e.update('tasks', c.id, { status: 'dropped', started: null });
        const plan = e.get('days', k)?.plan;
        if (Array.isArray(plan) && plan.includes(c.id)) dayPatch(k, { plan: plan.filter((x: string) => x !== c.id) });
      }
      if (open.length || task(copyId(id, k))) return;
      const t = now();
      create('tasks', newTaskFields(tpl.title, tpl.suit, tpl.project, { where: tpl.where, ...skippedCopy(tpl, id, k) }, projectsNow(), t.toISOString(), t.getTime()), copyId(id, k));
    },
    async day(k, patch) { dayPatch(k, patch); },
    async settle(slotted, before) {
      const days = [...e.live('days')].map(d => [d.id, d as unknown as Day] as [string, Day]);
      const { plans, unslot } = settleHands({ today, task, days }, { slotted, before });
      for (const [k, plan] of plans) dayPatch(k, { plan });
      for (const id of unslot) e.update('tasks', id, writeSlot(task(id)!, null, 'ai', 'cleared', now().toISOString()));
    },
    async read(c, id) { return e.get(c, id); },
    async stay(id, s: Stay) {
      const sid = id ?? create('stays', s);
      if (id) e.update('stays', id, s as unknown as Record<string, unknown>);
      for (const x of dueRulePatches(sid, s, liveTasks())) e.update('tasks', x.id, { due: x.due });
      return sid;
    },
  };
  return w;
}
