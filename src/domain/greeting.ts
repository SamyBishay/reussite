// What Home says (plan 2 Nov, "The greeting"; plain since the owner's 1 Nov feedback). Two things, both pure; the app (src/app/model.ts) gathers the data.
//
// 1. The card under the line (`greeting`): Plan the day when there is no list yet, or Close the day when every card on the list is played.
//    Nothing else: Start here, the running step and tomorrow's first step live on Today alone (DECISIONS.md), and Home shows no card
//    while a step runs, a plan is open or the day is closed.
// 2. The line above it (`eligibleLines`, `pickGreeting`): a hello, picked from a long list of greetings (src/i18n) for any time of
//    day, a set of mottos (festina lente and its kin, 13 Dec) and a few for the hour. It says nothing about the day and asks for nothing. It is drawn at random; a greeting is not repeated within a day while
//    another is eligible, and it works without an AI: the line stays the same with an AI on.

import type { DayKey } from './dates';
import type { Exchange, Task } from '../data/schema';
import { putInHand } from './hands';

export interface GreetingInput {
  /** Today's list was closed. */
  closed: boolean;
  /** How many steps today's list holds. */
  planned: number;
  /** The hand was dealt: by a flow, or card by card somewhere else than Home's box (`fromTheBox`). */
  dealt: boolean;
  /** A timer is running (a step, or a fixed-time item being timed). */
  running: boolean;
  /** The day's order has something to start (a step, or a fixed-time item that has taken over). */
  hasFirst: boolean;
}

export type Greeting =
  /** No hand dealt for today yet. */
  | { kind: 'plan' }
  /** There is a list and nothing on it is left to start. */
  | { kind: 'allDone' };

/** The card under the line, or none: nothing shows while a step runs, a plan is open (something is left to start) or the day is closed. */
export function greeting(i: GreetingInput): Greeting | null {
  if (i.closed || i.running) return null;
  if (!i.planned || !i.dealt) return { kind: 'plan' };
  return i.hasFirst ? null : { kind: 'allDone' };
}

/** This many cards of the deck put in a hand at once is a hand dealt (Deal the day asks for three), as when an AI asked on Home deals it. */
const A_DEAL = 3;
/**
 * The cards of day `k`'s hand that Home's box put there: a card typed for the day, an appointment typed on it, a card moved to it. Read from the
 * Undo records of its exchanges. A hand that holds nothing else has not been dealt, so Plan the day stays.
 */
export function fromTheBox(exchanges: Iterable<Pick<Exchange, 'src' | 'changes' | 'undo' | 'undone'>>, k: DayKey, card: (id: string) => Pick<Task, 'at' | 'due'> | undefined): Set<string> {
  const out = new Set<string>();
  for (const ex of exchanges) {
    if (ex.src !== 'home') continue;
    for (const docs of ex.changes.filter(cs => !ex.undone.includes(cs)).map(cs => ex.undo[cs] ?? [])) {
      const made = new Set(docs.filter(d => d.c === 'tasks' && d.created).map(d => d.id));
      for (const id of made) if (card(id)?.at && card(id)?.due === k) out.add(id);
      const put = putInHand(docs.find(d => d.c === 'days' && d.id === k)), picked = put.filter(id => !made.has(id));
      for (const id of put) if (made.has(id) || picked.length < A_DEAL) out.add(id);
    }
  }
  return out;
}

// ---------- the line ----------
/**
 * The greetings, by kind: i18n keys. They say hello and nothing else: nothing about the day's list, what was done or what is next
 * (the owner, 1 Nov: "the greetings shouldn't have anything to do with the cards I've played"). Any time of day, from every register,
 * place and age (Old English to a wazzaaap, a letter's salutations distinguées), plus a few that belong to the hour. Each language has
 * its own lines under the same keys: the French ones are not translations of the English.
 *
 * `motto` (the owner, 13 Dec): sayings that match what the app is for, drawn with the hellos at any hour: hurry slowly, small steps
 * every day, begin, one thing at a time, rest, decide, nothing in excess, things take longer than you think. Latin, Greek, Arabic and
 * the like carry a short gloss after a colon (an Arabic line puts its gloss first, so it ends on the Arabic and the line's direction
 * stays put). They are sayings, not orders about the day: they name no card and ask for nothing.
 */
