// The three rules of 11 Dec 2026 as the connector says them: a deadline needs a slot before it, a passed appointment is asked about on
// its own day and never carried, a slot that passed unplayed must be re-slotted.
import { describe, expect, it } from 'vitest';
import { newApp, signIn, switchOn, tool } from './connector';

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const TODAY = day(0);
const task = (title: string, o: Record<string, unknown> = {}) => ({
  title, project: 'p1', suit: 'S', kind: 'task', urgent: false, important: true, due: null, est: 10, est0: null, estBy: 'me', status: 'open', doneDay: null, doneAt: null,
  started: null, resume: null, carried: 0, where: 'any', template: false, note: '', order: 1, created: '2026-10-01T00:00:00.000Z', src: 'page', ...o,
});

describe('the connector keeps deadlines, slots and appointments apart', () => {
  it('asks about a passed appointment instead of carrying it, asks to re-slot a passed slot, and says slot it before a deadline', async () => {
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
    expect(carried.split('\n\n')[0]).not.toMatch(/Dentist|Draft the letter/);
    expect(r).toMatch(/Passed appointments to ask about[^]*Dentist appointment/);
    expect(r).toMatch(/Slots passed, not played[^]*Draft the letter[^]*SLOT PASSED/);

    const w = await tool(tok, 'apply_changes', { changes: [{ op: 'task.update', id: 'Send the form', set: { slot: { day: day(3), at: '10:00', dur: 30 } } }] });
    expect(w.text).toContain('Warning: slot ends after the deadline: Send the form');
    const put = await tool(tok, 'apply_changes', { changes: [{ op: 'day.update', date: TODAY, add: ['Dentist appointment'] }] });
    expect(put.text).toContain("Warning: a passed appointment put in today's hand: Dentist appointment");
  });
});
