import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { choir, day, state, settings as agendaSettings, task, tr } from '../domain/agenda.fixture';
import type { IcsTranslate } from '../domain/ics';
import type { FeedDetail } from '../domain/calItems';
import { withDefaults } from '../data/settings';
import { getLocal } from '../data/db';
import { fieldsOf } from '../data/doc';
import { FEED_REFRESH_MS, feedHash, feedHeld, feedId, feedOff, feedOn, feedText, reconcileFeed, regenerateFeed, uploadFeed } from './feed';
import { db, days, settings, tasks } from './store';
import { lastSyncAt, resetSyncStart, STALE_SYNC_MS, SYNC_GRACE_MS, syncOn, syncStale } from './sync';

const itr = tr as unknown as IcsTranslate;
const world = state({ tasks: [choir()], days: [day('2026-10-26', { launches: [] })] });
const text = (detail: FeedDetail, now = Date.parse('2026-10-20T08:00:00Z')) => feedText(world, agendaSettings(), '2026-10-20', detail, itr, now);

describe('the feed text', () => {
  it('has no step title unless asked, and no reminders', () => {
    const generic = text('times');
    expect(generic).toContain('BEGIN:VEVENT');
    expect(generic).not.toContain('Choir');
    expect(generic).not.toContain('Hill House');
    expect(generic).not.toContain('VALARM');
    expect(text('labels')).toContain('SUMMARY:Choir Hill House 602');
    expect(text('labels')).not.toContain('LOCATION');
  });

  it('carries fixed-time items only: no planned card, due step or all-day event', () => {
    const w = state({
      tasks: [task('dent', { title: 'Dentist', at: '09:15', due: '2026-10-22', dur: 45 }), task('plan', { title: 'Call the plumber' }), task('due', { title: 'Pay the bill', due: '2026-10-23' })],
      days: [day('2026-10-22', { plan: ['plan', 'dent'], launches: [{ t: '09:30', k: 'start' }] })],
    });
    const t = feedText(w, agendaSettings(), '2026-10-20', 'labels', itr, 0);
    expect(t.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(t).toContain('SUMMARY:Dentist');
    expect(t).not.toMatch(/plumber|bill|VALUE=DATE|TRANSPARENT/i);
  });

  it('carries neither a slot nor a deadline\'s time: only the step with an `at` is an event', () => {
    const slot = { day: '2026-10-22', at: '14:00', dur: 45 };
    const w = state({
      tasks: [task('dent', { title: 'Dentist', at: '09:15', due: '2026-10-22', dur: 45 }), task('rep', { title: 'Write the council report', slot, due: '2026-10-22', dueAt: '17:00' })],
      days: [day('2026-10-22', { plan: ['rep', 'dent'] })],
    });
    for (const detail of ['times', 'labels', 'full'] as const) {
      const t = feedText(w, agendaSettings(), '2026-10-20', detail, itr, 0);
      expect(t.match(/BEGIN:VEVENT/g)).toHaveLength(1);
      expect(t).not.toMatch(/council|report|T140000|T170000/i);
    }
  });

  it('leaves out dropped and done steps, one-off or standing, and their copies', () => {
    const w = state({
      tasks: [
        task('wa', { title: 'Open WhatsApp and answer your messages', template: true, weekdays: [1, 2, 3, 4, 5, 6, 7], at: '20:00', dur: 20, status: 'dropped' }),
        choir({ status: 'done' }),
        task('prep', { title: 'Prepare the guest room', at: '22:30', due: '2026-10-25', status: 'dropped' }),
        task('arrive', { title: 'Robin arrives', at: '09:00', due: '2026-10-26', status: 'done' }),
        task('gym', { title: 'Gym', template: true, weekdays: [3], at: '07:00' }),
        task('gym-c', { title: 'Gym', from: 'gym', at: '07:00', due: '2026-10-21', status: 'dropped' }),
        task('nour', { title: 'Go out with Nour', at: '20:00', due: '2026-10-28', dur: 120 }),
      ],
    });
    const t = feedText(w, agendaSettings(), '2026-10-20', 'labels', itr, 0);
    expect(t).not.toMatch(/WhatsApp|Choir|guest room|Robin/);
    expect(t).toContain('UID:fixed:nour:2026-10-28@');
    expect(t).not.toContain('UID:fixed:gym:2026-10-21@'); // the dropped copy takes that day's event away
    expect(t).toContain('UID:fixed:gym:2026-10-28@');
  });

  it('asks calendar apps to refresh every 15 minutes', () => {
    expect(text('times')).toMatch(/\r\nREFRESH-INTERVAL;VALUE=DURATION:PT15M\r\nX-PUBLISHED-TTL:PT15M\r\n/);
  });

  it('covers a week back to 45 days ahead', () => {
    const t = feedText(world, agendaSettings(), '2026-10-20', 'times', itr, 0);
    // Mondays in range: Oct 19 and 26, Nov 2, 9, 16, 23, 30; not Oct 12 or Dec 7.
    const starts = [...t.matchAll(/DTSTART;TZID=[^:]+:(\d{8})/g)].map(m => m[1]);
    expect(starts).toContain('20261019');
    expect(starts).toContain('20261130');
    expect(starts).not.toContain('20261012');
    expect(starts).not.toContain('20261207');
  });

  it('hashes the same when only DTSTAMP differs, and differently when the content does', async () => {
    const a = text('times', Date.parse('2026-10-20T08:00:00Z')), b = text('times', Date.parse('2026-10-20T09:30:00Z'));
    expect(a).not.toBe(b);
    expect(await feedHash(a)).toBe(await feedHash(b));
    expect(await feedHash(a)).not.toBe(await feedHash(text('labels')));
  });
});

describe('uploading', () => {
  const calls: { method: string; url: string; auth: string; body?: string }[] = [];
  beforeAll(() => {
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ method: init.method!, url, auth: (init.headers as Record<string, string>).Authorization!, body: init.body as string | undefined });
      return new Response('{}', { status: 200 });
    });
    settings.value = withDefaults({ relayUrl: 'http://localhost:8787' });
    tasks.value = new Map([['choir', { ...choir(), id: 'choir' } as never]]);
    days.value = new Map();
  });

  it('sends short names by default, skips an unchanged text, sends times only when chosen, and a new address replaces the old', async () => {
    await feedOn();
    const first = calls.at(-1)!;
    expect(first.method).toBe('PUT');
    expect(first.url).toBe(`http://localhost:8787/v1/feed/${feedId.value}`);
    expect(first.body).toContain('BEGIN:VCALENDAR');
    expect(first.body).toContain('Choir'); // short names are the default
    const n = calls.length;
    await uploadFeed();
    expect(calls.length).toBe(n); // same text apart from DTSTAMP: nothing sent

    settings.value = withDefaults({ relayUrl: 'http://localhost:8787', feedDetail: 'times' });
    await uploadFeed();
    expect(calls.at(-1)!.body).not.toContain('Choir');
    expect(calls.at(-1)!.body).toContain('Fixed time');

    const old = feedId.value!, oldAuth = calls[0]!.auth;
    await regenerateFeed();
    expect(feedId.value).not.toBe(old);
    const del = calls.at(-1)!;
    expect(del).toMatchObject({ method: 'DELETE', url: `http://localhost:8787/v1/feed/${old}`, auth: oldAuth });
    expect(calls.at(-2)!.url).toContain(feedId.value!);

    const cur = feedId.value!;
    await feedOff();
    expect(feedId.value).toBeNull();
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', url: `http://localhost:8787/v1/feed/${cur}` });
    expect(await getLocal(db, 'feed.secret')).toBe('');
    const m = calls.length;
    await uploadFeed();
    expect(calls.length).toBe(m);
  });

  it('says so when the relay could not delete the address, and deletes it at the next chance', async () => {
    await feedOn();
    const cur = feedId.value!, deletes = () => calls.filter(c => c.method === 'DELETE' && c.url.endsWith(cur)).length;
    const online = globalThis.fetch;
    vi.stubGlobal('fetch', async () => { throw new TypeError('offline'); });
    expect(await feedOff()).toBe(false);
    expect(feedId.value).toBeNull(); // off here all the same
    vi.stubGlobal('fetch', online);
    expect(deletes()).toBe(0);
    await uploadFeed(); // what every start does
    expect(deletes()).toBe(1);
    await uploadFeed();
    expect(deletes()).toBe(1);
    await feedOn();
    expect(await feedOff()).toBe(true);
  });

  it('writes an unchanged feed again after a week, so the relay never forgets one in use', async () => {
    await feedOn();
    const n = calls.length;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + FEED_REFRESH_MS - 60_000 });
    await uploadFeed();
    expect(calls.length).toBe(n);
    vi.setSystemTime(Date.now() + 120_000);
    await uploadFeed();
    expect(calls.length).toBe(n + 1);
    expect(calls.at(-1)!.method).toBe('PUT');
    await uploadFeed();
    expect(calls.length).toBe(n + 1);
    vi.useRealTimers();
    await feedOff();
  });
});

