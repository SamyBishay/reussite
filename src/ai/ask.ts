// The one entry point for AI calls (brief §10). Features call `ask` (or `askChanges`) with a
// zod schema; the reply is JSON-extracted and validated, and invalid output writes nothing.
// "Show me what's sent": before the first call of each kind (or every call, if the person
// asked), the exact request is shown and nothing leaves until they tap Send.
import { computed, effect, signal } from '@preact/signals';
import type { ZodType } from 'zod';
import { db, settings, today } from '../app/store';
import { getLocal, setLocal } from '../data/db';
import { t, type Key } from '../i18n';
import { noteAiError } from '../app/errorlog';
import { buildRequest, masked, send, type AiConfig, type AiRequest, type ErrorKind, type Slot, type System, type Usage } from './adapters';
import { addUsage, capReached, dollars, emptyMonth, type MonthUsage } from './prices';
import { extractJson } from './json';
import { readChangeSet, ChangeSetSchema, type ChangeSet } from './changeset';
import { DEFAULT_SETTINGS, type AiProvider } from '../data/settings';
import { capturePrompt, captureSchema, CAPTURE_MODEL, CAPTURE_PATH, type Captured, type CaptureRequest } from './capture';
import { relayBase } from '../app/sync';
import { approved, destination } from '../data/trust';

export type { Slot, ErrorKind, AiRequest };
export type AskResult<T> = { ok: true; data: T; text: string } | { ok: false; error: ErrorKind; message: string };
export interface AskOptions { signal?: AbortSignal; maxTokens?: number; /** The memory notes that are part of this request, listed in "Show me what's sent". */ notes?: string[]; /** Skip "Show me what's sent" (only for requests that carry nothing personal, like the connection test). */ noPreview?: boolean; fetchFn?: typeof fetch }

/** Which providers have a key on this device; filled the first time a provider is chosen, and by setKey. */
export type KeyProvider = Exclude<AiProvider, 'none'>;
const keyed = signal<Partial<Record<KeyProvider, boolean>>>({});
/** A provider is chosen and this device has its key: the features that call it show (Plan this trip too; with the connector and no key it gives a sentence for the chat app). */
export const aiOn = computed(() => { const p = settings.value.aiProvider; return p !== 'none' && !!keyed.value[p]; });

const ERR: Record<ErrorKind, Key> = {
  off: 'aiErrOff', noKey: 'aiErrNoKey', noCredit: 'aiErrNoCredit', rateLimit: 'aiErrRateLimit', auth: 'aiErrAuth',
  network: 'aiErrNetwork', invalid: 'aiErrInvalid', refused: 'aiErrRefused', server: 'aiErrServer', cancelled: 'aiErrCancelled', cap: 'aiErrCap', untrusted: 'aiErrUntrusted', usedUp: 'aiErrUsedUp',
};
export const errorText = (e: ErrorKind) => t(ERR[e]);
const fail = (error: ErrorKind): { ok: false; error: ErrorKind; message: string } => ({ ok: false, error, message: errorText(error) });

// ---------- the key: device-local only ----------
const keyName = (p: KeyProvider) => 'aiKey.' + p;
export const getKey = async (p: KeyProvider) => (await getLocal<string>(db, keyName(p))) ?? '';
export const setKey = async (p: KeyProvider, key: string) => {
  await setLocal(db, keyName(p), key.trim());
  keyed.value = { ...keyed.peek(), [p]: !!key.trim() };
};
effect(() => {
  const p = settings.value.aiProvider;
  if (p === 'none' || p in keyed.peek()) return;
  void getKey(p).then(k => { if (!(p in keyed.peek())) keyed.value = { ...keyed.peek(), [p]: !!k }; }, () => undefined);
});

/** A provider is chosen and its key is on this device (read from the database, for a moment when the app has just started and `aiOn` is not known yet). */
export async function aiReady(): Promise<boolean> {
  const p = settings.value.aiProvider;
  return p !== 'none' && !!(await getKey(p).catch(() => ''));
}

/**
 * The provider chosen during first-run setup, before anything is saved (a device that pairs must push no defaults, so the
 * setting waits for the end): the setup conversation uses it. Null everywhere else.
 */
export const draftProvider = signal<Exclude<AiProvider, 'none'> | null>(null);

