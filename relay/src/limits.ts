// Rate limiting that fits the free plan. Per space: the counter lives on the space's own row and is bumped in the same
// statement as the write, so it costs no extra row (sync.ts `spaceSlot`). Everything else: one small D1 row per key and UTC
// day, holding the day's count and the current minute's. Only writes and failed sign-ins are counted, never reads. Once a key
// is over either limit nothing more is written for it, so a flood can't use up the day's row writes (100,000, everyone's).
// No address is stored: a key holds a hash of it, keyed with the relay's secret and different every day, and the hourly
// clean-up (tick.ts `prune`) deletes a day's rows once the day is over.
import { b64uEncode } from '../../src/sync/bytes';
import type { Env } from './env';

const MINUTE = 60_000;
export const DAY = 86_400_000;
const or = (v: string | undefined, d: number) => Number(v) || d;

/** How many in a minute, and in a UTC day (no `day`: as many as the minutes allow). */
export interface Limit { minute: number; day?: number }
/** Counted (`ok`), or over the limit and not counted: the minute's or the day's. */
export type Verdict = 'ok' | 'minute' | 'day';

export const spaceLimit = (env: Env) => or(env.RATE_SPACE_PER_MIN, 60);
/** Writes and failed sign-ins of one address. A large body counts for more (`weight`), so the day's limit also bounds what one address can store: about 100 MB. */
export const ipLimit = (env: Env): Limit => ({ minute: or(env.RATE_IP_PER_MIN, 120), day: or(env.RATE_IP_PER_DAY, 5000) });
/** Spaces made by one address. A person makes one, and another after Delete everywhere; a few friends may share a connection. */
export const newSpaceLimit = (env: Env): Limit => { const day = or(env.RATE_SPACE_NEW_PER_DAY, 20); return { minute: day, day }; };
/** The size of the whole database, in bytes, from which no new space is made: the free plan stops every write at 500 MB, and the room left is for the decks already here. */
export const newSpaceRoom = (env: Env) => or(env.NEW_SPACE_MAX_DB_BYTES, 400_000_000);

export const pairIpLimit = (env: Env): Limit => ({ minute: or(env.RATE_PAIR_IP_PER_MIN, 10), day: or(env.RATE_PAIR_IP_PER_DAY, 100) });
export const pairAllLimit = (env: Env): Limit => ({ minute: or(env.RATE_PAIR_ALL_PER_MIN, 60) });
/**
 * What anyone can make the relay write to KV without signing in: an app registering itself, and the sign-in page (each keeps its
 * request there). The free plan allows 1,000 KV writes a day, which the apps already connected need to renew their access, so
 * strangers get 400 of them in all. Per address it is loose: everyone who connects Claude registers from the same few of its servers.
 */
export const signInIpLimit = (env: Env): Limit => ({ minute: or(env.RATE_SIGNIN_IP_PER_MIN, 20), day: or(env.RATE_SIGNIN_IP_PER_DAY, 100) });
export const signInAllLimit = (env: Env): Limit => ({ minute: or(env.RATE_SIGNIN_ALL_PER_MIN, 60), day: or(env.RATE_SIGNIN_ALL_PER_DAY, 400) });

export const inboxIpLimit = (env: Env): Limit => ({ minute: or(env.RATE_INBOX_IP_PER_MIN, 10), day: or(env.RATE_INBOX_IP_PER_DAY, 200) });
export const inboxSpaceLimit = (env: Env): Limit => ({ minute: or(env.RATE_INBOX_SPACE_PER_MIN, 20) });

export const pushNewIpLimit = (env: Env): Limit => ({ minute: or(env.RATE_PUSH_NEW_IP_PER_MIN, 5), day: or(env.RATE_PUSH_NEW_IP_PER_DAY, 50) });
export const pushUpdateLimit = (env: Env): Limit => ({ minute: or(env.RATE_PUSH_UPDATE_PER_MIN, 10) });
export const pushScheduleLimit = (env: Env): Limit => ({ minute: or(env.RATE_PUSH_SCHEDULE_PER_MIN, 10) });
export const pushSendLimit = (env: Env): Limit => ({ minute: or(env.RATE_PUSH_SEND_PER_MIN, 3) });

