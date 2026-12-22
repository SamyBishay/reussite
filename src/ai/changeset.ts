// The change-set contract, version 1 (brief §10, docs/CHANGESET.md). One contract, one parser and
// one review screen for the command box, the AI features and "Paste the reply".
// Weights are never read from an AI: any `w` is dropped here (items get 3 when applied).
import { z } from 'zod';
import { extractJson } from './json';

/** The longest `note` (the AI's one line for the person) kept. */
export const NOTE_MAX = 1000;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const hhmm = z.string().regex(/^\d{1,2}:\d{2}$/, 'HH:MM');
const id = z.union([z.string().min(1), z.number()]).transform(String);
const minutes = z.union([z.number(), z.string().regex(/^\s*\d+(\.\d+)?\s*$/).transform(Number)]).pipe(z.number().min(1).max(1440)).transform(Math.round);
const minutes0 = z.union([z.number(), z.string().regex(/^\s*\d+(\.\d+)?\s*$/).transform(Number)]).pipe(z.number().min(0).max(1440)).transform(Math.round);
const text = (max: number) => z.string().transform(s => s.trim().slice(0, max));
const ids = z.union([id, z.array(id)]).transform(v => (Array.isArray(v) ? v : [v]));
const suit = z.enum(['S', 'D', 'C', 'H']);

const taskSet = z.object({
  title: text(240).optional(),
  /** A short name for calendars, five or six keywords ("Choir · Hill House"); empty clears it. */
  label: text(80).optional(),
  project: id.optional(),
  suit: suit.optional(),
  urgent: z.boolean().optional(),
  important: z.boolean().optional(),
  due: day.nullable().optional(),
  /** The time of day (HH:MM) the deadline `due` falls on. A deadline only: it puts nothing in a calendar. Needs a `due`. */
  dueAt: hhmm.nullable().optional(),
  est: minutes.nullable().optional(),
  starter: text(240).nullable().optional(),
  app: text(60).nullable().optional(),
  link: text(2000).nullable().optional(),
  prompt: text(4000).nullable().optional(),
  note: text(2000).optional(),
  where: id.optional(),
  after: ids.nullable().optional(),
  /** `event`: something the person waits for (the bellman calls back), not a step to do; it has no estimate, time or due date. */
  kind: z.enum(['task', 'decision', 'event']).optional(),
  /** An event's check date: from that day Today asks "did it happen?" until answered. Events only. */
  nudge: day.nullable().optional(),
  /** An appointment: something that happens at this time (a call, a visit, a lunch). It goes in the calendar. Not for work time: use `slot`. */
  at: hhmm.nullable().optional(),
  dur: minutes.nullable().optional(),
  /** The IANA zone `at`, `dueAt` and `due` are read in ("Europe/Paris"), when it is not the card's place's. null: the place's, or the person's own time. */
  timeZone: text(60).nullable().optional(),
  /** Time set aside to work on this step: a day, a start and a length in minutes. Movable, never an event, one per step; null takes it off. */
  slot: z.object({ day, at: hhmm, dur: minutes }).nullable().optional(),
  /** A standing obligation (needs `at` and `weekdays`), and minutes of notice before it; null = the person's default. */
  template: z.boolean().optional(),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).nullable().optional(),
  /** A standing obligation's last day ("every Monday until 31 December"): after it nothing is placed or notified. null clears it. Standing steps only. */
  until: day.nullable().optional(),
  lead: minutes0.nullable().optional(),
  /** Does finishing this step move its project's bar? Only `true` does; null clears the answer. Not for events or standing steps. */
  advances: z.boolean().nullable().optional(),
  /** What a done advancing step adds to a count (default 1). */
  advanceBy: z.union([z.number(), z.string().regex(/^\s*\d+([.,]\d+)?\s*$/).transform(v => Number(v.replace(',', '.')))]).pipe(z.number().positive().max(1e9)).nullable().optional(),
});
export type TaskSet = z.infer<typeof taskSet>;