// ---------- where the key may go: device-local approval ----------
// `aiBaseUrl` is a setting, so a restored backup or another device can change it; the key and the prompt go only to the
// default address or one approved on this device (typed here, or the one this device already had: `trust.ai`).
const OK = 'trust.ai';
/** The base address approved on this device; undefined until read. */
const baseOk = signal<string | null | undefined>(undefined);
export async function loadBaseOk(): Promise<void> {
  const kept = await getLocal<string>(db, OK);
  const now = destination(settings.value.aiBaseUrl);
  if (kept === undefined && now) await setLocal(db, OK, now);
  baseOk.value = kept ?? (now || null);
}
/** The setting names a base address this device has not approved (it only matters with an OpenAI-compatible provider). */
export const baseUnapproved = () => settings.value.aiProvider === 'openai' && !approved(settings.value.aiBaseUrl, DEFAULT_SETTINGS.aiBaseUrl, baseOk.value);
export async function approveBase(): Promise<void> { const d = destination(settings.value.aiBaseUrl); await setLocal(db, OK, d); baseOk.value = d; }

export async function config(): Promise<AiConfig | ErrorKind> {
  const s = settings.value;
  const p = draftProvider.value ?? s.aiProvider;
  if (p === 'none') return 'off';
  const key = await getKey(p);
  if (!key) return 'noKey';
  if (p === 'openai') {
    if (baseOk.value === undefined) await loadBaseOk();
    if (baseUnapproved()) return 'untrusted';
  }
  return { provider: p, baseUrl: s.aiBaseUrl, models: s.aiModels[p], key };
}

// ---------- spend: per device, per month ----------
// Kept in `local` (never synced): what this device's key was used for. Dollars where the call has a price
// (OpenRouter reports one; Anthropic's own API by the table in prices.ts), tokens always.
const monthKey = () => 'aiUsage.' + today.value.slice(0, 7);
export const monthUsage = async (): Promise<MonthUsage> => ({ ...emptyMonth(), ...((await getLocal<MonthUsage>(db, monthKey())) ?? {}) });
/** This month's usage as the settings page shows it; null until loaded. */
export const spent = signal<MonthUsage | null>(null);
export const loadSpent = async () => { spent.value = await monthUsage(); };
let writing: Promise<unknown> = Promise.resolve();
/** Add a call to the month (one at a time, so two calls at once both count). */
function recordUsage(provider: AiConfig['provider'], model: string, u: Usage | undefined): Promise<unknown> {
  writing = writing.then(async () => {
    const m = addUsage(await monthUsage(), u, u ? dollars(provider, model, u) : undefined);
    await setLocal(db, monthKey(), m);
    spent.value = m;
  }).catch(() => undefined);
  return writing;
}

// ---------- "Show me what's sent" ----------
/** The request waiting for Send or Cancel; PreviewHost shows it above any open sheet. `notes` = the memory notes in it. */
export const pending = signal<{ req: AiRequest; kind: string; notes?: string[]; done: (send: boolean) => void } | null>(null);
const SEEN = 'aiSeen';
export async function seenKinds(): Promise<string[]> { return (await getLocal<string[]>(db, SEEN)) ?? []; }
export const forgetSeen = () => setLocal(db, SEEN, []);

/** Show the exact request and wait for the person's answer. */
export function preview(req: AiRequest, kind: string, notes?: string[]): Promise<boolean> {
  return new Promise(res => {
    pending.value?.done(false);
    pending.value = { req: masked(req), kind, notes, done: ok => { pending.value = null; res(ok); } };
  });
}
/** A kind is "seen" for one destination: the default keeps the bare name, another address adds its origin, so a changed address is shown again. */
export const seenKey = (kind: string, req: Pick<AiRequest, 'provider' | 'url'>): string => {
  if (req.provider !== 'openai') return kind;
  let o = '', d = '';
  try { o = new URL(req.url).origin; } catch { /* keep '' */ }
  try { d = new URL(DEFAULT_SETTINGS.aiBaseUrl).origin; } catch { /* keep '' */ }
  return o === d ? kind : kind + '@' + o;
};
async function mayShow(req: AiRequest, kind: string, notes?: string[]): Promise<boolean> {
  const seen = await seenKinds();
  const key = seenKey(kind, req);
  if (!settings.value.aiAlwaysShow && seen.includes(key)) return true;
  const ok = await preview(req, kind, notes);
  if (ok && !seen.includes(key)) await setLocal(db, SEEN, [...seen, key]);
  return ok;
}

/**
 * Ask the configured AI. `kind` names the feature (one preview per kind), `slot` picks the
 * model. The reply must be JSON matching `schema`; anything else is `invalid`.
 */
