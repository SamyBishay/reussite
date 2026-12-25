import { it, expect } from 'vitest';
import { captureChanges, capturePrompt, readCapture } from './capture';
import { readChangeSet } from './changeset';

const one = (c: Record<string, unknown>) => readCapture({ cards: [{ title: 'A', ...c }] })?.cards[0];

it('keeps work and deadline dates apart, puts a day with no time in that day’s hand, maps appointments, and permits only creates', () => {
  const items = readCapture({ cards: [
    { title: ' Écrire ', kind: 'work', day: '2026-11-19', at: '14:00', due: '2026-11-20', dueAt: '17:00' },
    { title: 'Dentist', kind: 'appointment', day: '2026-11-19', at: '9:00', minutes: 45 },
    { title: 'Call Eve', kind: 'task', day: '2026-11-20', minutes: '10 min' },
    { title: 'Report', kind: 'task', day: '2026-11-20', due: '2026-11-23' },
    { title: 'Form', kind: 'task', due: '2026-11-20' },
  ] })!;
  const cs = captureChanges(items);
  expect(cs.changes).toEqual([
    { op: 'task.create', set: { title: 'Écrire', slot: { day: '2026-11-19', at: '14:00', dur: 30 }, due: '2026-11-20', dueAt: '17:00' } },
    { op: 'task.create', set: { title: 'Dentist', due: '2026-11-19', at: '09:00', dur: 45 } },
    { op: 'task.create', ref: 'c3', set: { title: 'Call Eve', est: 10 } },
    { op: 'task.create', ref: 'c4', set: { title: 'Report', due: '2026-11-23' } },
    { op: 'task.create', set: { title: 'Form', due: '2026-11-20' } },
    { op: 'day.update', date: '2026-11-20', add: ['c3', 'c4'] },
  ]);
  expect(readChangeSet(cs).ok).toBe(true);
});

it('reads what a small model writes loosely, and leaves out what a card cannot hold', () => {
  expect(one({ kind: 'appointment', day: '2026-11-20' })).toEqual({ title: 'A', day: '2026-11-20' });
  expect(one({ kind: 'task', dueAt: '2026-11-16T12:00' })).toEqual({ title: 'A', due: '2026-11-16', dueAt: '12:00' });
  expect(one({ kind: 'task', dueAt: '12:00', at: '09:00' })).toEqual({ title: 'A' });
  for (const minutes of [0, 5000, '1 hour', '1h30', null]) expect(one({ minutes })).toEqual({ title: 'A' });
  // No field of the reply can become anything but a title, a time or a length.
  expect(one({ op: 'task.drop', id: 'a', link: 'https://example.org' })).toEqual({ title: 'A' });
  expect(readCapture({ cards: [] })).toEqual({ cards: [] });
});

it('refuses the whole reply when one card cannot be read', () => {
  for (const bad of [{ title: '' }, { title: 3 }, { title: 'B', due: '2026-02-30' }, { title: 'B', day: '2026-11-19', at: '26:30' }, 'B', null]) {
    expect(readCapture({ cards: [{ title: 'A' }, bad] })).toBeNull();
  }
  for (const none of [undefined, null, 'Sure!', {}, { cards: 'A' }]) expect(readCapture(none)).toBeNull();
});

it('gives the model the dates by name, across a month’s end', () => {
  const p = capturePrompt('2026-11-28', '08:55');
  expect(p).toContain('Now: Saturday 2026-11-28, 08:55.');
  expect(p).toContain('Sunday 2026-11-29 (tomorrow)');
  expect(p).toContain('Tuesday 2026-12-01');
});