export const feedNewIpLimit = (env: Env): Limit => ({ minute: or(env.RATE_FEED_NEW_IP_PER_MIN, 5), day: or(env.RATE_FEED_NEW_IP_PER_DAY, 50) });
export const feedPutLimit = (env: Env): Limit => ({ minute: or(env.RATE_FEED_PUT_PER_MIN, 20) });
export const feedMissLimit = (env: Env): Limit => ({ minute: or(env.RATE_FEED_MISS_PER_MIN, 30), day: or(env.RATE_FEED_MISS_PER_DAY, 2000) });

/** Split into cards: requests per address, and everyone's neurons a day (the free plan gives 10,000; docs/dev/assisted-parsing.md). */
export const captureIpLimit = (env: Env): Limit => ({ minute: or(env.RATE_CAPTURE_IP_PER_MIN, 10), day: or(env.CAPTURE_IP_PER_DAY, 60) });
export const captureNeurons = (env: Env) => or(env.CAPTURE_NEURONS_PER_DAY, 9000);

const clientIp = (req: Request): string => req.headers.get('CF-Connecting-IP') ?? 'local';

/** The network an address belongs to: an IPv6 home has a whole /64 to itself, so it counts as one however the address is written. */
export function network(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::') as [string, string?];
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const groups = tail === undefined ? a : [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return groups.slice(0, 4).map(g => (parseInt(g, 16) || 0).toString(16)).join(':');
}

/** What stands for the caller's address in a counter: a keyed hash of its network, another one every day. */
async function addressKey(req: Request, env: Env, now: number): Promise<string> {
  const bytes = new TextEncoder().encode(`address|${Math.floor(now / DAY)}|${network(clientIp(req))}|${env.CONNECTOR_WRAP_KEY}`);
  return b64uEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).slice(0, 22);
}

/** Count one event under `key` (as `weight` of the day's), unless it is over its limit for the minute or the day. */
export async function count(env: Env, key: string, now: number, limit: Limit, weight = 1): Promise<Verdict> {
  const day = Math.floor(now / DAY), most = limit.day ?? Number.MAX_SAFE_INTEGER;
  const row = await env.DB.prepare(
    `INSERT INTO rate (key, win, n, minute, k) VALUES (?1, ?2, ?3, ?4, 1)
     ON CONFLICT (key, win) DO UPDATE SET n = n + ?3, k = CASE WHEN minute = ?4 THEN k + 1 ELSE 1 END, minute = ?4
     WHERE n < ?6 AND (minute <> ?4 OR k < ?5) RETURNING n`,
  ).bind(key, day, weight, Math.floor(now / MINUTE), limit.minute, most).first();
  if (row) return 'ok';
  const at = await env.DB.prepare('SELECT n FROM rate WHERE key = ?1 AND win = ?2').bind(key, day).first<{ n: number }>();
  return (at?.n ?? 0) >= most ? 'day' : 'minute';
}

/** The same for the caller's address, under `what`. */
export const countAddress = async (req: Request, env: Env, what: string, now: number, limit: Limit, weight = 1): Promise<Verdict> =>
  count(env, what + ':' + (await addressKey(req, env, now)), now, limit, weight);

/** A write counts once, and once more for every 25,000 characters of its body (about 19 KB stored). */
export const weightOf = (chars: number) => 1 + Math.floor(chars / 25_000);

/** Count a write, or a failed sign-in, against the caller's address. */
export const countIp = (req: Request, env: Env, now: number, chars = 0): Promise<Verdict> => countAddress(req, env, 'ip', now, ipLimit(env), weightOf(chars));

/** Count one step of a sign-in that writes to KV before anyone has shown a code: for the address first, so that one noisy address can't use up everyone's. */
export async function countSignIn(req: Request, env: Env, now: number): Promise<Verdict> {
  const v = await countAddress(req, env, 'sign-in', now, signInIpLimit(env));
  return v === 'ok' ? count(env, 'sign-in-all', now, signInAllLimit(env)) : v;
}

/** Seconds until the count starts again. */
export const retryAfter = (v: Verdict, now: number): number => (v === 'day' ? Math.ceil((DAY - (now % DAY)) / 1000) : 60);
