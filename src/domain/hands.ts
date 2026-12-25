// A card's slot and the days' hands agree (DECISIONS 2026-12-14): an open card with a slot today or later is in that day's hand, and
// in no other. Writing a slot puts the card there; taking a card off that hand, or into another day's, takes the slot off. A slot of a
// day gone is history and moves nothing. Pure: the app (`settle`, src/app/actions.ts) and the connector run it after their writes.
import type { Day, Task, UndoDoc } from '../data/schema';
import type { DayKey } from './dates';
import { readSlot } from './slots';

type Card = Partial<Pick<Task, 'status' | 'template' | 'kind' | 'at' | 'slot'>>;

/** The day whose hand a card's slot puts it in, or null: no slot, a slot of a day gone, or not a card that is worked on. */
export function slotDay(t: Card | undefined, today: DayKey): DayKey | null {
  if (!t || t.status !== 'open' || t.template || t.kind === 'event' || t.at) return null;
  const s = readSlot(t.slot);
  return s && s.day >= today ? s.day : null;
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v : []);
/** The cards a change-set put in a day's hand, from its Undo record of that day. */
export function putInHand(d: Pick<UndoDoc, 'fields'> | undefined): string[] {
  const was = new Set(list(d?.fields?.plan?.was));
  return list(d?.fields?.plan?.now).filter(id => !was.has(id));
}
/** Whether a change-set took cards out of a day's hand, from the same record. */
export function tookFromHand(d: Pick<UndoDoc, 'fields'>): boolean {
  const now = new Set(list(d.fields?.plan?.now));
  return list(d.fields?.plan?.was).some(id => !now.has(id));
}

/** What was just written: the cards given a slot, and each day whose hand was written with the hand it had before. */
export interface Written { slotted: Iterable<string>; before: ReadonlyMap<DayKey, readonly string[]> }
/** What else has to be written: the hands that change, and the cards whose slot comes off. */
export interface Settled { plans: [DayKey, string[]][]; unslot: string[] }

export function settleHands(d: { today: DayKey; task: (id: string) => Card | undefined; days: Iterable<[DayKey, Pick<Day, 'plan'>]> }, w: Written): Settled {
  const stored = new Map<DayKey, string[]>();
  for (const [k, day] of d.days) stored.set(k, Array.isArray(day.plan) ? day.plan : []);
  const slotted = new Set(w.slotted), unslot = new Set<string>();
  // A hand written: a card that left the day of its slot, or joined another day's, loses the slot. A slot written now wins over it.
  for (const [k, before] of w.before) {
    const after = stored.get(k) ?? [];
    for (const id of before) if (!after.includes(id) && !slotted.has(id) && slotDay(d.task(id), d.today) === k) unslot.add(id);
    for (const id of after) {
      const on = slotDay(d.task(id), d.today);
      if (!before.includes(id) && !slotted.has(id) && on && on !== k) unslot.add(id);
    }
  }
  // A slot written: the card is in that day's hand, before the first card slotted later that day, and in no other.
  const plans = new Map(stored);
  const at = (id: string, k: DayKey) => { const s = readSlot(d.task(id)?.slot); return s && s.day === k ? s.at : null; };
  for (const id of slotted) {
    const k = slotDay(d.task(id), d.today);
    if (!k) continue;
    for (const [k2, p] of plans) if (k2 !== k && p.includes(id)) plans.set(k2, p.filter(x => x !== id));
    const p = plans.get(k) ?? [];
    if (p.includes(id)) continue;
    const mine = at(id, k)!, i = p.findIndex(x => (at(x, k) ?? '') > mine);
    plans.set(k, i < 0 ? [...p, id] : [...p.slice(0, i), id, ...p.slice(i)]);
  }
  return { plans: [...plans].filter(([k, p]) => p !== stored.get(k)), unslot: [...unslot] };
}
