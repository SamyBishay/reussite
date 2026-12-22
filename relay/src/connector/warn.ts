// What a write answer must say so that an AI cannot miss it (docs/dev/connector.md, "Warnings"): a day's list
// that already held steps the change-set does not mention, steps taken off a day's list that still carry the day
// as their due date, steps due soon that end up on no list, and a timed step put on a list other than its day's.
// Read from the plan before anything is written, so the diff and the "Done" answer say the same.
import { asRef, type Plan } from '../../../src/ai/apply';
import type { ChangeSet } from '../../../src/ai/changeset';
import type { Task } from '../../../src/data/schema';
import { addDays } from '../../../src/domain/dates';
import { isOpen, oneLine, planOf, rawPlan, releaseFrom } from '../../../src/domain/lists';
import { settleHands } from '../../../src/domain/hands';
import { readSlot, slotAfter } from '../../../src/domain/slots';
import { ownOf } from '../../../src/domain/zone';
import type { View } from './view';

const MAX_NAMED = 6;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "today", "tomorrow", else "Wed 2026-11-04". */
export function dayName(v: View, k: string): string {
  if (k === v.today) return 'today';
  if (k === addDays(v.today, 1)) return 'tomorrow';
  return `${DOW[new Date(k + 'T12:00:00Z').getUTCDay()]} ${k}`;
}

type Eff = Pick<Task, 'title' | 'status' | 'due' | 'at' | 'template' | 'kind' | 'dueAt' | 'slot' | 'where' | 'project' | 'timeZone'>;

