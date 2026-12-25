// The counters (src/limits.ts): what they allow, what they write, and what they keep of an address.
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { handle } from '../src/index';
import worker from '../src/index';
import { count, countAddress, network, retryAfter, weightOf } from '../src/limits';
import { prune } from '../src/tick';
import { BASE, blobOf, call, freshMinute, newSpace, push, url } from './helpers';

const E = env as unknown as Env;
const MIN = 60_000, DAY = 86_400_000;
const NOON = Math.floor(Date.now() / DAY) * DAY + DAY / 2; // a fixed clock: no minute ends under a test
const rows = async () => (await env.DB.prepare('SELECT key, win, n, minute, k FROM rate ORDER BY key').all<{ key: string; win: number; n: number; minute: number; k: number }>()).results;
const from = (ip: string) => new Request(BASE, { headers: { 'CF-Connecting-IP': ip } });
beforeEach(async () => { await env.DB.exec('DELETE FROM rate'); });

describe('counting', () => {
  it('a minute and a day, in one row, and nothing is written once over', async () => {
    const limit = { minute: 3, day: 5 };
    const got: string[] = [];
    for (let i = 0; i < 5; i++) got.push(await count(E, 'a', NOON, limit));
    expect(got).toEqual(['ok', 'ok', 'ok', 'minute', 'minute']);
    expect(await rows()).toMatchObject([{ key: 'a', n: 3, k: 3 }]); // the refused ones left it as it was
    // The next minute starts a new count; the day's goes on, and then stops it for the rest of the day.
    for (let i = 0; i < 3; i++) got.push(await count(E, 'a', NOON + MIN, limit));
    expect(got.slice(5)).toEqual(['ok', 'ok', 'day']);
    expect(await count(E, 'a', NOON + 9 * MIN, limit)).toBe('day');
    expect(await rows()).toMatchObject([{ key: 'a', n: 5, k: 2 }]);
    expect(await count(E, 'a', NOON + DAY, limit)).toBe('ok');
    expect(await count(E, 'b', NOON, limit)).toBe('ok'); // another key is another count
  });

  it('a refused request writes no row at all', async () => {
    await count(E, 'a', NOON, { minute: 1 });
    let written = 0;
    const counted = new Proxy(env.DB, {
      get(t, p) {
        if (p !== 'prepare') { const v = Reflect.get(t, p, t); return typeof v === 'function' ? v.bind(t) : v; }
        // `first` hides how many rows a statement wrote; `all` says it.
        return (sql: string) => ({ bind: (...a: unknown[]) => ({ first: async () => { const r = await t.prepare(sql).bind(...a).all(); written += r.meta.rows_written; return r.results[0] ?? null; } }) });
      },
    });
    for (let i = 0; i < 20; i++) expect(await count({ ...E, DB: counted }, 'a', NOON, { minute: 1 })).toBe('minute');
    expect(written).toBe(0);
    expect(await count({ ...E, DB: counted }, 'a', NOON + MIN, { minute: 1 })).toBe('ok');
    expect(written).toBeGreaterThan(0); // and the counter above does see a write
  });

  it('a large body uses more of the day', async () => {
    expect([weightOf(0), weightOf(24_999), weightOf(25_000), weightOf(1_400_000)]).toEqual([1, 1, 2, 57]);
    expect(await count(E, 'a', NOON, { minute: 9, day: 60 }, 57)).toBe('ok');
    expect(await count(E, 'a', NOON, { minute: 9, day: 60 }, 57)).toBe('ok'); // begun under the limit
    expect(await count(E, 'a', NOON, { minute: 9, day: 60 })).toBe('day');
  });

  it('says when to come back', () => {
    expect(retryAfter('minute', NOON)).toBe(60);
    expect(retryAfter('day', NOON)).toBe(DAY / 2 / 1000);
  });
});

