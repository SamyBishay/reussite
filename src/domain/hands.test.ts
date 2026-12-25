import { describe, it, expect } from 'vitest';
import type { Exchange } from '../data/schema';
import { fromTheBox, settleHands, slotDay } from './hands';
import { typedOpen, yesterdayOpen, type Data } from './lists';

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

describe('the cards Home’s box put in a hand', () => {
  const K = '2026-11-14', task = (id: string) => ({ c: 'tasks' as const, id, created: true as const });
  const hand = (now: string[], was: string[] = [], id = K) => ({ c: 'days' as const, id, fields: { plan: { was, now } } });
  const ex = (undo: Exchange['undo'], o: Partial<Exchange> = {}) => ({ src: 'home' as const, changes: Object.keys(undo), undone: [], undo, ...o });
  const of = (e: ReturnType<typeof ex>, card: Parameters<typeof fromTheBox>[3] = () => undefined) => [...(fromTheBox([e], K, K, card).get(K) ?? [])];
  it('a card typed for the day, one moved to it, an appointment typed on it', () => {
    expect(of(ex({ a: [task('t1'), hand(['t0', 't1'], ['t0'])] }))).toEqual(['t1']);
    expect(of(ex({ a: [hand(['t2'])] }))).toEqual(['t2']);
    expect(of(ex({ a: [task('t3'), task('t4')] }), id => ({ at: id === 't3' ? '14:00' : null, due: K }))).toEqual(['t3']);
  });
  it('not another day’s, one undone, one from outside Home, nor a hand of three an AI dealt from the deck', () => {
    expect(of(ex({ a: [task('t1'), hand(['t1'], [], '2026-11-15')] }))).toEqual([]);
    expect(of(ex({ a: [task('t1'), hand(['t1'])] }, { undone: ['a'] }))).toEqual([]);
    expect(of(ex({ a: [task('t1'), hand(['t1'])] }, { src: 'inbox' }))).toEqual([]);
    expect(of(ex({ a: [task('t1'), hand(['t1', 'x', 'y', 'z'])] }))).toEqual(['t1']);
  });
  it('a run of days in one pass, and a card typed for one of them that is still open there: not one answered since, nor one put there by hand', () => {
    const e = ex({ a: [task('t1'), hand(['t1'], [], '2026-11-10')], b: [task('t2'), hand(['t2'], [], '2026-11-12')], c: [task('t3'), hand(['t3'], [], '2026-11-12')], d: [task('t4'), hand(['t4'], [], '2026-11-13')], e: [task('old'), hand(['old'], [], '2026-10-20')] });
    const typed = fromTheBox([e], '2026-10-31', K, () => undefined);
    expect([...typed]).toEqual([['2026-11-10', new Set(['t1'])], ['2026-11-12', new Set(['t2', 't3'])], ['2026-11-13', new Set(['t4'])]]);
    const tasks = new Map(['t1', 't2', 't3', 't4', 'mine'].map(id => [id, { id, status: id === 't3' ? 'done' : 'open' }])) as unknown as Data['tasks'];
    const days = new Map([['2026-11-10', ['t1', 'mine']], ['2026-11-12', ['t2', 't3']], ['2026-11-13', ['t4']]].map(([k, plan]) => [k, { plan }])) as unknown as Map<string, { plan: string[] }>;
    const left = () => typedOpen({ tasks, days: new Map(days) as unknown as Data['days'] }, K, typed);
    expect(left()).toEqual([{ id: 't1', day: '2026-11-10' }, { id: 't2', day: '2026-11-12' }]); // t4 is yesterday's, which `yesterdayOpen` asks about
    days.set('2026-11-20', { plan: ['t1'] }); // Another day
    expect(left()).toEqual([{ id: 't2', day: '2026-11-12' }]);
  });
});
