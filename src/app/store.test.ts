import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { applyUndo, createDoc, db, exchanges, getClock, memory, projects, days, recordWrites, removeDoc, saveSettings, settings, start, tasks, update } from './store';
import { carry, dayPatch, finishTask, placeStandingToday, removeToday, setFirst, skipStanding } from './actions';
import { newTaskFields } from '../domain/effects';
import { dexieSyncStore } from '../data/syncstore';
import { decodeBatch, encodeBatch } from '../sync/wire';
import { openFromText, sealToText } from '../sync/crypto';
import { deriveKeys, generateKey } from '../sync/keys';
import { SCHEMA_VERSION } from '../data/schema';
import { create, merge } from '../data/doc';
import { createClock, tick } from '../data/hlc';
import { copyId } from '../domain/standing';

describe('memory and exchanges in the store', () => {
  it('mirrors notes and exchanges as signals, filled with defaults, and a removed one leaves the signal', async () => {
    await start();
    const id = await createDoc('memory', { name: 'Ibrahim' });
    await createDoc('exchanges', { at: '2026-10-20T09:00:00Z', text: 'hi' }, 'e1');
    await new Promise(r => setTimeout(r, 30));
    expect(memory.value.get(id)).toMatchObject({ id, name: 'Ibrahim', kind: 'topic', aliases: [], lines: [], private: false });
    expect(exchanges.value.get('e1')).toMatchObject({ text: 'hi', turns: [], changes: [], undo: {}, undone: [], src: 'home' });
    await update('memory', id, { lines: [{ id: 'l0', text: 'one', at: '', by: 'me' }] });
    await new Promise(r => setTimeout(r, 30));
    expect(memory.value.get(id)!.lines).toHaveLength(1);
    await removeDoc('memory', id);
    await new Promise(r => setTimeout(r, 30));
    expect(memory.value.has(id)).toBe(false);
  });
});

const settle = () => new Promise(r => setTimeout(r, 40));

it('carries ordinary store and action causes through encrypted sync without mixing field clocks', async () => {
  await start();
  const id = '2026-11-27';
  await createDoc('days', { date: id, plan: ['card'], closed: null }, id);
  await settle();
  await removeToday('card', id);
  await update('days', id, { closed: '2026-11-27T18:00:00Z' });

  const sync = dexieSyncStore(db, getClock);
  const { out } = await sync.outgoing!('', false);
  const docs = out.docs.filter(e => e.c === 'days' && e.d.id === id);
  const keys = await deriveKeys(generateKey());
  const blob = await sealToText(keys, encodeBatch({ v: SCHEMA_VERSION, device: getClock().node, docs }), { lean: true });
  const decoded = decodeBatch(await openFromText(keys, blob)).docs[0]!;
  expect(decoded.d.plan).toEqual([]);
  expect(decoded.causes).toEqual({
    [decoded.d._hlc.date!]: 'createDoc',
    [decoded.d._hlc.plan!]: 'removeToday',
    [decoded.d._hlc.closed!]: 'update',
  });
});

describe('recording writes for Undo', () => {
  it('records a finished repeating step (the step, its session, the next one) and puts it all back', async () => {
    await start();
    const now = new Date().toISOString();
    const day = new Date().toISOString().slice(0, 10);
    await createDoc('projects', { name: 'Plants', suit: 'C', where: 'any', goal: null, goalBy: null, due: null, order: 1, status: 'active' }, 'pr1');
    await createDoc('tasks', newTaskFields('Water', 'C', 'pr1', { due: day, repeat: { every: 1, unit: 'week', from: 'due' } }, new Map(), now, 1), 'w1');
    await settle();

    const { undo } = await recordWrites(async () => {
      await finishTask(tasks.value.get('w1')!, 10);
      await update('projects', 'pr1', { status: 'done' }); // finishTask does this itself when the last step of a project is done
    });
    await settle();
    expect(tasks.value.get('w1')!.status).toBe('done');
    expect(projects.value.get('pr1')!.status).toBe('done');
    const kinds = undo.map(u => u.c + (u.created ? '+' : '~'));
    expect(kinds).toEqual(expect.arrayContaining(['tasks~', 'sessions+', 'tasks+', 'projects~']));
    const next = undo.find(u => u.c === 'tasks' && u.created)!.id;
    expect(tasks.value.get(next)).toBeTruthy();

    // A write made after the recording ended is not in it.
    const before = undo.length;
    await update('tasks', 'w1', { note: 'later' });
    expect(undo).toHaveLength(before);

    const r = await applyUndo(undo);
    await settle();
    expect(r.restored).toBeGreaterThan(0);
    expect(tasks.value.get('w1')).toMatchObject({ status: 'open', note: 'later' });
    expect(projects.value.get('pr1')!.status).toBe('active');
    expect(tasks.value.has(next)).toBe(false); // tombstoned, never hard-deleted
    expect((await db.table_('tasks').get(next))!._del).toBeTruthy();
  });

  it('leaves alone what changed since, and records nothing when no one is recording', async () => {
    await start();
    await createDoc('memory', { kind: 'person', name: 'Zed', aliases: [], lines: [], private: false, updated: '' }, 'mz');
    await settle();
    const { undo } = await recordWrites(() => update('memory', 'mz', { name: 'Zed K', updated: 'x' }));
    await update('memory', 'mz', { name: 'Zed Q' });
    const r = await applyUndo(undo);
    await settle();
    expect(r.kept).toBe(1);
    expect(memory.value.get('mz')).toMatchObject({ name: 'Zed Q', updated: '' });
  });
});

