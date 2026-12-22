// The change log (the `change_log` tool): what the sync batches the relay still keeps say was written, when, by which device and
// under which action label (docs/dev/connector.md, "The change log"). For troubleshooting. It shows the names of the fields that
// changed, and of their values only dates, times, numbers, statuses and ids: never anything the person typed, so text forgotten or
// deleted since cannot come back through it. Memory, Home's history, addresses and people are left out altogether.
import { b64uDecode } from '../../../src/sync/bytes';
import { decryptJson } from '../../../src/sync/crypto';
import { decodeBatch } from '../../../src/sync/wire';
import { parse } from '../../../src/data/hlc';
import type { ChangeBatch, ChangeDoc } from '../../../src/sync/protocol';
import { oneLine } from '../../../src/domain/lists';
import { wallOf } from '../../../src/domain/zone';
import { CONNECTOR_DEVICE } from './admin';
import type { Ctx, Out } from './changes';

/** How much of the history one call opens: the free plan stops a request after a few milliseconds of CPU. */
export const LOG_BATCHES = 30;
const LOG_BYTES = 256 * 1024;
const MAX_LINES = 80;

export interface LogBatch { seq: number; device: string; batch: ChangeBatch }
export interface LogFilter { task?: string; day?: string }

const ID = /^[\w-]{1,48}$/, DATE = /^\d{4}-\d{2}-\d{2}$/, TIME = /^\d{1,2}:\d{2}$/, STAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/, ZONE = /^[A-Za-z_]+(\/[\w+-]+){0,2}$/;
const str = (re: RegExp) => (v: unknown) => (typeof v === 'string' && re.test(v) ? v : null);
const num = (v: unknown) => (typeof v === 'number' ? String(v) : null);
const flag = (v: unknown) => (typeof v === 'boolean' ? String(v) : null);
const ids = (v: unknown) => (Array.isArray(v) ? `[${v.length}: ${v.filter(x => typeof x === 'string' && ID.test(x)).join(', ')}]` : null);
const slot = (v: unknown) => {
  const s = v as { day?: unknown; at?: unknown; dur?: unknown } | null;
  return s && str(DATE)(s.day) && str(TIME)(s.at) ? `${s.day as string} ${s.at as string} for ${num(s.dur) ?? '?'} min` : null;
};
/** The fields whose value is shown, per collection; every other field is named only. */
const SHOWN: Record<string, Record<string, (v: unknown) => string | null>> = {
  tasks: { status: str(/^(open|done|dropped)$/), slot, due: str(DATE), dueAt: str(TIME), at: str(TIME), timeZone: str(ZONE), dur: num, doneDay: str(DATE), nudge: str(DATE), started: str(STAMP), project: str(ID), order: num, est: num, carried: num, urgent: flag, important: flag, template: flag, missed: flag },
  days: { plan: ids, optional: ids, later: ids, pick: str(ID), first: v => str(ID)((v as { id?: unknown } | null)?.id), closed: str(STAMP) },
  sessions: { taskId: str(ID), d: str(DATE), m: num },
  projects: { status: str(/^\w+$/), due: str(DATE) },
  decisions: { status: str(/^\w+$/), reviewOn: str(DATE), taskIds: ids },
  places: {},
  stays: { from: str(DATE), to: str(DATE) },
  meta: {},
};
const WHAT: Record<string, string> = { tasks: 'card', days: 'day', sessions: 'session', projects: 'project', decisions: 'decision', places: 'place', stays: 'stay', meta: 'settings' };
/** A label is a short name from the code (or `connector:<id>`); anything else is not repeated. */
const LABEL = /^[\w:/.-]{1,64}$/;

const idsIn = (d: Record<string, unknown>): string[] => ['plan', 'optional', 'later'].flatMap(k => (Array.isArray(d[k]) ? (d[k] as unknown[]) : []))
  .concat([d.pick, (d.first as { id?: unknown } | null)?.id]).filter((x): x is string => typeof x === 'string');

/** The days a card has to do with: those whose list holds it now or did in a batch read here, and those of its slots. */
function daysOf(c: Ctx, batches: readonly LogBatch[], id: string): Set<string> {
  const out = new Set<string>();
  for (const d of c.v.days.values()) if (idsIn(d as never).includes(id)) out.add((d as unknown as { id: string }).id);
  const t = c.v.tasks.get(id);
  for (const s of [t?.slot, ...(t?.slotLog ?? []).flatMap(e => [e.from, e.to])]) if (s) out.add(s.day);
  for (const b of batches) for (const e of b.batch.docs) if (e.c === 'days' && idsIn(e.d).includes(id)) out.add(e.d.id);
  return out;
}

