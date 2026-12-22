import { it, expect } from 'vitest';
import { captureChanges, captureFormat, capturePrompt, captureSchema } from './capture';
import { readChangeSet } from './changeset';

it('keeps work and deadline dates separate, maps appointments, and permits only creates', () => {
  const due = '2026-11-20', day = '2026-11-19';
  const items = captureSchema.parse({ cards: [
    { title: ' Écrire ', slot: { day, at: '14:00' }, due, dueAt: '17:00' },
    { title: 'Dentist', appointment: { day, at: '09:00', dur: 45 } },
  ] });
  const cs = captureChanges(items);
  expect(cs.changes).toEqual([
    { op: 'task.create', set: { title: 'Écrire', slot: { day, at: '14:00', dur: 30 }, due, dueAt: '17:00' } },
    { op: 'task.create', set: { title: 'Dentist', due: day, at: '09:00', dur: 45 } },
  ]);
  expect(readChangeSet(cs).ok).toBe(true);
  expect(capturePrompt(day, '08:55', '05:00')).toContain(day);
  expect(captureFormat().json_schema.schema.additionalProperties).toBe(false);
});
it('rejects the whole reply for invalid dates, unsafe commands, missing days or contradictory roles', () => {
  const slot = { day: '2026-11-19', at: '09:00' };
  for (const bad of [{ op: 'task.drop', id: 'a' }, { due: '2026-02-30' }, { dueAt: '14:00' }, { slot, appointment: slot },
    { slot: { ...slot, at: '26:30' } }, { appointment: slot, due: '2026-11-23' }, { link: 'https://example.org' }]) {
    expect(captureSchema.safeParse({ cards: [{ title: 'A' }, { title: 'B', ...bad }] }).success).toBe(false);
  }
});
