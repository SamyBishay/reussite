import { expect, it } from 'vitest';
import { edited } from './edited';

interface Doc { name: string; note?: string | null; days?: number[] | null }
const opened: Doc = { name: 'Louise', note: 'Closed on Monday' };

it('writes what the person changed in the form, and nothing else', () => {
  expect(edited<Doc>({ name: 'Louise', note: 'Closed on Tuesday' }, opened, opened)).toEqual({ note: 'Closed on Tuesday' });
  expect(edited<Doc>({ name: 'Louise', note: null }, opened, opened)).toEqual({ note: null });
  expect(edited<Doc>({ ...opened, days: null }, opened, opened)).toEqual({});
});

it('does not put back what changed elsewhere while the form was open', () => {
  const now: Doc = { name: 'Chez Louise', note: 'Closed on Monday', days: [1, 3] };
  expect(edited<Doc>({ name: 'Louise', note: 'Ring twice', days: null }, opened, now)).toEqual({ note: 'Ring twice' });
});

it('writes the person’s value when both changed the same field, and nothing when they agree', () => {
  expect(edited<Doc>({ name: 'Louise B' }, opened, { ...opened, name: 'Chez Louise' })).toEqual({ name: 'Louise B' });
  expect(edited<Doc>({ name: 'Chez Louise' }, opened, { ...opened, name: 'Chez Louise' })).toEqual({});
});