export function writeWarnings(cs: ChangeSet, plan: Plan, v: View): string[] {
  const d = v.data;
  const tomorrow = addDays(v.today, 1);

  // The steps as they will be: the stored ones with this change-set's patches, and the ones it creates (by their ref).
  const eff = new Map<string, Eff>();
  const touched = new Set<string>();
  // Read as stored (each card on its own clock) while the patches are laid on, then on the person's clock, as the hands and the slots are.
  const raw = (id: string): Eff | undefined => eff.get(id) ?? (v.stored.get(id) as Eff | undefined);
  const get = (id: string): Eff | undefined => { const t = eff.get(id); return t ? v.localize(t as Task) : (v.tasks.get(id) as Eff | undefined); };
  const title = (id: string): string => oneLine(get(id)?.title ?? plan.refTitles.get(id) ?? id);
  let anon = 0;
  for (const it of plan.items) for (const op of it.ops) {
    if (op.t === 'task') {
      const key = op.ref ? asRef(op.ref) : `new:${anon++}`;
      eff.set(key, { title: op.fields.title, status: 'open', due: op.fields.due ?? null, at: op.fields.at ?? null, template: !!op.fields.template, kind: op.fields.kind ?? 'task', dueAt: op.fields.dueAt ?? null, slot: op.fields.slot ?? null,
        where: op.fields.where ?? '', project: op.fields.project ?? 'inbox', timeZone: op.fields.timeZone ?? null });
      touched.add(key);
    } else if (op.t === 'update' && op.c === 'tasks') {
      const cur = raw(op.id);
      if (cur) { eff.set(op.id, { ...cur, ...(op.patch as Partial<Eff>) }); touched.add(op.id); }
    } else if (op.t === 'finish') {
      const cur = raw(op.id);
      if (cur) eff.set(op.id, { ...cur, status: 'done' });
    } else if (op.t === 'skip') {
      for (const c of v.stored.values()) if (c.from === op.id && c.due === op.day && c.status === 'open') eff.set(c.id, { ...(raw(c.id) ?? c), status: 'dropped' });
    } else if (op.t === 'drop') {
      const cur = raw(op.id);
      if (cur) eff.set(op.id, { ...cur, status: 'dropped' });
    }
  }
  const live = (id: string) => { const t = get(id); return !!t && t.status === 'open' && !t.template && t.kind !== 'event'; };

  // Each touched day's list, before and after.
  const lists = new Map<string, { before: string[]; after: string[] }>();
  for (const it of plan.items) for (const op of it.ops) {
    if (op.t !== 'day' || !Array.isArray(op.patch.plan)) continue;
    lists.set(op.k, { before: lists.get(op.k)?.before ?? rawPlan(v.days, op.k), after: op.patch.plan });
  }
  // Hands and slots are settled after the writes (src/domain/hands.ts): the lists as they will be, and what the person did not ask for by name.
  const slotted = new Set<string>();
  let fresh = 0;
  for (const it of plan.items) for (const op of it.ops) {
    if (op.t === 'task') { const key = op.ref ? asRef(op.ref) : `new:${fresh++}`; if (op.fields.slot) slotted.add(key); }
    else if (op.t === 'update' && op.c === 'tasks' && op.patch.slot) slotted.add(op.id);
  }
  const days = new Map<string, string[]>([...v.days.keys()].map(k => [k, rawPlan(v.days, k)]));
  const asDays = () => [...days].map(([k, p]) => [k, { plan: p }] as [string, { plan: string[] }]);
  for (const [k, l] of lists) {
    days.set(k, l.after);
    for (const [k2, p] of releaseFrom(asDays(), k, l.after.filter(id => !l.before.includes(id)))) days.set(k2, p);
  }
  const settled = settleHands({ today: v.today, task: get, days: asDays() }, { slotted, before: new Map([...lists].map(([k, l]) => [k, l.before])) });
  const joins = new Map<string, string[]>();
  for (const [k, after] of settled.plans) {
    const before = lists.get(k)?.before ?? rawPlan(v.days, k);
    const joined = after.filter(id => !before.includes(id) && slotted.has(id));
    if (joined.length) joins.set(k, joined);
    lists.set(k, { before, after });
  }

  const listed = new Set<string>();
  for (const [k, day] of v.days) for (const id of lists.get(k)?.after ?? (Array.isArray(day.plan) ? day.plan : [])) listed.add(id);
  for (const [k, l] of lists) if (!v.days.has(k)) for (const id of l.after) listed.add(id);

  const out: string[] = [];
  const named = (ids: string[], tag: (id: string) => string = () => '') => {
    const shown = ids.slice(0, MAX_NAMED).map(id => title(id) + tag(id)).join('; ');
    return ids.length > MAX_NAMED ? `${shown}; and ${ids.length - MAX_NAMED} more` : shown;
  };

  for (const [k, ids] of joins) out.push(`Also: into ${dayName(v, k)}'s hand, the day of the slot: ${named(ids)}.`);
  if (settled.unslot.length) out.push(`Also: the slot comes off, as the card leaves that day's hand or joins another: ${named(settled.unslot)}. Send a new \`slot\` to keep a time.`);

  // 0. A time on another zone's clock than the person's: both, so that nobody says yes to the wrong hour.
  for (const id of touched) {
    const t = get(id), own = ownOf(t);
    if (!t || !own || !live(id)) continue;
    const time = own.at ? t.at : t.dueAt;
    out.push(`Time zone: ${title(id)} is at ${own.at ?? own.dueAt} on ${own.due} in ${own.zone}, which is ${time} on ${dayName(v, t.due!)} where the person is. Say both.`);
  }

  // 1. A day's list written with `add` over steps it does not mention.
  const mentioned = new Map<string, Set<string>>();
  const adds = new Set<string>();
  for (const c of cs.changes) {
    if (c.op !== 'day.update') continue;
    const m = mentioned.get(c.date) ?? new Set<string>();
    for (const id of [...(c.plan ?? []), ...(c.add ?? []), ...(c.remove ?? []), ...(c.first ? [c.first] : [])]) m.add(id);
    mentioned.set(c.date, m);
    if (c.add?.length && !c.plan) adds.add(c.date);
  }
  for (const k of adds) {
    const stay = planOf(d, k).filter(id => isOpen(d.tasks.get(id)) && !mentioned.get(k)!.has(id));
    if (stay.length) out.push(`Warning: already in ${dayName(v, k)}'s hand before this: ${named(stay)}. Keep them, or send \`plan\` with the whole hand to replace it.`);
  }

  // 2. Steps taken off a day's list that keep that day as their due date.
  const stillDue = new Set<string>();
  for (const [k, l] of lists) {
    const now = new Set(l.after);
    const ids = l.before.filter(id => !now.has(id) && live(id) && get(id)!.due === k);
    ids.forEach(id => stillDue.add(id));
    if (ids.length) out.push(`Warning: out of ${dayName(v, k)}'s hand but still due ${dayName(v, k)}: ${named(ids)}. Clear \`due\` if they should leave the day.`);
  }

  // 3. Steps made or changed here, due tomorrow or earlier (or timed with no day), that no day's list holds.
  //    A timed step due on a day shows among that day's fixed times, so it is not named.
  const lonely = new Map<string, string[]>();
  for (const id of touched) {
    const t = get(id);
    if (!t || !live(id) || listed.has(id) || stillDue.has(id)) continue;
    const key = t.due && t.due <= tomorrow && !t.at ? t.due : !t.due && t.at ? '' : null;
    if (key !== null) lonely.set(key, [...(lonely.get(key) ?? []), id]);
  }
  for (const [k, ids] of [...lonely].sort(([a], [b]) => a.localeCompare(b))) {
    out.push(k
      ? `Warning: due ${dayName(v, k)} but in no hand: ${named(ids)}. The person may want them in that day's hand.`
      : `Warning: a time but no day, and in no hand: ${named(ids, id => ` (${get(id)!.at})`)}.`);
  }

  // 4. A timed step due on a later day put on an earlier day's list: its time and its due date are the later day's (calendar, reminders), so it shows on both.
  for (const [k, l] of lists) {
    const before = new Set(l.before);
    const ids = l.after.filter(id => !before.has(id) && live(id) && get(id)!.at && get(id)!.due && get(id)!.due! > k);
    if (ids.length) out.push(`Warning: in ${dayName(v, k)}'s hand but fixed for a later day: ${named(ids, id => ` (${dayName(v, get(id)!.due!)} ${get(id)!.at})`)}. It will show on both days. Change its due date if it belongs here, or leave it out of this hand.`);
  }

  // 5. A passed appointment (an earlier day's) put in a later day's hand: it is never carried (DECISIONS 2026-12-11).
  for (const [k, l] of lists) {
    const before = new Set(l.before);
    const ids = l.after.filter(id => !before.has(id) && live(id) && get(id)!.at && get(id)!.due && get(id)!.due! < k && get(id)!.due! <= v.today);
    if (ids.length) out.push(`Warning: a passed appointment put in ${dayName(v, k)}'s hand: ${named(ids, id => ` (was ${get(id)!.due} ${get(id)!.at})`)}. An appointment is never carried over: ask whether it happened (task.done with its day) or was missed (a new time is a new card; then task.drop this one).`);
  }

  // 6. A deadline needs a slot before it: a slot written here that ends after the card's deadline, or a card made or changed here with a
  //    deadline today or tomorrow and no slot.
  const late: string[] = [], bare: string[] = [];
  for (const id of touched) {
    const t = get(id);
    if (!t || !live(id) || t.at || !t.due || t.due < v.today) continue;
    const sl = readSlot(t.slot);
    if (sl && slotAfter(sl, t.due, t.dueAt, v.settings.dayStart)) late.push(id);
    else if (!sl && t.due <= tomorrow) bare.push(id);
  }
  const dl = (id: string) => ` (due ${dayName(v, get(id)!.due!)}${get(id)!.dueAt ? ' ' + get(id)!.dueAt : ''})`;
  if (late.length) out.push(`Warning: slot ends after the deadline: ${named(late, dl)}. Slot it before, unless the person says otherwise.`);
  if (bare.length) out.push(`Warning: a deadline with no slot before it: ${named(bare, dl)}. Offer the person a slot before it (task.update slot).`);
  return out;
}