describe('addresses', () => {
  it('are kept only as a keyed hash, another one every day', async () => {
    await countAddress(from('203.0.113.9'), E, 'ip', NOON, { minute: 9 });
    await countAddress(from('203.0.113.9'), E, 'ip', NOON + DAY, { minute: 9 });
    await countAddress(from('203.0.113.9'), { ...E, CONNECTOR_WRAP_KEY: 'another' }, 'ip', NOON, { minute: 9 });
    const keys = (await rows()).map(r => r.key);
    expect(new Set(keys).size).toBe(3);
    for (const k of keys) expect(k).toMatch(/^ip:[\w-]{22}$/);
  });

  it('an IPv6 network counts as one, however it is written', async () => {
    expect(network('203.0.113.9')).toBe('203.0.113.9');
    expect(network('2001:db8:1:2::1')).toBe(network('2001:0db8:0001:0002:9:9:9:9'));
    expect(network('2001:db8::1')).toBe('2001:db8:0:0');
    expect(network('::1')).toBe('0:0:0:0');
    expect(network('2001:db8:1:3::1')).not.toBe(network('2001:db8:1:2::1'));
    const limit = { minute: 2 };
    expect(await countAddress(from('2001:db8:1:2::1'), E, 'x', NOON, limit)).toBe('ok');
    expect(await countAddress(from('2001:db8:1:2::2'), E, 'x', NOON, limit)).toBe('ok');
    expect(await countAddress(from('2001:db8:1:2::3'), E, 'x', NOON, limit)).toBe('minute');
    expect(await countAddress(from('2001:db8:1:3::1'), E, 'x', NOON, limit)).toBe('ok');
  });

  it('no request leaves one in the database', async () => {
    const k = await newSpace(), ip = '198.51.100.23';
    await push(k, 'dev1', { ip });
    await call('POST', url(k, '/inbox'), k, { auth: false, ip, body: { blob: 'A'.repeat(60) } });
    await call('GET', '/cal/' + 'x'.repeat(32) + '.ics', k, { ip }).catch(() => undefined); // answers in plain text
    const all = await rows();
    expect(all.length).toBeGreaterThan(3);
    expect(JSON.stringify(all)).not.toContain(ip);
  });

  it('the hourly clean-up drops yesterday\u2019s counts, and those of before migration 0013', async () => {
    const today = Math.floor(NOON / DAY);
    for (const [key, win] of [['old', today - 1], ['now', today], ['soon', today + 1], ['minute', Math.floor(NOON / MIN)]] as const) await env.DB.prepare('INSERT INTO rate (key, win, n) VALUES (?1, ?2, 1)').bind(key, win).run();
    await prune(E, NOON);
    expect((await rows()).map(r => r.key)).toEqual(['now', 'soon']);
  });
});

describe('what a stranger can use up', () => {
  it('one address makes so many spaces a day; an existing one goes on', async () => {
    const o = { ip: '198.51.100.30', env: { RATE_SPACE_NEW_PER_DAY: '2' } };
    const mine = await newSpace();
    expect((await push(mine, 'dev1', o)).status).toBe(201);
    expect((await push(await newSpace(), 'dev1', o)).status).toBe(201);
    const refused = await push(await newSpace(), 'dev1', o);
    expect(refused).toMatchObject({ status: 429, body: { error: 'rate_limited' } });
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect((await push(mine, 'dev1', o)).status).toBe(201);
    expect((await push(await newSpace(), 'dev1', { ...o, ip: '198.51.100.31' })).status).toBe(201);
  });

  it('no new space once the database is nearly full; the decks already there go on', async () => {
    const o = { ip: '198.51.100.33', env: { NEW_SPACE_MAX_DB_BYTES: '1' } }, mine = await newSpace(), other = await newSpace();
    expect((await push(mine, 'dev1', { ip: o.ip })).status).toBe(201);
    expect(await push(other, 'dev1', o)).toMatchObject({ status: 507, body: { error: 'storage_full' } });
    expect(await env.DB.prepare('SELECT 1 FROM spaces WHERE id = ?1').bind(other.spaceId).first()).toBeNull();
    expect((await push(mine, 'dev1', o)).status).toBe(201);
    expect((await push(other, 'dev1', { ip: o.ip })).status).toBe(201); // and with room again, it is made
  });

  it('one address stores so much a day, whatever the number of requests', async () => {
    const k = await newSpace(), o = { ip: '198.51.100.32', env: { RATE_IP_PER_DAY: '20' } };
    const big = await blobOf(k, { pad: Array.from({ length: 40_000 }, () => Math.random().toString(36).slice(2, 12)).join('') }); // about 15 of the 20 (it compresses a little)
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) codes.push((await push(k, 'dev1', { ...o, body: { device: 'dev1', blob: big } })).status);
    expect(codes).toEqual([201, 201, 429]);
  });

  it('apps registering and sign-in pages asked for: per address, then for everyone, and none reaches KV once over', async () => {
    await freshMinute();
    const register = (ip: string, more: Partial<Env>) => worker.fetch(new Request(BASE + '/oauth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({ client_name: 'x', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none' }),
    }), { ...E, ...more }, { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext);
    const clients = async () => (await env.OAUTH_KV.list({ prefix: 'client:' })).keys.length;
    const had = await clients();
    const one = { RATE_SIGNIN_IP_PER_DAY: '2' };
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await register('198.51.100.40', one)).status);
    expect(codes).toEqual([201, 201, 429, 429]);
    expect(await clients()).toBe(had + 2);
    const all = { RATE_SIGNIN_ALL_PER_DAY: '3' };
    expect([(await register('198.51.100.41', all)).status, (await register('198.51.100.42', all)).status]).toEqual([201, 429]);
    expect(await clients()).toBe(had + 3);
    // The sign-in page draws on the same allowance: it, too, writes to KV for anyone who opens it.
    const id = (await env.OAUTH_KV.list({ prefix: 'client:' })).keys[0]!.name.slice('client:'.length);
    const q = new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', state: 's', resource: BASE + '/mcp' });
    const page = (more: Partial<Env>, lang = 'en') => handle(new Request(BASE + '/authorize?' + q, { headers: { 'CF-Connecting-IP': '198.51.100.43', 'Accept-Language': lang } }), { ...E, ...more });
    expect((await page({})).status).toBe(200);
    const over = await page(all, 'fr');
    expect(over.status).toBe(429);
    expect(await over.text()).toContain('Réessayez demain');
  });
});
