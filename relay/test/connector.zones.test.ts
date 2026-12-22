// A card on another time zone's clock (docs/dev/time-zones.md): the person is in Dubai (UTC+4), some cards are in Tokyo (UTC+9), five hours
// ahead all year. The connector shows the person's hour with the stored one beside it, and a change is written on the card's own clock.
import { beforeAll, describe, expect, it } from 'vitest';
import { newApp, signIn, switchOn, tool, type App } from './connector';

const DAY = 86_400_000;
// The day in Dubai, by the day-start rule (05:00).
const at = (n: number) => new Date(Date.now() - 1 * 3_600_000 + n * DAY).toISOString().slice(0, 10);
const D2 = at(2), D3 = at(3), D4 = at(4);
const EVERY = [1, 2, 3, 4, 5, 6, 7];
const task = (title: string, o: Record<string, unknown> = {}) => ({
  title, project: 'p1', suit: 'H', kind: 'task', urgent: false, important: true, due: null, est: 20, est0: null, estBy: 'me', status: 'open', doneDay: null, doneAt: null,
  started: null, resume: null, carried: 0, where: 'any', template: false, note: '', order: 1, created: '2026-10-01T00:00:00.000Z', src: 'page', ...o,
});

let app: App;
let access: string;
const titled = (title: string) => [...app.device.docs.get('tasks')!.values()].find(t => t.title === title);
const seen = async (name: string, args: Record<string, unknown> = {}) => (await tool(access, name, args)).text;
const confirm = (text: string) => seen('apply_changes', { confirm: /"confirm": "(c\w+)"/.exec(text)![1]! });

beforeAll(async () => {
  app = await newApp('app00031');
  const d = app.device;
  d.add('meta', 'settings', { dayStart: '05:00', urgencyDays: 21, here: 'dubai' });
  d.add('places', 'dubai', { name: 'Dubai', timeZone: 'Asia/Dubai', order: 1 });
  d.add('places', 'tokyo', { name: 'Tokyo', timeZone: 'Asia/Tokyo', order: 2 });
  d.add('projects', 'p1', { name: 'Trips', suit: 'H', where: 'any', goal: null, goalBy: null, due: null, order: 1, status: 'active' });
  d.add('tasks', 'visa', task('Visa interview', { where: 'tokyo', due: D3, at: '15:00', dur: 30 }));
  d.add('tasks', 'gym', task('Early gym', { where: 'tokyo', template: true, weekdays: EVERY, at: '08:00', dur: 60 })); // 03:00 in Dubai: still the day before
  await app.sync();
  access = (await signIn((await switchOn(app)).body.code)).access;
});

describe('reading', () => {
  it('an appointment is at the person\'s hour, with its own clock beside it', async () => {
    const day = await seen('get_day', { date: D3 });
    expect(day).toContain('10:00 (30m) visa | Visa interview');
    expect(day).toContain(`(its own clock: ${D3} at 15:00 Asia/Tokyo)`);
    const one = await seen('get_task', { id: 'visa' });
    expect(one).toContain('at: 10:00 for 30m');
    expect(one).toContain('time zone: Asia/Tokyo');
  });

  it('a series says whose clock it keeps, and shows on the day it is for the person', async () => {
    expect(await seen('query_tasks', { standing: true })).toContain('every day at 08:00 Asia/Tokyo time');
    expect(await seen('get_day', { date: D2 })).toMatch(/03:00 \(1h00\) gym \| Early gym/);
  });
});

describe('writing', () => {
  it('`at` is on the card\'s own clock, and the diff says both hours before the yes', async () => {
    const r = await seen('apply_changes', { changes: [{ op: 'task.update', id: 'visa', set: { at: '16:00' } }, { op: 'task.create', set: { title: 'Dinner with Rin', where: 'tokyo', due: D3, at: '20:00' } }] });
    expect(r).toContain(`Time zone: Visa interview is at 16:00 on ${D3} in Asia/Tokyo, which is 11:00 on`);
    expect(r).toContain(`Time zone: Dinner with Rin is at 20:00 on ${D3} in Asia/Tokyo, which is 15:00 on`);
    await confirm(r);
    await app.sync();
    expect(titled('Visa interview')).toMatchObject({ due: D3, at: '16:00' });
    expect(titled('Dinner with Rin')).toMatchObject({ due: D3, at: '20:00', where: 'tokyo' });
    expect(titled('Dinner with Rin')!.timeZone ?? null).toBeNull(); // its place says it
  });

  it('a zone can be named; without a place or a zone, a time keeps the zone of the place the person is in that day', async () => {
    await seen('apply_changes', { changes: [{ op: 'task.create', set: { title: 'Call Paris', due: D3, at: '10:00', timeZone: 'Europe/Paris' } }] });
    await seen('apply_changes', { changes: [{ op: 'task.create', set: { title: 'Call the bank', due: D3, at: '12:00' } }] });
    await seen('apply_changes', { changes: [{ op: 'task.create', set: { title: 'Odd zone', due: D3, at: '12:00', timeZone: 'Mars/Base' } }] });
    await app.sync();
    expect(titled('Call Paris')).toMatchObject({ at: '10:00', timeZone: 'Europe/Paris' });
    expect(titled('Call the bank')).toMatchObject({ at: '12:00', timeZone: 'Asia/Dubai' });
    expect(titled('Odd zone')).toMatchObject({ at: '12:00', timeZone: 'Asia/Dubai' }); // a zone nobody knows is not kept
  });

  it('a day of a series is called off by the day it is for the person', async () => {
    await confirm(await seen('apply_changes', { changes: [{ op: 'task.drop', id: 'gym', day: D4 }, { op: 'task.update', id: 'visa', set: { note: 'Bring the photo' } }] }));
    expect(await seen('get_day', { date: D4 })).not.toContain('Early gym');
    expect(await seen('get_day', { date: at(5) })).toContain('Early gym');
    expect(await seen('get_day', { date: D3 })).toContain('Early gym');
    await app.sync();
    // Its copy is named and dated by the series' own calendar, a day later.
    expect(app.device.docs.get('tasks')!.get('gym-' + at(5))).toMatchObject({ from: 'gym', due: at(5), status: 'dropped' });
  });
});