export async function ask<T>(kind: string, slot: Slot, system: System, user: string, schema: ZodType<T>, o: AskOptions = {}): Promise<AskResult<T>> {
  const cfg = await config();
  if (typeof cfg === 'string') return fail(cfg);
  if (capReached(await monthUsage(), settings.value.aiMonthlyCap)) return fail('cap');
  const req = buildRequest(cfg, slot, system, user, o.maxTokens);
  if (!o.noPreview && !(await mayShow(req, kind, o.notes))) return fail('cancelled');
  const r = await send(req, o.fetchFn ?? fetch, o.signal);
  if (r.ok) await recordUsage(cfg.provider, req.model, r.usage);
  if (!r.ok) { void noteAiError(r.error, r.status); if (r.detail) console.warn('AI error', r.status, r.detail); return fail(r.error); }
  const json = extractJson(r.text);
  if (json === undefined) { void noteAiError('invalid'); return fail('invalid'); }
  const v = schema.safeParse(json);
  if (!v.success) { console.warn('AI output rejected', v.error.issues.slice(0, 3)); void noteAiError('invalid'); return fail('invalid'); }
  return { ok: true, data: v.data, text: r.text };
}

// ---------- Split into cards ----------
// Its model runs on the relay, for everyone, with no key (docs/dev/assisted-parsing.md): it does not depend on the provider chosen here, nor on its cap.
const captureEnabled = signal(false);
/** Home offers Split into cards: there is a relay to ask, and this device has not switched it off. */
export const captureOn = computed(() => captureEnabled.value && !!relayBase());
export async function enableCapture(on: boolean) {
  captureEnabled.value = on;
  await setLocal(db, 'capture.enabled', on);
}
export async function loadCapture() {
  captureEnabled.value = (await getLocal<boolean>(db, 'capture.enabled')) ?? true;
  // The key of the first version (22 Dec 2026), which nothing reads any more.
  if (await getLocal<string>(db, 'aiKey.scaleway')) await setLocal(db, 'aiKey.scaleway', '');
}
/** Notes to proposed cards. The first request is shown before it leaves, as every kind of request is. */
export async function askCapture(body: CaptureRequest, o: Pick<AskOptions, 'signal' | 'fetchFn'> = {}): Promise<AskResult<Captured>> {
  const base = relayBase();
  if (!captureOn.value || !base) return fail('off');
  const req: AiRequest = {
    provider: 'openai', url: base + CAPTURE_PATH + '?hands', model: CAPTURE_MODEL, system: capturePrompt(body.day, body.now), user: body.text,
    headers: { 'content-type': 'application/json' }, body: { ...body },
  };
  if (!(await mayShow(req, 'capture', [])) || o.signal?.aborted) return fail('cancelled');
  let res: Response, reply: unknown;
  try {
    res = await (o.fetchFn ?? fetch)(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify(req.body), signal: o.signal });
    reply = await res.json().catch(() => null);
  } catch (e) {
    return fail((e as Error)?.name === 'AbortError' ? 'cancelled' : 'network');
  }
  if (!res.ok) {
    const error = (reply as { error?: string } | null)?.error === 'used_up' ? 'usedUp' : res.status === 429 ? 'rateLimit' : 'server';
    void noteAiError(error, res.status);
    return fail(error);
  }
  const v = captureSchema.safeParse(reply);
  if (!v.success) { void noteAiError('invalid'); return fail('invalid'); }
  return { ok: true, data: v.data, text: '' };
}

/** `outside`: the AI said the request is not about the list, the memory or the method (Home's contract asks for it). */
export type ChangesResult = { ok: true; cs: ChangeSet } | { ok: false; error: ErrorKind | 'empty'; message: string; outside?: boolean };
/** Ask for a change-set (docs/CHANGESET.md). An empty one comes back as `empty`, with the AI's note as the message. */
export async function askChanges(kind: string, slot: Slot, system: System, user: string, o: AskOptions = {}): Promise<ChangesResult> {
  const r = await ask(kind, slot, system, user, ChangeSetSchema, o);
  if (!r.ok) return r;
  const p = readChangeSet(r.data);
  if (p.ok) return p;
  if (p.error === 'empty') return { ok: false, error: 'empty', message: r.data.note?.trim() || t('aiNoChanges'), ...(r.data.outside ? { outside: true } : {}) };
  return fail('invalid');
}
