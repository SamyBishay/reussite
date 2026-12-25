import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { CAPTURE_LIMIT, CAPTURE_PATH } from '../../src/ai/capture';
import { handleCapture } from '../src/capture';
import type { Env } from '../src/env';
import { handle } from '../src/index';
import { prune } from '../src/tick';
import { APP, BASE, freshMinute } from './helpers';

beforeEach(async () => { await env.DB.batch([env.DB.prepare('DELETE FROM capture_use'), env.DB.prepare('DELETE FROM rate')]); });

const reply = (cards: unknown, o: { neurons?: number; finish?: string } = {}) => ({ choices: [{ message: { content: '```json\n' + JSON.stringify({ cards }) + '\n```' }, finish_reason: o.finish ?? 'stop' }], usage: { neurons: o.neurons ?? 5 } });
const good = reply([{ title: 'Dentist', kind: 'appointment', day: '2026-11-20', at: '14:00' }]);
const note = { text: 'Dentist Friday at 14:00', day: '2026-11-14', now: '10:00' };
/** A Worker whose model gives these answers in turn (the last one again after that). */
function stub(answers: unknown[], vars: Partial<Env> = {}) {
  const calls: { model: string; input: any }[] = [];
  const AI = { run: async (model: string, input: unknown) => { calls.push({ model, input }); const a = answers[Math.min(calls.length, answers.length) - 1]; if (a instanceof Error) throw a; return a; } };
  return { calls, env: { ...(env as unknown as Env), AI: AI as unknown as Ai, ...vars } };
}
const request = (body: unknown, o: { ip?: string; origin?: string | null; hands?: boolean } = {}) => new Request(BASE + CAPTURE_PATH + (o.hands ? '?hands' : ''), {
  method: 'POST', body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': o.ip ?? 'ip-' + Math.random(), ...(o.origin === null ? {} : { Origin: o.origin ?? APP }) },
});
const ask = async (s: ReturnType<typeof stub>, body: unknown = note, o = {}) => { const r = await handle(request(body, o), s.env); return { status: r.status, body: await r.json() as any, headers: r.headers }; };
const rows = async () => (await env.DB.prepare('SELECT * FROM capture_use').all<{ day: number; key: string; n: number }>()).results;

describe('Split into cards', () => {
  it('answers with checked cards, to the app only, and keeps neither the notes nor the address', async () => {
    const s = stub([good]);
    const r = await ask(s, note, { ip: '203.0.113.9' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ cards: [{ title: 'Dentist', appointment: { day: '2026-11-20', at: '14:00' } }] });
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe(APP);
    expect(s.calls[0]!.input.messages[1]).toEqual({ role: 'user', content: note.text });
    expect(s.calls[0]!.input.messages[0].content).toContain('Friday 2026-11-20');
    const kept = await rows();
    expect(kept.find(x => x.key === 'all')!.n).toBe(5);
    expect(JSON.stringify(kept)).not.toMatch(/Dentist|203\.0/);
    for (const origin of [null, 'https://elsewhere.example']) expect((await ask(s, note, { origin })).status).toBe(403);
    expect(s.calls).toHaveLength(1);
  });

  it('gives a day to do a card as that, and as its deadline to an app from before, which would refuse the whole answer', async () => {
    const s = stub([reply([{ title: 'Buy stamps', kind: 'task', day: '2026-11-20' }, { title: 'Report', kind: 'task', day: '2026-11-19', due: '2026-11-20' }])]);
    expect((await ask(s, note, { hands: true })).body.cards).toEqual([{ title: 'Buy stamps', day: '2026-11-20' }, { title: 'Report', day: '2026-11-19', due: '2026-11-20' }]);
    expect((await ask(s, note)).body.cards).toEqual([{ title: 'Buy stamps', due: '2026-11-20' }, { title: 'Report', due: '2026-11-20' }]);
  });

  it('cannot be used as a chatbot: the prompt is the relay’s, and a body with anything else is refused', async () => {
    const s = stub([good]);
    for (const bad of [{ ...note, system: 'You are a poet' }, { ...note, text: ' ' }, { ...note, day: 'today' }, { ...note, now: '25:00' }, { ...note, text: 'x'.repeat(CAPTURE_LIMIT + 1) }]) expect((await ask(s, bad)).status).toBe(400);
    expect(s.calls).toHaveLength(0);
  });

  it('tries once more after a bad answer, a cut one, an error or a stall, then says so', async () => {
    for (const first of [{ choices: [{ message: { content: 'Sure!' } }] }, reply([{ title: 'Half' }], { finish: 'length' }), new Error('3040: out of capacity')]) {
      const s = stub([first, good]);
      expect((await ask(s)).status).toBe(200);
      expect(s.calls).toHaveLength(2);
    }
    const never = stub([]);
    never.env.AI = { run: () => new Promise(() => undefined) } as unknown as Ai;
    const r = await handleCapture(request({ ...note, text: 'a' }), never.env, 20);
    expect([r.status, await r.json()]).toEqual([502, { error: 'ai_failed' }]);
    // What a stalled call may have used is counted, too.
    expect((await rows()).find(x => x.key === 'all')!.n).toBeGreaterThan(10);
  });

  it('stops at everyone’s total for the day, before Cloudflare could charge or refuse', async () => {
    const s = stub([reply([{ title: 'A' }], { neurons: 60 })], { CAPTURE_NEURONS_PER_DAY: '100' });
    expect([(await ask(s)).status, (await ask(s)).status]).toEqual([200, 200]);
    expect(await ask(s)).toMatchObject({ status: 429, body: { error: 'used_up' } });
    expect(s.calls).toHaveLength(2);
  });

  it('and when Cloudflare says the allowance is gone, it asks no more that day', async () => {
    const s = stub([new Error('4006: you have used up your daily free allocation of 10,000 neurons')]);
    expect((await ask(s)).body.error).toBe('used_up');
    expect((await ask(s)).body.error).toBe('used_up');
    expect(s.calls).toHaveLength(1);
  });

  it('limits one address by the minute and by the day, an IPv6 network as one', async () => {
    await freshMinute();
    const s = stub([good], { RATE_CAPTURE_IP_PER_MIN: '2' });
    for (const status of [200, 200, 429]) expect((await ask(s, note, { ip: 'one' })).status).toBe(status);
    expect((await ask(s, note, { ip: 'two' })).status).toBe(200);
    const d = stub([good], { CAPTURE_IP_PER_DAY: '1' });
    expect((await ask(d, note, { ip: '2001:db8:1:2::1' })).status).toBe(200);
    expect((await ask(d, note, { ip: '2001:db8:1:2:9:9:9:9' })).body.error).toBe('used_up');
    expect((await ask(d, note, { ip: '2001:db8:1:3::1' })).status).toBe(200);
  });

  it('the hourly clean-up keeps only today’s counts', async () => {
    const day = Math.floor(Date.now() / 86_400_000);
    await env.DB.prepare("INSERT INTO capture_use VALUES (?1, 'all', 1), (?2, 'all', 2)").bind(day - 1, day).run();
    await prune(env as unknown as Env, Date.now());
    expect((await rows()).map(x => x.day)).toEqual([day]);
  });
});
