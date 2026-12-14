// The three rules of 11 Dec 2026 as the connector says them: a deadline needs a slot before it, a passed appointment is asked about on
// its own day and never carried; a slot that passed unplayed asks nothing.
import { describe, expect, it } from 'vitest';
import { newApp, signIn, switchOn, tool } from './connector';

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const TODAY = day(0);
const task = (title: string, o: Record<string, unknown> = {}) => ({
  title, project: 'p1', suit: 'S', kind: 'task', urgent: false, important: true, due: null, est: 10, est0: null, estBy: 'me', status: 'open', doneDay: null, doneAt: null,
  started: null, resume: null, carried: 0, where: 'any', template: false, note: '', order: 1, created: '2026-10-01T00:00:00.000Z', src: 'page', ...o,
});

describe('the connector keeps deadlines, slots and appointments apart', () => {
  it('asks about a passed appointment instead of carrying it, carries a card whose slot passed like any other, and says slot it before a deadline', async () => {
    const x = await newApp('app0000' + Math.floor(Math.random() * 90 + 10));
    x.device.add('meta', 'settings', { dayStart: '00:00', urgencyDays: 21 });
    x.device.add('projects', 'p1', { name: 'Home', suit: 'C', where: 'any', goal: null, goalBy: null, due: null, order: 1, status: 'active' });
    x.device.add('tasks', 'a1', task('Dentist appointment', { at: '09:00', due: day(-1) }));
    x.device.add('tasks', 's1', task('Draft the letter', { slot: { day: day(-1), at: '10:00', dur: 30 } }));
    x.device.add('tasks', 'c1', task('Sort the receipts'));
    x.device.add('tasks', 'd1', task('Send the form', { due: day(2) }));
    x.device.add('days', day(-1), { date: day(-1), plan: ['a1', 's1', 'c1'], launches: [], first: null, checkin: null, closed: null, summary: null });
    await x.sync();
    const tok = (await signIn((await switchOn(x)).body.code)).access;
    const r = (await tool(tok, 'today', {})).text;
    const carried = r.slice(r.indexOf('Carried from yesterday'));
    expect(carried.split('\n\n')[0]).toContain('Sort the receipts');
    expect(carried.split('\n\n')[0]).toContain('Draft the letter');
    expect(carried.split('\n\n')[0]).not.toContain('Dentist');
    expect(r).toMatch(/Passed appointments to ask about[^]*Dentist appointment/);
    expect(r).not.toMatch(/re-slot|slot passed/i);

    const w = await tool(tok, 'apply_changes', { changes: [{ op: 'task.update', id: 'Send the form', set: { slot: { day: day(3), at: '10:00', dur: 30 } } }] });
    expect(w.text).toContain('Warning: slot ends after the deadline: Send the form');
    const put = await tool(tok, 'apply_changes', { changes: [{ op: 'day.update', date: TODAY, add: ['Dentist appointment'] }] });
    expect(put.text).toContain("Warning: a passed appointment put in today's hand: Dentist appointment");
  });

  it('puts a card given only a slot in that day\'s hand, takes it off the others, and takes the slot off with the card', async () => {
    const x = await newApp('app0000' + Math.floor(Math.random() * 90 + 10));
    x.device.add('meta', 'settings', { dayStart: '00:00' });
    x.device.add('projects', 'p1', { name: 'Home', suit: 'C', where: 'any', goal: null, goalBy: null, due: null, order: 1, status: 'active' });
    x.device.add('tasks', 'm1', task('Book the camp'));
    x.device.add('tasks', 'h1', task('Return the scores', { slot: { day: TODAY, at: '19:00', dur: 30 } }));
    x.device.add('days', day(-1), { date: day(-1), plan: ['m1'], launches: [], first: null, checkin: null, closed: null, summary: null });
    x.device.add('days', TODAY, { date: TODAY, plan: ['h1'], launches: [], first: null, checkin: null, closed: null, summary: null });
    await x.sync();
    const tok = (await signIn((await switchOn(x)).body.code)).access;
    const hand = async (date: string) => (await tool(tok, 'get_day', { date })).text;
    const yes = async (changes: object[]) => {
      const r = (await tool(tok, 'apply_changes', { changes })).text;
      const id = /\{"confirm": "([^"]+)"\}/.exec(r)?.[1];
      return { asked: r, done: id ? (await tool(tok, 'apply_changes', { confirm: id })).text : r };
    };

    // Only slots, one with a day.update in the same change-set that does not name the slotted cards.
    const w = await yes([
      { op: 'task.update', id: 'm1', set: { slot: { day: TODAY, at: '12:30', dur: 15 } } },
      { op: 'task.create', set: { title: 'Order the wallets', slot: { day: TODAY, at: '14:00', dur: 40 } } },
      { op: 'task.create', set: { title: 'Buy coffee' } },
      { op: 'day.update', date: TODAY, add: ['Return the scores'] },
    ]);
    expect(w.asked).toContain('Also: into today\'s hand, the day of the slot: Book the camp; Order the wallets');
    expect(await hand(TODAY)).toMatch(/Hand \(3 open of 3[^]*Book the camp[^]*Order the wallets[^]*Return the scores/);
    expect(await hand(day(-1))).not.toMatch(/Hand \([^]*Book the camp/);
    expect((await tool(tok, 'today', {})).text).not.toContain('Carried from yesterday');

    // Taken off today's hand: its slot today goes with it.
    const off = await yes([{ op: 'day.update', date: TODAY, remove: ['m1'] }]);
    expect(off.asked).toContain('Also: the slot comes off');
    expect((await tool(tok, 'get_task', { id: 'm1' })).text).not.toContain('\nslot: ');
  });

  it('keeps a change log: who wrote what and when, by its label, and never the text', async () => {
    const x = await newApp('app0000' + Math.floor(Math.random() * 90 + 10));
    x.device.add('meta', 'settings', { dayStart: '00:00' });
    x.device.add('projects', 'p1', { name: 'Home', suit: 'C', where: 'any', goal: null, goalBy: null, due: null, order: 1, status: 'active' });
    x.device.add('tasks', 'k1', task('Call the plumber', { note: 'secret words' }));
    x.device.add('memory', 'n1', { kind: 'person', name: 'Hidden person', aliases: [], lines: [], private: true });
    await x.sync();
    const tok = (await signIn((await switchOn(x)).body.code)).access;
    await tool(tok, 'apply_changes', { changes: [{ op: 'task.update', id: 'k1', set: { slot: { day: TODAY, at: '12:30', dur: 15 } } }] })
      .then(r => tool(tok, 'apply_changes', { confirm: /\{"confirm": "([^"]+)"\}/.exec(r.text)![1] }));

    const all = (await tool(tok, 'change_log', {})).text;
    expect(all).toMatch(new RegExp(`connector · connector:\\w+ · card k1 "Call the plumber": slot ${TODAY} 12:30 for 15 min; also wrote slotLog`));
    expect(all).toMatch(new RegExp(`connector:\\w+ · day ${TODAY}: .*plan \\[1: k1\\]`));
    expect(all).not.toMatch(/secret words|Hidden person|n1/);
    const one = (await tool(tok, 'change_log', { id: 'Call the plumber' })).text;
    expect(one).toContain('plan of 1 WITH this card');
    expect(one).not.toContain('· project p1:'); // only what concerns the card
  });
});