describe('one list per card', () => {
  it('a card put on a day’s list leaves every other day’s, and nothing else moves', async () => {
    await start();
    const now = new Date().toISOString();
    for (const id of ['oa', 'ob']) await createDoc('tasks', newTaskFields(id, 'C', null, {}, new Map(), now, 1), id);
    await createDoc('days', { date: '2030-01-01', plan: ['oa', 'ob'], launches: [] }, '2030-01-01');
    await createDoc('days', { date: '2030-01-03', plan: ['oa'], launches: [] }, '2030-01-03');
    await settle();
    await carry(['oa'], '2030-01-02');
    await settle();
    expect(days.value.get('2030-01-01')!.plan).toEqual(['ob']);
    expect(days.value.get('2030-01-03')!.plan).toEqual([]);
    expect(days.value.get('2030-01-02')!.plan).toEqual(['oa']);
    await setFirst('ob', '2030-01-02');
    await settle();
    expect(days.value.get('2030-01-01')!.plan).toEqual([]);
    expect(days.value.get('2030-01-02')!.plan).toEqual(['ob', 'oa']);
  });
});

describe('the first write of a day', () => {
  const at = async (k: string) => (await db.table_('days').get(k)) as unknown as Record<string, unknown> & { _hlc: Record<string, string>; _del?: string };

  it('two at once keep both', async () => {
    await start();
    const k = '2031-02-01';
    await Promise.all([dayPatch(k, { plan: ['a', 'b'] }), dayPatch(k, { checkin: '2031-02-01T08:00:00Z' })]);
    expect(await at(k)).toMatchObject({ plan: ['a', 'b'], checkin: '2031-02-01T08:00:00Z' });
    await Promise.all([saveSettings({ dayStart: '07:30' }), saveSettings({ eveningAt: '21:30' })]);
    await settle();
    expect(settings.value).toMatchObject({ dayStart: '07:30', eveningAt: '21:30' });
  });

  it('writes only what was said, so nothing another device set before is emptied; the screen still reads whole days', async () => {
    await start();
    const k = '2031-02-02';
    await dayPatch(k, { pick: 'a' });
    const here = await at(k);
    expect(Object.keys(here._hlc).sort()).toEqual(['date', 'pick']);
    await settle();
    expect(days.value.get(k)).toMatchObject({ date: k, pick: 'a', plan: [], launches: [], first: null, checkin: null, closed: null });
    // The evening before, on another device that this one had not heard from yet.
    const other = create(k, { date: k, plan: ['a', 'b'], first: { id: 'a', title: 'A' } }, SCHEMA_VERSION, tick(createClock('laptop01'), Date.now() - 36_000_00));
    expect(merge(here as never, other as never)).toMatchObject({ pick: 'a', plan: ['a', 'b'], first: { id: 'a' } });
  });

  it('undone and planned again, a day keeps its new plan after a sync', async () => {
    await start();
    const k = '2031-02-03';
    const { undo } = await recordWrites(() => dayPatch(k, { plan: ['a'] }));
    const elsewhere = await at(k); // another device has it by now
    await settle();
    await applyUndo(undo);
    const undone = await at(k);
    expect(undone._del).toBeUndefined();
    expect(undone.plan).toEqual([]);
    const elsewhereUndone = merge(elsewhere as never, undone as never);
    await dayPatch(k, { plan: ['b'] });
    const synced = merge(elsewhereUndone, (await at(k)) as never) as unknown as Record<string, unknown>;
    expect(synced._del).toBeUndefined();
    expect(synced.plan).toEqual(['b']);
  });
});

describe('a series and its copy of a day', () => {
  const series = (id: string) => createDoc('tasks', newTaskFields('Choir ' + id, 'C', null, { template: true, weekdays: [1, 2, 3, 4, 5, 6, 7], at: '23:58', dur: 1 }, new Map(), new Date().toISOString(), 1), id);

  it('a day called off and undone has its card again, on this device and on the others', async () => {
    await start();
    await series('ch1');
    await settle();
    const k = '2031-03-03', id = copyId('ch1', k);
    const { undo } = await recordWrites(() => skipStanding('ch1', k));
    expect((await db.table_('tasks').get(id))!.status).toBe('dropped');
    await settle();
    await applyUndo(undo);
    const copy = (await db.table_('tasks').get(id))!;
    expect(copy._del).toBeUndefined();
    expect(copy).toMatchObject({ status: 'open', due: k, from: 'ch1' });
  });

  it('a copy another device already called off is not made again over it', async () => {
    await start();
    await series('ch2');
    await settle();
    const now = new Date(), k = (await import('./store')).today.value, id = copyId('ch2', k);
    // It arrived by sync a moment ago: stored, and not on the screen yet.
    await db.table_('tasks').put(create(id, { ...newTaskFields('Choir ch2', 'C', null, { from: 'ch2', due: k, at: '23:58', status: 'dropped' }, new Map(), now.toISOString(), 1) }, SCHEMA_VERSION, tick(createClock('laptop01'))) as never);
    await placeStandingToday();
    expect((await db.table_('tasks').get(id))!.status).toBe('dropped');
    await createDoc('tasks', { title: 'x', status: 'open' }, id);
    expect((await db.table_('tasks').get(id))!).toMatchObject({ title: 'Choir ch2', status: 'dropped' });
  });
});