describe('one feed for the list', () => {
  const calls: { method: string; url: string; auth: string; body?: string }[] = [];
  const RELAY = 'http://localhost:8787';
  const stored = async () => { const d = await db.table('meta').get('settings'); return d ? (fieldsOf(d) as Record<string, unknown>).feedShared : undefined; };
  const other = { fid: 'O'.repeat(32), secret: 'S'.repeat(43), app: 'https://app.example/', zone: 'Africa/Cairo' };
  const setShared = (feedShared: unknown) => { settings.value = withDefaults({ relayUrl: RELAY, feedShared } as never); };
  beforeAll(() => {
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ method: init.method!, url, auth: (init.headers as Record<string, string>).Authorization!, body: init.body as string | undefined });
      return new Response('{}', { status: 200 });
    });
  });

  it('switching on shares a new feed with the list: its id, secret, the app address and this device\'s zone', async () => {
    setShared(null);
    await feedOn();
    const f = await stored() as Record<string, string>;
    expect(f.fid).toBe(feedId.value);
    expect(f.secret).toBe(await getLocal(db, 'feed.secret'));
    expect(typeof f.zone).toBe('string');
    await feedOff();
    expect(await stored()).toBe('off');
  });

  it('a device with a feed of its own adopts the list\'s and points its old address at it', async () => {
    setShared(null);
    await feedOn();
    const mine = feedId.value!, mySecret = (await getLocal<string>(db, 'feed.secret'))!;
    setShared(other);
    calls.length = 0;
    await reconcileFeed();
    expect(feedId.value).toBe(other.fid);
    expect(await getLocal(db, 'feed.secret')).toBe(other.secret);
    await uploadFeed();
    const alias = calls.find(c => c.method === 'POST')!;
    expect(alias).toMatchObject({ url: `${RELAY}/v1/feed/${mine}/alias`, auth: 'Bearer ' + mySecret });
    expect(JSON.parse(alias.body!)).toEqual({ to: other.fid });
    expect(calls.at(-1)).toMatchObject({ method: 'PUT', url: `${RELAY}/v1/feed/${other.fid}`, auth: 'Bearer ' + other.secret });
    expect(await getLocal(db, 'feed.alias')).toEqual([]);
  });

  it('a device that was off adopts the list\'s feed with no alias, and switches off when another device does', async () => {
    setShared('off');
    await reconcileFeed();
    expect(feedId.value).toBeNull();
    calls.length = 0;
    setShared(other);
    await reconcileFeed();
    expect(feedId.value).toBe(other.fid);
    setShared('off');
    await reconcileFeed();
    expect(feedId.value).toBeNull();
    expect(calls.find(c => c.method === 'POST')).toBeUndefined();
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', url: `${RELAY}/v1/feed/${other.fid}` });
  });

  it('a device whose sync has not caught up holds the upload back, then sends it after a sync', async () => {
    setShared(other);
    await reconcileFeed();
    resetSyncStart(Date.now());
    syncOn.value = true;
    lastSyncAt.value = Date.now() - 2 * 86_400_000;
    calls.length = 0;
    await uploadFeed(true);
    expect(calls).toHaveLength(0);
    expect(feedHeld.value).toBe(true);
    lastSyncAt.value = Date.now() + 1;
    expect(feedHeld.value).toBe(false);
    await uploadFeed(true);
    expect(calls.at(-1)).toMatchObject({ method: 'PUT', url: `${RELAY}/v1/feed/${other.fid}` });
    syncOn.value = false;
  });

  it('asks the person to act only when sync has had its chance and the copy is hours old', () => {
    const t0 = Date.now();
    resetSyncStart(t0);
    syncOn.value = true;
    lastSyncAt.value = t0 - STALE_SYNC_MS - 60_000;
    expect(syncStale(t0 + 1000)).toBe(false); // the first round is still running
    expect(syncStale(t0 + SYNC_GRACE_MS + 1000)).toBe(true);
    lastSyncAt.value = t0 - 3600_000;
    expect(syncStale(t0 + SYNC_GRACE_MS + 1000)).toBe(false); // an hour old: not worth a word
    lastSyncAt.value = t0 + 5000;
    expect(syncStale(t0 + SYNC_GRACE_MS + 1000)).toBe(false); // synced since the start
    syncOn.value = false;
    lastSyncAt.value = null;
  });
});