/** What an event cannot carry (it is not done, estimated or scheduled). Nothing, false and empty are fine: "no estimate" is not a clash. */
const EVENT_NO = ['est', 'starter', 'urgent', 'important', 'due', 'dueAt', 'at', 'dur', 'slot', 'lead', 'weekdays', 'until', 'template', 'advances', 'advanceBy'] as const;
const has = (v: unknown) => v != null && v !== false && v !== '' && !(Array.isArray(v) && !v.length);
/** The fields of `set` an event may not have, set to something. */
export const eventClashes = (set: Partial<TaskSet>): string[] => EVENT_NO.filter(k => has(set[k]));
export const eventClash = (fields: string[]) => `an event (kind "event", something the person waits for) has no ${fields.join(', ')}; leave ${fields.length === 1 ? 'it' : 'them'} out, or make it a card (kind "task")`;
export const UNTIL_STANDING = 'until is the last day of a standing card (template, weekdays and at); this card is not standing, so no end date was set';
export const DUE_AT_NEEDS_DUE = 'dueAt is the time of a deadline and needs a due date; none was set, so no time was kept';
export const SKIP_NOT_ITS_DAY = 'task.drop with a day calls off one day of a standing card; the card does not come on that day (or the day is past), so nothing was dropped';
export const SKIP_NOT_STANDING = 'task.drop with a day is for a standing card (one day of the series); this card is not standing, so nothing was dropped. Leave the day out to drop the card';
export const NUDGE_ONLY = 'nudge is the check date of an event (kind "event"); a card has none';
/** `creating`: with no `kind` a new step is a task, so a nudge on it is a mistake; an update with no kind leaves that to the step it names. */
const eventRules = (creating: boolean) => (set: TaskSet, ctx: z.RefinementCtx) => {
  if (set.kind === 'event') {
    const bad = eventClashes(set);
    if (bad.length) ctx.addIssue({ code: 'custom', message: eventClash(bad), path: ['kind'] });
  } else if (has(set.nudge) && (creating || set.kind)) ctx.addIssue({ code: 'custom', message: NUDGE_ONLY, path: ['nudge'] });
};
const newTaskSet = taskSet.extend({ title: text(240).pipe(z.string().min(1)) }).superRefine(eventRules(true));
const taskUpdateSet = taskSet.superRefine(eventRules(false));

const smart = z.object({ specific: text(400), measurable: text(400), attainable: text(400), relevant: text(400), dated: text(400) }).partial();
/**
 * How a project's bar is measured (schema 7): a count towards a target, milestones (words, or { text, done } to tick one: done is
 * true for today, a day, or false to open it again), or none (no bar). A milestones list is the whole list: one matched by its text
 * keeps its tick, one left out is gone.
 */
const milestone = z.union([text(120).pipe(z.string().min(1)).transform(t => ({ text: t, done: undefined as boolean | string | null | undefined })), z.object({ text: text(120).pipe(z.string().min(1)), done: z.union([z.boolean(), day, z.null()]).optional() })]);
export const MeasureSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({
    kind: z.literal('count'),
    target: z.union([z.number(), z.string().regex(/^\s*\d+([.,]\d+)?\s*$/).transform(v => Number(v.replace(',', '.')))]).pipe(z.number().positive().max(1e9)),
    unit: text(40).optional(),
  }),
  z.object({ kind: z.literal('milestones'), items: z.array(milestone).max(30) }),
]);
export type MeasureSet = z.infer<typeof MeasureSchema>;
const projectSet = z.object({
  name: text(120).optional(),
  suit: suit.optional(),
  where: id.optional(),
  /** The outcome, in one sentence (schema 7). */
  outcome: text(400).nullable().optional(),
  /** The old name of `outcome`, still accepted (it sets the outcome; the stored `goal` is never written again). */
  goal: text(400).nullable().optional(),
  measure: MeasureSchema.optional(),
  /** The day the goal starts. */
  start: day.nullable().optional(),
  smart: smart.nullable().optional(),
  due: day.nullable().optional(),
  status: z.enum(['active', 'paused', 'done', 'dropped']).optional(),
});
export type ProjectSet = z.infer<typeof projectSet>;