export function logText(c: Ctx, batches: readonly LogBatch[], names: ReadonlyMap<string, string>, f: LogFilter): { lines: string[]; more: number } {
  const zone = c.v.zone;
  const when = (ms: number) => `${new Date(ms).toLocaleDateString('en-CA', { timeZone: zone })} ${wallOf(ms, zone)}`;
  const title = (id: string) => { const t = c.v.tasks.get(id); return t && t.status !== 'dropped' ? ` "${oneLine(t.title).slice(0, 60)}"` : ''; };
  const days = f.task ? daysOf(c, batches, f.task) : null;
  const rows: { at: number; seq: number; text: string }[] = [];

  const wanted = (e: ChangeDoc): boolean => {
    if (f.task) return (e.c === 'tasks' && e.d.id === f.task) || (e.c === 'sessions' && e.d.taskId === f.task) || (e.c === 'days' && days!.has(e.d.id));
    if (f.day) return (e.c === 'days' && e.d.id === f.day) || (e.c === 'tasks' && ((e.d.slot as { day?: unknown } | null)?.day === f.day || e.d.due === f.day));
    return true;
  };

  for (const b of batches) for (const e of b.batch.docs) {
    const shown = SHOWN[e.c];
    if (!shown || !e.d?._hlc || !wanted(e)) continue;
    // A delta can hold several writes: the fields are grouped by the action and the moment that wrote them.
    const groups = new Map<string, { at: number; label: string; parts: string[]; named: string[] }>();
    const clocks: [string, string][] = Object.entries(e.d._hlc as Record<string, string>);
    if (e.d._del) clocks.push(['_del', e.d._del]);
    for (const [field, h] of clocks) {
      const raw = e.causes?.[h] ?? b.batch.cause ?? '';
      const label = LABEL.test(raw) ? raw : 'no label';
      const at = parse(h).wall;
      const key = label + '|' + Math.floor(at / 1000);
      const g = groups.get(key) ?? { at, label, parts: [], named: [] };
      groups.set(key, g);
      if (field === '_del') { g.parts.push('removed'); continue; }
      const value = e.d[field] === null ? 'none' : shown[field]?.(e.d[field]);
      if (value == null) g.named.push(field);
      else if (field === 'plan' && f.task) g.parts.push(`plan of ${(e.d[field] as unknown[])?.length ?? 0} ${idsIn({ plan: e.d[field] }).includes(f.task) ? 'WITH this card' : 'WITHOUT this card'}`);
      else g.parts.push(`${field} ${value}`);
    }
    const who = e.c === 'tasks' ? `card ${e.d.id}${title(e.d.id)}` : e.c === 'days' ? `day ${e.d.id}` : `${WHAT[e.c]} ${e.d.id}`;
    const device = b.device === CONNECTOR_DEVICE ? 'connector' : names.get(b.device) ?? b.device;
    for (const g of groups.values()) {
      const what = [...g.parts, ...(g.named.length ? [`also wrote ${g.named.sort().join(', ')}`] : [])].join('; ');
      rows.push({ at: g.at, seq: b.seq, text: `${when(g.at)} · ${device} · ${g.label} · ${who}: ${what}` });
    }
  }
  rows.sort((a, b) => b.at - a.at || b.seq - a.seq);
  return { lines: rows.slice(0, MAX_LINES).map(r => r.text), more: Math.max(0, rows.length - MAX_LINES) };
}

export async function readLog(c: Ctx, filter: LogFilter, before?: number): Promise<Out> {
  const { env, s } = c;
  const [page, devices] = await env.DB.batch<{ seq: number; device: string; blob: string; label_blob: string | null }>([
    env.DB.prepare(
      `WITH p AS (SELECT seq, SUM(size) OVER (ORDER BY seq DESC) - size AS ahead FROM batches WHERE space = ?1 AND seq < ?2)
       SELECT b.seq, b.device, b.blob FROM batches b JOIN p ON p.seq = b.seq WHERE b.space = ?1 AND p.ahead < ?3 ORDER BY b.seq DESC LIMIT ?4`,
    ).bind(s.space, before ?? Number.MAX_SAFE_INTEGER, LOG_BYTES, LOG_BATCHES),
    env.DB.prepare('SELECT device, label_blob FROM devices WHERE space = ?1').bind(s.space),
  ]);
  if (!page!.results.length) return { text: before ? 'No older change is kept.' : 'No change is kept yet.' };
  const open = async <T>(blob: string): Promise<T> => (await decryptJson(s.keys, b64uDecode(blob))) as T;
  const batches: LogBatch[] = await Promise.all(page!.results.map(async r => ({ seq: r.seq, device: r.device, batch: decodeBatch(await open(r.blob)) })));
  const names = new Map<string, string>();
  for (const d of devices!.results) if (d.label_blob) await open<{ name?: unknown }>(d.label_blob).then(x => { if (typeof x.name === 'string') names.set(d.device, oneLine(x.name)); }, () => undefined);
  const oldest = page!.results[page!.results.length - 1]!.seq;
  const older = !!(await env.DB.prepare('SELECT 1 AS x FROM batches WHERE space = ?1 AND seq < ?2 LIMIT 1').bind(s.space, oldest).first());
  const { lines, more } = logText(c, batches, names, filter);
  return {
    text: [
      `Changes kept by the relay, newest first, batches ${oldest} to ${page!.results[0]!.seq} (times in ${c.v.zone}). Only field names, dates, times, numbers, statuses and ids are shown, never text. Several edits of one field before a sync show as the last one. Changes are kept at least 7 days unless space runs out.`,
      ...(lines.length ? lines : ['Nothing about it in these batches.']),
      ...(more ? [`${more} more lines in these batches are not shown: narrow it with "id".`] : []),
      older ? `Older: call again with {"before": ${oldest}}.` : 'That is the oldest change kept.',
    ].join('\n'),
  };
}
