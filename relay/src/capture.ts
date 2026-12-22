// POST /v1/capture: notes in, proposed cards out (docs/dev/assisted-parsing.md). Workers AI runs the model on the owner's
// account, for everyone, with no key and no sign-in. So: only the app's origins, one fixed prompt, a limit per address and a
// day's total kept under the free allowance. The notes are held only for the call: never stored, never logged.
import { captureRequestSchema, capturePrompt, readCapture, CAPTURE_LIMIT, CAPTURE_MODEL } from '../../src/ai/capture';
import { extractJson } from '../../src/ai/json';
import { b64uEncode } from '../../src/sync/bytes';
import type { Env } from './env';
import { fail, json, readJson } from './http';
import { captureIpLimit, captureIpDayLimit, captureNeurons, clientIp, countKey } from './limits';
import { limited } from './sync';

const DAY = 86_400_000;
const MAX_TOKENS = 4096;
/** Neurons per million tokens of this model, in and out (Workers AI pricing), for a call that reports no usage. */
const NEURONS_IN = 9091 / 1e6, NEURONS_OUT = 27273 / 1e6;

interface Reply { choices?: { message?: { content?: unknown }; finish_reason?: string }[]; usage?: { neurons?: number; prompt_tokens?: number; completion_tokens?: number } }

/** The address for the day's count: an IPv6 home has a whole /64, and what is stored is a keyed hash that changes daily. */
async function addressKey(env: Env, ip: string, day: number): Promise<string> {
  const net = ip.includes(':') ? ip.split('::')[0]!.split(':').slice(0, 4).join(':') : ip;
  const bytes = new TextEncoder().encode(`capture|${day}|${net}|${env.CONNECTOR_WRAP_KEY}`);
  return b64uEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).slice(0, 22);
}
const add = (env: Env, day: number, key: string, n: number) =>
  env.DB.prepare('INSERT INTO capture_use (day, key, n) VALUES (?1, ?2, ?3) ON CONFLICT (day, key) DO UPDATE SET n = n + ?3 RETURNING n').bind(day, key, n).first<{ n: number }>();

/** Cloudflare's own "the free allocation is used" (error 4006). */
const spent = (e: unknown) => /\b4006\b|daily free allocation/i.test(String((e as Error)?.message ?? e));

async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('timeout')), ms); })]); }
  finally { clearTimeout(timer); }
}

export async function handleCapture(req: Request, env: Env, wait = 10_000): Promise<Response> {
  if (req.method !== 'POST') return fail('not_found', 404);
  // Browsers always send it on this call; a client that sends none is not the app.
  if (!req.headers.get('Origin')) return fail('origin_not_allowed', 403);
  const body = await readJson(req, CAPTURE_LIMIT * 6 + 200);
  if (body === 'too_large') return fail('too_large', 413);
  const parsed = captureRequestSchema.safeParse(body);
  if (!parsed.success) return fail('bad_request', 400);
  const { text, day: today, now } = parsed.data;

  const at = Date.now(), day = Math.floor(at / DAY), ip = clientIp(req);
  if (!(await countKey(env, 'capture-ip:' + ip, at, captureIpLimit(env)))) return limited();
  const total = await env.DB.prepare("SELECT n FROM capture_use WHERE day = ?1 AND key = 'all'").bind(day).first<{ n: number }>();
  if ((total?.n ?? 0) >= captureNeurons(env)) return fail('used_up', 429);
  if (((await add(env, day, await addressKey(env, ip, day), 1))?.n ?? 1) > captureIpDayLimit(env)) return fail('used_up', 429);

  const system = capturePrompt(today, now);
  const input = {
    messages: [{ role: 'system', content: system }, { role: 'user', content: text }],
    temperature: 0, max_tokens: MAX_TOKENS,
    // Thinking takes half a minute and is no better here.
    chat_template_kwargs: { enable_thinking: false },
  };
  // The service now and then stalls or answers badly: one more try. Longer notes make longer replies.
  for (let tries = 0; tries < 2; tries++) {
    let used = ((system.length + text.length) / 3) * NEURONS_IN + (text.length / 2 + 100) * NEURONS_OUT;
    try {
      const r = (await within(wait + text.length * 15, env.AI.run(CAPTURE_MODEL as Parameters<Ai['run']>[0], input as never))) as Reply;
      const u = r.usage;
      if (u) used = u.neurons ?? (u.prompt_tokens ?? 0) * NEURONS_IN + (u.completion_tokens ?? 0) * NEURONS_OUT;
      const choice = r.choices?.[0], content = choice?.message?.content;
      // A reply cut at the limit is not all of the notes.
      const cards = typeof content === 'string' && choice?.finish_reason !== 'length' ? readCapture(extractJson(content)) : null;
      if (cards) return json(cards);
    } catch (e) {
      if (spent(e)) { used = captureNeurons(env); return fail('used_up', 429); }
    } finally {
      await add(env, day, 'all', used);
    }
  }
  return fail('ai_failed', 502);
}