// A column item: a string, or { text } (any weight is ignored).
const item = z.union([text(300), z.object({ text: text(300) }).transform(o => o.text)]);
const column = z.array(item).optional();
const option = z.object({ name: text(200), screened: text(300).nullable().optional(), pros: column, cons: column, prosNot: column, consNot: column });
const problem = z.object({ what: text(600), should: text(600), gap: text(600), constraints: text(600), deadline: text(200), control: text(600) }).partial();
const decisionSet = z.object({
  title: text(200).optional(),
  project: id.nullable().optional(),
  problem: problem.optional(),
  options: z.array(option).max(20).optional(),
  chosen: text(200).nullable().optional(),
  why: text(1000).optional(),
  mustBeTrue: text(1000).optional(),
  falsifier: text(1000).optional(),
  reviewOn: day.nullable().optional(),
  steps: z.array(taskSet.extend({ title: text(240) }).superRefine(eventRules(true))).max(20).optional(),
});
export type DecisionSet = z.infer<typeof decisionSet>;

const launch = z.object({ t: hhmm, k: z.enum(['start', 'restart']).optional(), n: text(120).optional() });

// Memory (brief §10): a note is named by its id, its name or an alias; a line by its number in the
// context (from 1) or its exact text.
const note = text(120).pipe(z.string().min(1));
const line = z.union([z.number().int().min(1), text(600).pipe(z.string().min(1))]);
const noteSet = z.object({
  name: text(120).pipe(z.string().min(1)).optional(),
  aliases: z.array(text(120).pipe(z.string().min(1))).max(20).optional(),
  kind: z.enum(['profile', 'person', 'place', 'area', 'topic']).optional(),
});
export type NoteSet = z.infer<typeof noteSet>;

// An address an AI suggests (a trip plan, brief §5): always saved as *want to go*, by the AI, with its reason in `note`.
// `place` is a place's id or name, else Anywhere; `category` is one of the person's category ids, else *other*.
const addressSet = z.object({
  name: text(120).pipe(z.string().min(1)),
  category: text(40).optional(),
  place: id.optional(),
  mapsUrl: text(2000).nullable().optional(),
  street: text(300).nullable().optional(),
  note: text(600).optional(),
});
export type AddressSet = z.infer<typeof addressSet>;

// The app's own settings, set up with an AI (S9): the four pillars (what matters in the person's days, named in their words, in
// the order of the app's four piles) and how an AI should work with them. Only in the app: the connector refuses it.
const pillarSet = z.object({ name: text(60).pipe(z.string().min(1)), short: text(20).optional() });
export const detailSet = z.enum(['very short', 'short', 'full']);
const settingsSet = z.object({
  pillars: z.array(pillarSet).min(1).max(4).optional(),
  preferences: z.object({ detail: detailSet.optional(), know: text(300).optional(), never: text(300).optional() }).optional(),
});
export type SettingsSet = z.infer<typeof settingsSet>;

