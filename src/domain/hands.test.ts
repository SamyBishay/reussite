import { describe, it, expect } from 'vitest';
import { settleHands, slotDay } from './hands';
import { yesterdayOpen, type Data } from './lists';

const today = '2026-12-14';
const card = (slot: { day: string; at: string } | null, o: object = {}) => ({ status: 'open' as const, slot: slot ? { ...slot, dur: 30 } : null, ...o });
const run = (tasks: Record<string, ReturnType<typeof card>>, days: Record<string, string[]>, slotted: string[], before: Record<string, string[]> = {}) =>
  settleHands({ today, task: id => tasks[id], days: Object.entries(days).map(([k, plan]) => [k, { plan }]) }, { slotted, before: new Map(Object.entries(before)) });

describe('slots and hands agree', () => {
  it('puts a slotted card in that day’s hand, by its time, and takes it off the others', () => {
    const tasks = { new: card({ day: today, at: '12:30' }), late: card({ day: today, at: '19:00' }), loose: card(null), moved: card({ day: '2026-12-15', at: '14:00' }) };
    const r = run(tasks, { '2026-12-13': ['moved', 'loose'], [today]: ['loose', 'late'] }, ['new', 'moved']);
    expect(Object.fromEntries(r.plans)).toEqual({ '2026-12-13': ['loose'], [today]: ['loose', 'new', 'late'], '2026-12-15': ['moved'] });
    expect(r.unslot).toEqual([]);
  });

  it('takes the slot off a card that leaves its day’s hand or joins another’s', () => {
    const tasks = { off: card({ day: today, at: '15:00' }), over: card({ day: '2026-12-15', at: '14:00' }), gone: card({ day: '2026-12-13', at: '10:00' }) };
    const r = run(tasks, { [today]: ['over', 'gone'] }, [], { [today]: ['off'] });
    expect(r).toEqual({ plans: [], unslot: ['off', 'over'] });
  });

  it('leaves alone a past slot, an appointment, a played card and a standing one', () => {
    expect(slotDay(card({ day: '2026-12-13', at: '10:00' }), today)).toBeNull();
    for (const o of [{ at: '10:00' }, { status: 'done' }, { template: true }]) expect(slotDay(card({ day: today, at: '10:00' }, o), today)).toBeNull();
  });

  it('does not carry over from yesterday a card slotted for a later day', () => {
    const tasks = new Map(Object.entries({ ahead: card({ day: '2026-12-15', at: '14:00' }), left: card({ day: '2026-12-13', at: '10:00' }) })) as unknown as Data['tasks'];
    const days = new Map([['2026-12-13', { plan: ['ahead', 'left'] }]]) as unknown as Data['days'];
    expect(yesterdayOpen({ tasks, days }, today, '2026-12-13')).toEqual(['left']);
  });
});
