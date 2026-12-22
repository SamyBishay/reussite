// First-run onboarding: when it shows, and what it leaves behind (brief §12). It shows on a device that has
// no data at all and no record of having finished it, and never on one that has anything: a task, a place,
// a changed setting, a synced space. The record is device-local (`local`, never synced), plus a mirror in
// localStorage that is read before the database is: a second device that pairs has a sync key, so it never
// runs it either.
import { signal } from '@preact/signals';
import { COLLECTIONS } from '../data/schema';
import { getLocal, setLocal, type ReussiteDb } from '../data/db';
import { db } from './store';
import type { AiApp } from '../data/aiApps';

export const FLAG = 'onboarding';
export const SYNC_KEY = 'sync.key';
const MIRROR = 'reussite.onboarded';

/** 'pending' until the check at start has run; 'show' on a new device; 'off' everywhere else. */
export const onboarding = signal<'pending' | 'show' | 'off'>('pending');

/** Why it does or does not show. It shows for `new` and for `resume` (left half-way). */
export type Why = 'flag' | 'resume' | 'sync' | 'data' | 'new';

/**
 * Where set-up was left, so that coming back goes on from there (device-local). Written from the second screen on: nothing is kept
 * while the first screen (install) is showing, since an iPhone's installed app would not see it anyway.
 */
export type Step = 'who' | 'restore' | 'ai' | 'connect' | 'key' | 'recovery';
export interface Progress {
  step: Step;
  /** When set-up started: the simple start's `simpleSince`, so that a card added by the chat app during set-up counts as this deck's. */
  since: string;
  lang: 'en' | 'fr';
  /** The AI app chosen on the third screen. */
  app?: AiApp;
  /** This set-up made the sync space (for the connector): undone if the person goes another way, and its recovery key is shown before Home. */
  space?: boolean;
}
const AT = 'onboarding.at';
export const progress = signal<Progress | null>(null);
export async function saveProgress(p: Progress | null, d: ReussiteDb = db): Promise<void> {
  progress.value = p;
  if (p) await setLocal(d, AT, p); else await d.local.delete(AT);
}

const mirrored = (): boolean => { try { return localStorage.getItem(MIRROR) === '1'; } catch { return false; } };

/** The decision, with no side effects. `mirror`: the localStorage record, read by the caller. */
export async function onboardingWhy(d: ReussiteDb, mirror = false): Promise<Why> {
  if (mirror || (await getLocal<string>(d, FLAG))) return 'flag';
  // Before the sync key and the data: the connector screen makes both while set-up is still going.
  if (await getLocal<Progress>(d, AT)) return 'resume';
  if (await getLocal<string>(d, SYNC_KEY)) return 'sync';
  // Tombstones count: a deleted document is still something that was there.
  for (const c of COLLECTIONS) if ((await d.table_(c).count()) > 0) return 'data';
  return 'new';
}

/** Record that the person is past onboarding (finished, skipped, or already had data). */
export async function recordOnboarded(d: ReussiteDb, how: 'done' | 'skipped' | 'existing'): Promise<void> {
  await setLocal(d, FLAG, how);
  try { localStorage.setItem(MIRROR, '1'); } catch { /* the database record is enough */ }
}

/** Run once after `start()`. An existing install is recorded as such, so wiping its list later never starts onboarding. */
export async function decideOnboarding(): Promise<Why> {
  const why = await onboardingWhy(db, mirrored());
  if (why === 'sync' || why === 'data') await recordOnboarded(db, 'existing');
  progress.value = why === 'resume' ? (await getLocal<Progress>(db, AT))! : null;
  onboarding.value = why === 'new' || why === 'resume' ? 'show' : 'off';
  await loadNextSteps();
  await loadSuitsLine();
  return why;
}

/**
 * Home's "Next steps" card (S9): what first-run setup no longer asks (sync, notifications, Addresses & people, the recovery key,
 * and the connector if a chatbot app was chosen). Device-local like the record of having finished, and only on the device that ran
 * setup: an install from before has none, and a card dismissed stays dismissed. `connector`: the person chose the connector path (their AI chat app).
 */
export interface NextSteps { on: boolean; connector: boolean }
const NEXT = 'nextSteps';
export const nextSteps = signal<NextSteps>({ on: false, connector: false });

export async function loadNextSteps(d: ReussiteDb = db): Promise<void> {
  const v = await getLocal<NextSteps>(d, NEXT);
  nextSteps.value = v?.on ? { on: true, connector: !!v.connector } : { on: false, connector: false };
}
export async function dismissNextSteps(): Promise<void> {
  // The person can close or reload as soon as the card goes away.
  const dismissed = { ...nextSteps.value, on: false };
  await setLocal(db, NEXT, dismissed);
  nextSteps.value = dismissed;
}

/**
 * The suits are applied without being asked about, so a new person is told once, as an entry behind Home's bell (Home itself shows no
 * buttons: DECISIONS.md 2026-11-11). It goes when dismissed, or once Settings has been opened.
 */
const SUITS = 'suitsLine';
export const suitsLine = signal(false);
export async function loadSuitsLine(d: ReussiteDb = db): Promise<void> { suitsLine.value = !!(await getLocal<boolean>(d, SUITS)); }
export async function showSuitsLine(): Promise<void> { suitsLine.value = true; await setLocal(db, SUITS, true); }
export async function dismissSuitsLine(): Promise<void> {
  if (!suitsLine.value) return;
  suitsLine.value = false;
  await db.local.delete(SUITS);
}

export async function finishedOnboarding(how: 'done' | 'skipped', o: { connector?: boolean } = {}): Promise<void> {
  await recordOnboarded(db, how);
  await saveProgress(null);
  const n: NextSteps = { on: true, connector: !!o.connector };
  await setLocal(db, NEXT, n);
  nextSteps.value = n;
  onboarding.value = 'off';
}