const ref = text(40).optional();
export const ChangeSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('task.create'), ref, set: newTaskSet }),
  z.object({ op: z.literal('task.update'), id, set: taskUpdateSet }),
  z.object({ op: z.literal('task.done'), id, day: day.optional() }),
  /** `day` on a standing card calls off that one day (the series goes on); without it the card, or the whole series, is dropped. */
  z.object({ op: z.literal('task.drop'), id, day: day.optional() }),
  z.object({ op: z.literal('task.reorder'), ids: z.array(id).min(2) }),
  z.object({ op: z.literal('project.create'), ref, set: projectSet.extend({ name: text(120).pipe(z.string().min(1)) }) }),
  z.object({ op: z.literal('project.update'), id, set: projectSet }),
  z.object({ op: z.literal('day.update'), date: day, plan: z.array(id).optional(), add: z.array(id).optional(), remove: z.array(id).optional(), first: id.nullable().optional(), launches: z.array(launch).optional() }),
  // `parent` makes the place an area of another place (an id or a name; one level only); on an update, null makes it a place again.
  z.object({ op: z.literal('place.create'), ref, set: z.object({ name: text(80).pipe(z.string().min(1)), timeZone: text(60).optional(), parent: id.optional() }) }),
  z.object({ op: z.literal('place.update'), id, set: z.object({ name: text(80).optional(), timeZone: text(60).optional(), parent: id.nullable().optional() }) }),
  z.object({ op: z.literal('stay.create'), set: z.object({ place: id, from: day, to: day, note: text(300).optional() }) }),
  z.object({ op: z.literal('stay.update'), id, set: z.object({ place: id.optional(), from: day.optional(), to: day.optional(), note: text(300).optional() }) }),
  z.object({ op: z.literal('address.create'), set: addressSet }),
  z.object({ op: z.literal('settings.update'), set: settingsSet }),
  z.object({ op: z.literal('decision.create'), ref, set: decisionSet.extend({ title: text(200).pipe(z.string().min(1)) }) }),
  z.object({ op: z.literal('decision.update'), id, set: decisionSet }),
  z.object({ op: z.literal('memory.add'), note, kind: noteSet.shape.kind, text: text(600).pipe(z.string().min(1)) }),
  z.object({ op: z.literal('memory.edit'), note, line, text: text(600).pipe(z.string().min(1)) }),
  z.object({ op: z.literal('memory.remove'), note, line }),
  z.object({ op: z.literal('memory.note'), note, set: noteSet }),
]);
export type Change = z.infer<typeof ChangeSchema>;

/** The envelope. Changes are checked one by one afterwards, so one bad line doesn't sink the rest. */
export const ChangeSetSchema = z.object({
  v: z.union([z.literal(1), z.literal('1').transform(() => 1 as const)]).optional(),
  note: z.string().optional(),
  /** Home's box only: the request is not about the list, the memory or the method. Read when there are no changes. */
  outside: z.boolean().optional(),
  changes: z.array(z.unknown()).max(80),
});
export type ChangeSetRaw = z.infer<typeof ChangeSetSchema>;

/** `by: 'me'` marks a change-set the person's own words made (Home's local parser); an AI's reply never carries it. */
export interface ChangeSet { v: 1; note: string; changes: Change[]; bad: number; by?: 'me' }

export type ParseResult = { ok: true; cs: ChangeSet } | { ok: false; error: 'noJson' | 'invalid' | 'version' | 'empty' };

/** Validate an envelope already parsed (an AI reply) into a change-set. */
export function readChangeSet(raw: unknown): ParseResult {
  const wrapped = Array.isArray(raw) ? { changes: raw } : raw;
  if (wrapped && typeof wrapped === 'object' && 'v' in wrapped && String((wrapped as { v: unknown }).v) !== '1') return { ok: false, error: 'version' };
  const env = ChangeSetSchema.safeParse(wrapped);
  if (!env.success) return { ok: false, error: 'invalid' };
  const changes: Change[] = [];
  let bad = 0;
  for (const c of env.data.changes) {
    const r = ChangeSchema.safeParse(c);
    if (r.success) changes.push(r.data); else bad++;
  }
  if (!changes.length) return { ok: false, error: bad ? 'invalid' : 'empty' };
  return { ok: true, cs: { v: 1, note: (env.data.note ?? '').trim().slice(0, NOTE_MAX), changes, bad } };
}

/** Find the ```reussite block in a pasted reply (or any JSON) and validate it. */
export function parseChangeSet(text: string): ParseResult {
  const raw = extractJson(text, 'reussite');
  if (raw === undefined) return { ok: false, error: 'noJson' };
  return readChangeSet(raw);
}
