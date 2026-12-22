// Rate limiting that fits the free plan. Per space: the counter lives on the space's own row
// and is bumped in the same statement as the write, so it costs no extra row. Per IP: one small
// D1 row per minute, counted only for writes and failed sign-ins (reads are not counted).
import type { Env } from './env';

const MINUTE = 60_000;
export const spaceLimit = (env: Env) => Number(env.RATE_SPACE_PER_MIN) || 60;
export const ipLimit = (env: Env) => Number(env.RATE_IP_PER_MIN) || 120;
export const pairIpLimit = (env: Env) => Number(env.RATE_PAIR_IP_PER_MIN) || 10;
export const pairAllLimit = (env: Env) => Number(env.RATE_PAIR_ALL_PER_MIN) || 60;

export const inboxIpLimit = (env: Env) => Number(env.RATE_INBOX_IP_PER_MIN) || 10;
export const inboxSpaceLimit = (env: Env) => Number(env.RATE_INBOX_SPACE_PER_MIN) || 20;

export const pushNewIpLimit = (env: Env) => Number(env.RATE_PUSH_NEW_IP_PER_MIN) || 5;
export const pushUpdateLimit = (env: Env) => Number(env.RATE_PUSH_UPDATE_PER_MIN) || 10;
export const pushScheduleLimit = (env: Env) => Number(env.RATE_PUSH_SCHEDULE_PER_MIN) || 10;
export const pushSendLimit = (env: Env) => Number(env.RATE_PUSH_SEND_PER_MIN) || 3;

export const feedNewIpLimit = (env: Env) => Number(env.RATE_FEED_NEW_IP_PER_MIN) || 5;
export const feedPutLimit = (env: Env) => Number(env.RATE_FEED_PUT_PER_MIN) || 20;
export const feedMissLimit = (env: Env) => Number(env.RATE_FEED_MISS_PER_MIN) || 30;

/** Split into cards: requests per address a minute and a day, and everyone's neurons a day (the free plan gives 10,000; docs/dev/assisted-parsing.md). */
export const captureIpLimit = (env: Env) => Number(env.RATE_CAPTURE_IP_PER_MIN) || 10;
export const captureIpDayLimit = (env: Env) => Number(env.CAPTURE_IP_PER_DAY) || 60;
export const captureNeurons = (env: Env) => Number(env.CAPTURE_NEURONS_PER_DAY) || 9000;

export const clientIp = (req: Request): string => req.headers.get('CF-Connecting-IP') ?? 'local';

/** Count one event under `key` for this minute; false once it is over `limit`. */
export async function countKey(env: Env, key: string, now: number, limit: number): Promise<boolean> {
  const win = Math.floor(now / MINUTE);
  const row = await env.DB.prepare('INSERT INTO rate (key, win, n) VALUES (?1, ?2, 1) ON CONFLICT (key, win) DO UPDATE SET n = n + 1 RETURNING n')
    .bind(key, win).first<{ n: number }>();
  if (row?.n === 1) await env.DB.prepare('DELETE FROM rate WHERE win < ?1').bind(win - 5).run(); // tidy up, once per new row
  return (row?.n ?? 1) <= limit;
}

/** Count one event for this IP; false once it is over the limit for the minute. */
export const countIp = (env: Env, ip: string, now: number): Promise<boolean> => countKey(env, 'ip:' + ip, now, ipLimit(env));