export const GREETING_KEYS = {
  any: ['greetAny1', 'greetAny2', 'greetAny3', 'greetAny4', 'greetAny5', 'greetAny6', 'greetAny7', 'greetAny8', 'greetAny9', 'greetAny10', 'greetAny11', 'greetAny12', 'greetAny13', 'greetAny14', 'greetAny15', 'greetAny16', 'greetAny17', 'greetAny18', 'greetAny19', 'greetAny20', 'greetAny21', 'greetAny22', 'greetAny23', 'greetAny24', 'greetAny25', 'greetAny26', 'greetAny27', 'greetAny28', 'greetAny29', 'greetAny30', 'greetAny31', 'greetAny32', 'greetAny33', 'greetAny34', 'greetAny35', 'greetAny36', 'greetAny37', 'greetAny38', 'greetAny39', 'greetAny40', 'greetAny41', 'greetAny42', 'greetAny43', 'greetAny44', 'greetAny45', 'greetAny46', 'greetAny47', 'greetAny48', 'greetAny49', 'greetAny50', 'greetAny51', 'greetAny52', 'greetAny53', 'greetAny54', 'greetAny55', 'greetAny56', 'greetAny57', 'greetAny58', 'greetAny59', 'greetAny60', 'greetAny61', 'greetAny62', 'greetAny63', 'greetAny64', 'greetAny65', 'greetAny66', 'greetAny67', 'greetAny68', 'greetAny69', 'greetAny70', 'greetAny71', 'greetAny72', 'greetAny73', 'greetAny74', 'greetAny75', 'greetAny76', 'greetAny77', 'greetAny78', 'greetAny79', 'greetAny80'],
  motto: ['greetMotto1', 'greetMotto2', 'greetMotto3', 'greetMotto4', 'greetMotto5', 'greetMotto6', 'greetMotto7', 'greetMotto8', 'greetMotto9', 'greetMotto10', 'greetMotto11', 'greetMotto12', 'greetMotto13', 'greetMotto14', 'greetMotto15', 'greetMotto16', 'greetMotto17', 'greetMotto18'],
  morning: ['greetMorning1', 'greetMorning2', 'greetMorning3', 'greetMorning4', 'greetMorning5', 'greetMorning6', 'greetMorning7', 'greetMorning8'],
  afternoon: ['greetAfternoon1', 'greetAfternoon2', 'greetAfternoon3', 'greetAfternoon4', 'greetAfternoon5', 'greetAfternoon6'],
  evening: ['greetEvening1', 'greetEvening2', 'greetEvening3', 'greetEvening4', 'greetEvening5', 'greetEvening6'],
  night: ['greetNight1', 'greetNight2', 'greetNight3', 'greetNight4', 'greetNight5', 'greetNight6', 'greetNight7'],
} as const;
export type GreetingKey = (typeof GREETING_KEYS)[keyof typeof GREETING_KEYS][number];

export interface LineInput {
  /** The clock now where the person is (HH:MM), and the day-start rule. */
  clock: string;
  dayStart: string;
}
export interface GreetingLine { key: GreetingKey; slots: Record<string, string | number> }

/** Morning until noon, afternoon until six, evening until ten, night after, and the small hours before the day starts. */
export function partOfDay(clock: string, dayStart: string): 'morning' | 'afternoon' | 'evening' | 'night' {
  if (clock < dayStart || clock >= '22:00') return 'night';
  if (clock >= '18:00') return 'evening';
  return clock < '12:00' ? 'morning' : 'afternoon';
}

/** Every greeting that could be said now: the ones for any time, the mottos, and the hour's own. */
export function eligibleLines(i: LineInput): GreetingLine[] {
  return [...GREETING_KEYS.any, ...GREETING_KEYS.motto, ...GREETING_KEYS[partOfDay(i.clock, i.dayStart)]].map(key => ({ key, slots: {} }));
}

/**
 * A hash of a word and a seed, mixed at the end (murmur3's finalizer) so that keys that differ by a digit land far apart: without it
 * neighbours in the list came out one after the other ("Ahoy." then "Ahoy-hoy.", 2026-11-16).
 */
function hash(s: string, seed: number): number {
  let h = (2166136261 ^ seed) >>> 0;
  for (let n = 0; n < s.length; n++) h = Math.imul(h ^ s.charCodeAt(n), 16777619) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * The template to say: among the candidates not shown today, the one the seed draws. When every one was shown, the one shown longest
 * ago, so the same sentence never comes twice in a row while another exists. `shownToday` is in the order they were shown. The seed
 * is the caller's draw: Home takes a new random one each time it opens, so no day starts with the same hello on every device.
 */
export function pickGreeting<K extends string>(candidates: readonly K[], shownToday: readonly string[], seed: number): K | null {
  const keys = [...new Set(candidates)];
  if (!keys.length) return null;
  const last = (k: string) => shownToday.lastIndexOf(k);
  keys.sort((a, b) => last(a) - last(b) || hash(a, seed) - hash(b, seed) || (a < b ? -1 : 1));
  return keys[0]!;
}

/** The line to say now: the pick among the eligible templates with its slots. */
export function greetingLine(i: LineInput, shownToday: readonly string[], seed: number): GreetingLine | null {
  const lines = eligibleLines(i);
  const key = pickGreeting(lines.map(l => l.key), shownToday, seed);
  return key ? lines.find(l => l.key === key)! : null;
}

/** A number for the seed from a word. */
export const seedOf = (word: string): number => hash(word, 0);
