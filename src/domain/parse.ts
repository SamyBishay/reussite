// Home's local parser (brief §5, "The input"): a line the person types or dictates becomes one
// change-set (add a step with a time, place or date; done; move to a date; drop), a prefilled task
// sheet, or "unknown" (a question, several things at once, a statement about someone), which goes
// to the AI when there is one. Pure and deterministic. It reads English and French whatever the
// app's language is: the person may mix them, and dictation does.
import type { ChangeSet } from '../ai/changeset';
import type { SuitId, Task, Slot } from '../data/schema';
import { findProject, guessSuit, type SuitHistory } from './guess';
import { CARD, CREATE, linkLength, openingLength, opensAnew, opensWithVerb, toListLength, ON_LIST, PUT } from './verbs';
import { APPOINTMENT, byTimetable, haveLength, timeRole, WORK } from './timeWords';
import { addDays, type DayKey } from './dates';
import { findByName, fold, norm, type Named } from './names';
import { isoDow, type Repeat } from './repeat';
import { atOnDay, wallOf } from './zone';

export interface ParseContext {
  today: DayKey;
  places: Named[];
  /** `note`: what the card's note holds now (a line added to it goes after). `running`: its timer runs. */
  tasks: { id: string; title: string; status: string; template?: boolean; note?: string; running?: boolean; at?: string | null; slot?: Slot | null; due?: DayKey | null; dueAt?: string | null }[];
  /** The open projects: a line that names one makes its card there, in the project's suit. */
  projects?: { id: string; name: string; suit: SuitId }[];
  /** The four suits as the person named and described them, in both languages: what a card's words are matched against to guess its suit. */
  suits?: Record<SuitId, { name: { en: string; fr: string }; desc?: { en?: string; fr?: string } }>;
  /** Which suit the person's own cards went to, by word (src/domain/guess.ts, `suitHistory`): it outranks the suits' descriptions. */
  history?: SuitHistory;
  /** The first move to write on a new card, from its title (the app gives the sentence in its language; src/domain/firstMove.ts picks which). */
  firstMove?: (title: string) => string | null;
  /** The card the person picked when asked "which one?": the line is read again and means that card, however it names it. */
  only?: string;
  /** Names and aliases of the memory notes that may be shown to an AI (a line starting with one and a verb is a statement about them). */
  notes?: string[];
  /** Now (ms), the day-start rule and the time zone: a time with no date that has passed today means tomorrow. Without `now`, it is today. */
  now?: number;
  dayStart?: string;
  zone?: string;
}

/** `note`: a line added to a card's note. `several`: more than one thing in the line. */
export type Intent = 'add' | 'standing' | 'done' | 'move' | 'drop' | 'note' | 'several';
export type Unknown = 'empty' | 'question' | 'several' | 'memory' | 'long' | 'nomatch';

export type HomeParse =
  /** One change-set (`by: 'me'`), ready for `planChanges`; `title` is the step it adds or acts on. */
  | { kind: 'changes'; cs: ChangeSet; intent: Intent; title: string; long?: true; clarify?: number[] }
  /** The card a line names matches several open cards, or only nearly matches one: the person says which. */
  | { kind: 'pick'; intent: 'done' | 'move' | 'drop' | 'note' | 'start' | 'spent'; candidates: Named[] }
  /** The timer, which is no change to the list: start a card (`id`), pause the one that runs, or time spent on a card said after the fact (`min`). */
  | { kind: 'act'; act: 'start' | 'pause' | 'spent'; id?: string; min?: number; title: string }
  /** Understood, but it needs the task sheet (a repeat, or a time with a repeat the schedule can't hold). */
  | { kind: 'sheet'; prefill: Partial<Task>; hand?: DayKey }
  /** Not for the parser. `prefill` is what the task sheet opens with when no AI is set up, and `hand` the day whose hand the card goes in once saved. */
  | { kind: 'unknown'; reason: Unknown; prefill: Partial<Task>; hand?: DayKey };

/** A title longer than this many words is not a plain line. */
export const PLAIN_WORDS = 8;

// ---------- the working text ----------
// `f` is `s` folded (accents dropped, lower case, same length), so a match found in one cuts both.

/** "Là" keeps its accent: "Anna est là vendredi" has neither the "la" of "la semaine prochaine" nor a word left hanging. */
const foldLine = (s: string): string => fold(s).replace(/(?<!\p{L})la(?!\p{L})/gu, (m, i: number) => (s[i + 1]!.toLowerCase() === 'à' ? 'là' : m));
/** What stands where something was cut out: a space to every pattern, and `takeIs` can tell where the day or the time was. */
const HOLE = '\u205f';

class Work {
  s: string;
  f: string;
  /** `anchored`: only what stands at the very start is found and cut (`dayAt`). */
  constructor(text: string, readonly anchored = false) { this.s = text.normalize('NFC').replaceAll(HOLE, ' '); this.f = foldLine(this.s); }
  /** What the last `take` cut out, folded. */
  got = '';
  /** The first match of `re` (on the folded text), cut out. */
  take(re: RegExp): RegExpExecArray | null {
    const m = re.exec(this.f);
    if (m && this.anchored && m.index > 0) return null;
    if (m) { this.was = [this.s, this.f]; this.got = m[0]; this.put(m.index, m[0].length, HOLE); }
    return m;
  }
  /** Put back what the last `take` cut (it matched, but turned out not to be what it looked like). */
  undo() { if (this.was) [this.s, this.f] = this.was; this.got = ''; }
  put(i: number, n: number, text: string) { this.s = this.s.slice(0, i) + text + this.s.slice(i + n); this.f = this.f.slice(0, i) + text + this.f.slice(i + n); }
  private was: [string, string] | null = null;
}

const NOT_WORD = '(?<![\\p{L}\\p{N}])';
/** Where a word ends. "Monday's" is not "Monday": whose notes they are is part of the title. */
const END = "(?![\\p{L}\\p{N}]|'s(?!\\p{L}))";

// ---------- weekdays and months ----------
const WD = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)';
const WDA = '(?:mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)\\.?';
const DOW3: Record<string, number> = { mon: 1, lun: 1, tue: 2, mar: 2, wed: 3, mer: 3, thu: 4, jeu: 4, fri: 5, ven: 5, sat: 6, sam: 6, sun: 7, dim: 7 };
const dowOf = (w: string): number => DOW3[w.slice(0, 3)]!;
const dowsIn = (s: string): number[] => [...new Set([...s.matchAll(new RegExp(WD + '|' + WDA, 'gu'))].map(m => dowOf(m[0])))].sort((a, b) => a - b);

const MONTHS = '(?:janvier|january|janv?|fevrier|february|fevr?|feb|mars|march|mar|avril|april|avr|apr|mai|may|juin|june|jun|juillet|july|juil|jul|aout|august|aug|septembre|september|sept?|octobre|october|oct|novembre|november|nov|decembre|december|dec)\\.?';
const monthOf = (w: string): number => {
  const k = w.replace('.', '');
  if (k.startsWith('juil') || k === 'jul' || k === 'july') return 7;
  if (k.startsWith('jui') || k === 'jun' || k === 'june') return 6;
  return ({ jan: 1, fev: 2, feb: 2, mar: 3, avr: 4, apr: 4, mai: 5, may: 5, aou: 8, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 } as Record<string, number>)[k.slice(0, 3)] ?? 0;
};

const pad = (n: number) => String(n).padStart(2, '0');
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const key = (y: number, m: number, d: number): DayKey | null => (m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m) ? y + '-' + pad(m) + '-' + pad(d) : null);
const year = (k: DayKey) => Number(k.slice(0, 4));
/** `m`/`d` this year, or next year when that day has already gone by. */
function upcoming(today: DayKey, m: number, d: number): DayKey | null {
  const y = year(today);
  const k = key(y, m, d);
  return k && k >= today ? k : key(y + 1, m, d);
}
const fullYear = (s: string | undefined): number | null => (s ? (s.length === 2 ? 2000 + Number(s) : Number(s)) : null);
function addMonths(k: DayKey, n: number): DayKey {
  const [y, m, d] = k.split('-').map(Number) as [number, number, number];
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12), nm = (idx % 12) + 1;
  return ny + '-' + pad(nm) + '-' + pad(Math.min(d, daysIn(ny, nm)));
}
/** The next `dow` after `today`, never today. */
const nextWeekday = (today: DayKey, dow: number): DayKey => addDays(today, ((dow - isoDow(today) + 6) % 7) + 1);

// ---------- times ----------
export interface Found { at: string; dur?: number; start: number; end: number }
const hm = (h: number, m: number) => pad(h) + ':' + pad(m);
const AMPM = '([ap])\\.?\\s?m\\b\\.?';
const clock = (h: number, m: number, ap?: string): string | null => {
  if (m > 59) return null;
  if (ap) { if (h < 1 || h > 12) return null; return hm(ap === 'a' ? h % 12 : (h % 12) + 12, m); }
  return h > 23 ? null : hm(h, m);
};
const mins = (at: string) => Number(at.slice(0, 2)) * 60 + Number(at.slice(3));
const ofMins = (n: number) => hm(Math.floor((n + 1440) % 1440 / 60), (n + 1440) % 60);
/** Words that make "Nh" a duration ("for 2h"), and words that make it a time ("at 5h"). */
const FOR_RE = /(?<!\p{L})(?:for|pendant|during|about|around|environ|approx\.?|approximately|takes?|prend|~)\s*$/u;
const AT_RE = /(?<!\p{L})(?:at|a|vers|around|@|from|de|des)\s*$/u;
/** A word before a time that goes with it, the last one of a run ("at like", "maybe around"). */
const LEADS_TIME = /(?:^|[\s,;(])(at|a|vers|@|from|de|des|around|about|roughly|like|maybe|probably|environ|peut-etre)\s*$/u;
/** What may follow a time and says nothing more: how sure it is, or the half of the day already read. */
const TRAILS_TIME = new RegExp("^\\s*,?\\s*(?:maybe|or so|or (?:earlier|later)|sharp|pile|i (?:think|guess|believe)|peut-etre|je (?:crois|pense)|(?:in the (?:morning|afternoon|evening)|at night|du matin|du soir|de l'apres-midi))" + END, 'u');
/** A bare hour counts when the line ends there, or goes on with a comma, a day, a length or a small word: "at 3 with Anna", never "at 3 shops". */
const HOUR_NEXT = '(?=\\s*$|\\s*[,;)]|\\s+(?:for|to|till|until|or|ou|by|due|pour|avant|pendant|on|today|tomorrow|tonight|demain|ce\\s+soir|in|with|before|after|so|then|i|i\'m|we|we\'re|because|if|when|avec|chez|dans|apres|et(?!\\s+\\d)|and(?!\\s+\\d)|je|on|' + WD + ')' + END + ')';

const HOUR_WORD: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const HOUR_W = '(\\d{1,2}|' + Object.keys(HOUR_WORD).join('|') + ')';

/** The part of the day a line names, in the order they win. */
const PARTS: ['morning' | 'afternoon' | 'night', RegExp][] = [
  ['morning', new RegExp(NOT_WORD + '(?:morning|matin)' + END, 'u')],
  ['afternoon', new RegExp(NOT_WORD + '(?:evening|afternoon|apres[- ]midi)' + END, 'u')],
  ['night', new RegExp(NOT_WORD + '(?:tonight|night|soir|nuit)' + END, 'u')],
];

/** `half`: how the half of the day was known: written ("4 pm"), or only read from the hour ("at 4", "4:30"); neither for the 24-hour clock. */
interface Tm { at: string; start: number; end: number; midnight?: boolean; half?: 'written' | 'read' }
/** Every clock time in `f`, in order. Folded text in, positions in it out; `s` tells "à" from "a". */
function timesIn(f: string, s: string): Tm[] {
  const out: Tm[] = [];
  /** "à", never the article "a". */
  const isAt = (i: number) => f[i] !== 'a' || s[i]!.toLowerCase() === 'à';
  const put = (start: number, end: number, at: string | null, how: Partial<Tm> = {}) => {
    // A span another reading already took (the earlier reading is the more exact one).
    if (!at || out.some(o => start < o.end && end > o.start)) return;
    // The words before it ("at", "à", "vers", "around") go with it.
    let from = start;
    for (let m; (m = LEADS_TIME.exec(f.slice(0, from)));) {
      const i = m.index + m[0].indexOf(m[1]!);
      if (m[1] === 'a' && !isAt(i)) break;
      from = i;
    }
    out.push({ at, start: from, end, ...how });
  };
  const add = (m: RegExpExecArray, at: string | null, how: Partial<Tm> = {}) => put(m.index, m.index + m[0].length, at, how);
  // An hour said with no "am", "pm" or 24-hour figure ("at 3", "3:30", "half past two", "à 8 heures"): the line's own words decide
  // (morning, afternoon, tonight), else one to six are the afternoon and seven to eleven the morning. The night's own hours,
  // twelve to four, stay the night's ("2:00 tonight").
  const part = PARTS.find(([, re]) => re.test(f))?.[0];
  const spoken = (h: number): number | null => {
    if (h < 0 || h > 23) return null;
    if (h === 0 || h > 12) return h;
    if (part === 'night') return h % 12 < 5 ? h % 12 : h + 12;
    if (h === 12) return 12;
    return part === 'morning' ? h : part === 'afternoon' || h <= 6 ? h + 12 : h;
  };
  const shift = (h: number | null, min: number): string | null => (h === null ? null : ofMins(h * 60 + min));
  const read = (h: number): Partial<Tm> => (h >= 1 && h <= 12 ? { half: 'read' } : {});
  const addSaid = (m: RegExpExecArray, h: number, min = 0) => add(m, shift(spoken(h), min), read(h));
  /** The same for figures, unless they are on the 24-hour clock: "03:30", a departure or a waking ("flight 3:30", "alarm 6:30"),
   * and "6h30" (`asH`), as who writes "h" writes 18h30 for the evening. */
  const timetable = !part && byTimetable(f);
  const addFigures = (m: RegExpExecArray, h: string, min: number, asH = false) => {
    const n = Number(h);
    if (min > 59) return;
    if (h.startsWith('0')) add(m, clock(n, min));
    else if (timetable || (asH && !part && n >= 5)) add(m, clock(n, min), read(n));
    else addSaid(m, n, min);
  };
  const num = (w: string): number => HOUR_WORD[w] ?? Number(w);
  for (const m of f.matchAll(new RegExp(NOT_WORD + '(\\d{1,2}):(\\d{2})(?:\\s?' + AMPM + ')?' + END, 'gu'))) {
    if (m[3]) add(m, clock(Number(m[1]), Number(m[2]), m[3]), { half: 'written' }); else addFigures(m, m[1]!, Number(m[2]));
  }
  for (const m of f.matchAll(new RegExp(NOT_WORD + '(\\d{1,2})\\s?' + AMPM + END, 'gu'))) add(m, clock(Number(m[1]), 0, m[2]), { half: 'written' });
  for (const m of f.matchAll(new RegExp(NOT_WORD + '(\\d{1,2})\\s?h(?:\\s?(\\d{2}))?' + END, 'gu'))) {
    const n = Number(m[1]), min = m[2] ? Number(m[2]) : 0;
    const before = f.slice(0, m.index);
    if (FOR_RE.test(before)) continue;
    // "1h", "2h30" next to nothing: how long; "19h", "7h30", or anything after "at"/"à": a time.
    const marked = AT_RE.test(before);
    if (n < 5 && !marked) continue;
    if (m[2] && /^\s*(?:min|mn|minute)/u.test(f.slice(m.index + m[0].length))) continue;
    // "6h" alone is the 24-hour clock's; "à 6h" and "6h30" are read as said.
    if (marked || m[2] || part) addFigures(m, m[1]!, min, true); else add(m, clock(n, min));
  }
  for (const m of f.matchAll(new RegExp(NOT_WORD + '(?:noon|mid-?day|midi)(?:\\s+et\\s+(demie?|quart))?(?![\\p{L}\\p{N}-])', 'gu'))) add(m, m[1] ? (m[1] === 'quart' ? '12:15' : '12:30') : '12:00');
  for (const m of f.matchAll(new RegExp(NOT_WORD + '(?:midnight|minuit)' + END, 'gu'))) add(m, '00:00', { midnight: true });
  // "half past two", "quarter to five", "3 o'clock".
  for (const m of f.matchAll(new RegExp(NOT_WORD + '(half|quarter)\\s+(past|to)\\s+' + HOUR_W + END, 'gu'))) {
    if (m[1] === 'half' && m[2] === 'to') continue;
    addSaid(m, num(m[3]!), (m[2] === 'to' ? -1 : 1) * (m[1] === 'half' ? 30 : 15));
  }
  for (const m of f.matchAll(new RegExp(NOT_WORD + HOUR_W + "\\s?o'?clock" + END, 'gu'))) addSaid(m, num(m[1]!));
  // "à 15 heures", "à 15 heures 30", "à 3 heures et demie", "à 5 heures moins le quart": a time only after "à" or "vers" (else it is a length).
  for (const m of f.matchAll(new RegExp(NOT_WORD + '(\\d{1,2})\\s?heures?(?:\\s?(\\d{2})(?!\\s?(?:min|mn)))?(?:\\s+(et\\s+demie?|et\\s+quart|moins\\s+le\\s+quart))?' + END, 'gu'))) {
    const before = f.slice(0, m.index);
    if (FOR_RE.test(before) || !AT_RE.test(before)) continue;
    const extra = m[3] ? (m[3].startsWith('moins') ? -15 : m[3].endsWith('quart') ? 15 : 30) : 0;
    addSaid(m, Number(m[1]), (m[2] ? Number(m[2]) : 0) + extra);
  }
  // Two whole hours after a weekday or an explicit start, never a date or an arbitrary pair of numbers.
  const pair = new RegExp('(?:^|\\s)(?:' + WD + '|today|tomorrow|demain|from|de|at|a)\\s+(\\d{1,2})\\s*(?:[-–—]|to|till|until)\\s*(\\d{1,2})(?=\\s?am\\b|\\s?pm\\b|$|[,;\\s])', 'gu');
  for (const m of f.matchAll(pair)) {
    const start = m.index + m[0].search(/\d/u);
    const pairHours = f.slice(start, m.index + m[0].length).matchAll(/\d+/gu);
    for (const h of pairHours) { h.index += start; addSaid(h, Number(h[0])); }
  }
  // A bare hour after "at" or "à": "dentist friday at 3", "drinks tonight at like 8".
  for (const m of f.matchAll(new RegExp(NOT_WORD + '(\\d{1,2})' + HOUR_NEXT, 'gu'))) {
    const before = f.slice(0, m.index), pre = /(?:^|\s)(at|a|@|around|vers|by|before|due|avant|d'ici|no later than)(?:\s+(?:like|around|about|vers))?\s+$/u.exec(before);
    if (!pre || BEING_AT.test(before) || (pre[1] === 'a' && !isAt(m.index - pre[0].trimStart().length))) continue;
    if (Number(m[1]) >= 1) addSaid(m, Number(m[1]));
  }
  // A bare hour that ends or begins a range, or is the other of two, beside a time already read: "4:45 to 6", "2 till 4 pm", "5 or 6pm".
  for (const t of [...out]) {
    const next = new RegExp('^\\s*(?:-|–|—|to|till|until|a|or|ou)\\s*(\\d{1,2})' + HOUR_NEXT, 'u').exec(f.slice(t.end));
    if (next) { const m = /\d+/u.exec(next[0])!; m.index += t.end; addSaid(m, Number(m[0])); }
    const prev = /(?<![\p{L}\p{N}:.,-])(\d{1,2})\s*(?:-|–|—|to|till|until|or|ou)\s*$/u.exec(f.slice(0, t.start));
    if (prev) { const m = /\d+/u.exec(prev[0])!; m.index += prev.index; addSaid(m, Number(m[0])); }
  }
  return out.sort((a, b) => a.start - b.start);
}
/** "Look at 3 with Anna": three of them, not three o'clock. */
const BEING_AT = /(?<!\p{L})look(?:ing)?\s+at\s+$/u;

const RANGE = /^\s*(?:(?:-|\u2013|\u2014|to|till|until|a|au)\s*)?$/u;
const EITHER = /^\s*(?:or|ou)\s*$/u;
/**
 * The first time, joined to the next when the two make a range ("14h-15h30", "4:45 to 6"): when it starts and ends, and how long it lasts.
 * A half of the day that was only read follows the other time's: the end is the next time the clock reads that ("10:30 to 2"), the start the
 * last before a written end ("9 to 11 pm"). "5 or 6pm" is the first of the two, in the half of the second.
 */
function rangeOf(f: string, ts: Tm[]): { at: string; end: number; dur?: number } | null {
  const [a, b] = ts;
  if (!a || !b) return null;
  const between = f.slice(a.end, b.start), either = EITHER.test(between);
  if (!either && !RANGE.test(between)) return null;
  const turn = b.half === 'read' || (a.half === 'read' && b.half === 'written') ? 720 : 1440;
  const d = ((mins(b.at) - mins(a.at)) % turn + turn) % turn;
  const at = a.half === 'read' && b.half === 'written' ? ofMins(mins(b.at) - d) : a.at;
  return { at, end: b.end, dur: !either && d >= 5 && d <= 720 ? d : undefined };
}
/** The end of a time with what trails it ("4pm maybe", "at 3 in the afternoon"). */
const trail = (f: string, end: number): number => end + (TRAILS_TIME.exec(f.slice(end))?.[0].length ?? 0);

/** The first clock time in `text` ("19:00", "19h", "7:30 pm", "à 19h30", "noon"), and a range's length ("14h-15h30"); an `Nh` under five is a length, not a time. */
export function findTime(text: string): Found | null {
  const f = fold(text.normalize('NFC'));
  const ts = timesIn(f, text.normalize('NFC'));
  const a = ts[0];
  if (!a) return null;
  const r = rangeOf(f, ts);
  return { at: r?.at ?? a.at, dur: r?.dur, start: a.start, end: r?.end ?? a.end };
}

// ---------- the pieces of a line ----------
interface Recurrence { every: number; unit: 'day' | 'week' | 'month'; weekdays: number[] }
const LIST = '(?:' + WD + 's?|' + WDA + ')(?:\\s*(?:,|&|/|and|et)\\s*(?:' + WD + 's?|' + WDA + '))*';
/** Monday to Friday: "every weekday", "on weekdays", "tous les jours de la semaine", "en semaine". */
const WEEKDAYS = new RegExp(NOT_WORD + "(?:(?:every|each)\\s+weekday|(?:on\\s+)?weekdays|(?:tous\\s+les|chaque)\\s+jours?\\s+(?:de\\s+(?:la\\s+)?semaine|ouvres|ouvrables)|en\\s+semaine)" + END, 'u');
const RECUR = [
  new RegExp(NOT_WORD + '(?:every|each)\\s+(?:(\\d+|other)\\s+)?(?:(day|week|month)s?|(' + LIST + '))' + END, 'u'),
  new RegExp(NOT_WORD + "(?:chaque|tous\\s+les|toutes\\s+les)\\s+(?:(\\d+)\\s+)?(?:(jour|semaine|mois)s?|(" + LIST + '))' + END, 'u'),
  // "Mondays", "les lundis": a plural weekday is a repeat on its own.
  new RegExp(NOT_WORD + '(?:(?:tous\\s+)?les\\s+)?((?:' + WD + 's)(?:\\s*(?:,|&|and|et)\\s*' + WD + 's)*)' + END, 'u'),
];
const UNIT: Record<string, Recurrence['unit']> = { day: 'day', jour: 'day', week: 'week', semaine: 'week', month: 'month', mois: 'month' };

function takeRecurrence(w: Work): Recurrence | null {
  if (w.take(WEEKDAYS)) return { every: 1, unit: 'week', weekdays: [1, 2, 3, 4, 5] };
  for (const re of RECUR) {
    const m = w.take(re);
    if (!m) continue;
    if (re === RECUR[2]) return { every: 1, unit: 'week', weekdays: dowsIn(m[1]!) };
    const n = m[1] === 'other' ? 2 : Number(m[1] ?? 1);
    if (m[3]) return { every: n, unit: 'week', weekdays: dowsIn(m[3]) };
    return { every: Math.max(1, n), unit: UNIT[m[2]!]!, weekdays: [] };
  }
  return null;
}

const NUM = '(\\d+(?:[.,]\\d+)?)';
const DURATION = new RegExp(NOT_WORD + '(?:(?:for|pendant|during|about|around|environ|approx\\.?|approximately|takes?|prend|~)\\s*)?' + NUM + '\\s?(?:(h|hrs?|hours?|heures?)(?:\\s?(\\d{1,2})(?:\\s?(?:min(?:ute)?s?|mn))?)?|(min(?:ute)?s?|mn))' + END, 'u');
/** "10 min", "1h", "1 h 30", "2 hours", "for 45 minutes": minutes, 1 to 1440. */
// A length in words. It is one only after a word that says so ("for an hour", "pendant une heure") or set apart by a comma or a bracket
// ("tidy the desk, half an hour"): "book an hour with the coach" keeps its hour.
const MIN_WORD: Record<string, number> = { five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, cinq: 5, dix: 10, quinze: 15, vingt: 20, trente: 30, quarante: 40, 'quarante-cinq': 45 };
const HOURS_WORD: Record<string, number> = { two: 2, three: 3, four: 4, deux: 2, trois: 3, quatre: 4 };
const WORD_LENGTHS: [string, (m: RegExpExecArray) => number][] = [
  ["(?:an|one)\\s+hour\\s+and\\s+a\\s+half|une\\s+heure\\s+et\\s+demie", () => 90],
  ["half\\s+an\\s+hour|(?:une\\s+)?demi[- ]heure", () => 30],
  ["a\\s+quarter\\s+of\\s+an\\s+hour|un\\s+quart\\s+d'heure", () => 15],
  ["(?:an|one)\\s+hour|une\\s+heure", () => 60],
  ['(' + Object.keys(HOURS_WORD).join('|') + ')\\s+(?:hours|heures)', m => HOURS_WORD[m[1]!]! * 60],
  ['(' + Object.keys(MIN_WORD).sort((a, b) => b.length - a.length).join('|') + ')\\s+(?:minutes?|mins?)', m => MIN_WORD[m[1]!]!],
];
const LENGTH_LEAD = '(?:' + NOT_WORD + '(?:for|pendant|during|about|around|environ)\\s+|[,(~]\\s*)';
function takeWordLength(w: Work, afterBlock: boolean): number | null {
  for (const [phrase, value] of WORD_LENGTHS) {
    const m = new RegExp((afterBlock ? '(?:^\\s*|' + LENGTH_LEAD + ')' : LENGTH_LEAD) + '(?:' + phrase + ')' + END, 'u').exec(w.f);
    if (!m) continue;
    // The captured group, if the phrase has one, is the first after the lead.
    const inner = new RegExp(phrase, 'u').exec(m[0])!;
    w.put(m.index, m[0].length, m[0].startsWith(',') ? ',' : m[0].startsWith('(') ? '(' : HOLE);
    return value(inner);
  }
  return null;
}

function takeDuration(w: Work, afterBlock = false): number | null {
  const m = DURATION.exec(w.f);
  if (!m) return takeWordLength(w, afterBlock);
  const n = Number(m[1]!.replace(',', '.'));
  const total = Math.round(m[2] ? n * 60 + Number(m[3] ?? 0) : n);
  if (!(total >= 1 && total <= 1440)) return null;
  w.put(m.index, m[0].length, HOLE);
  return total;
}

function takeTime(w: Work): { at: string; dur?: number } | null {
  const ts = timesIn(w.f, w.s);
  const a = ts[0];
  if (!a) return null;
  const r = rangeOf(w.f, ts);
  w.put(a.start, trail(w.f, r?.end ?? a.end) - a.start, HOLE);
  return { at: r?.at ?? a.at, dur: r?.dur };
}

/** "In an hour", "dans 20 minutes": the clock then. */
const SOON = new RegExp(NOT_WORD + "(?:in|dans)\\s+(?:(half\\s+an\\s+hour|une\\s+demi[- ]heure)|(an|one|une|two|deux|three|trois|\\d{1,3})\\s?(h|hours?|heures?|min(?:ute)?s?|mn))" + END, 'u');
function takeSoon(w: Work, ctx: ParseContext): { at: string } | null {
  if (ctx.now === undefined) return null;
  const m = w.take(SOON);
  if (!m) return null;
  return { at: wallOf(ctx.now + 60_000 * (m[1] ? 30 : countOf(m[2]!) * (m[3]!.startsWith('h') ? 60 : 1)), ctx.zone) };
}

// ---- a deadline's time ("by 17:00", "before 5pm", "avant 17h", "pour le 26/10 à 17h"): the time of a deadline, not an appointment ----
/** The words that make what follows a deadline. "pour" alone is one only when a time or a date follows it. */
const DEADLINE_WORD = "(?:no later than|by|before|deadline(?:\\s+is)?|due(?:\\s+(?:by|on|at))?|a (?:rendre|remettre|deposer)(?:\\s+(?:avant|pour))?|au plus tard|echeance|avant|d'ici|jusqu'a|pour)";
const DEADLINE = new RegExp(NOT_WORD + DEADLINE_WORD + '[:\\s]+', 'gu');
/** What may stand between a deadline's day and its time ("by Friday at 17:00"). */
const TO_TIME = /^\s*,?\s*(?:(?:at|a|vers|by|avant)\s+)?$/u;
const DEADLINE_AFTER = /^\s*(?:at the latest|latest|au plus tard)\b/u;

/** A day written at the very start of `text`, and how many characters it takes. */
function dayAt(text: string, today: DayKey): { day: DayKey; len: number } | null {
  const lead = /^\s*/u.exec(text)![0].length, w = new Work(text.slice(lead), true);
  const day = takeDate(w, today);
  return day ? { day, len: text.length - w.s.length + 1 } : null; // one HOLE stands for it
}

/** Bind a deadline to its own day before parsing the remaining work period. Only cut the matched
 * span, so a second day cannot leak into the title or take the place of the deadline. */
function takeDeadline(w: Work, today: DayKey): { day?: DayKey; time?: string } | null {
  const times = timesIn(w.f, w.s), timeOf = (tm: Tm) => (tm.midnight ? '23:59' : tm.at);
  // "By Friday 17:00", "before 5pm Friday", "due 26/10 at 9:30", "by the end of the month".
  for (const m of w.f.matchAll(DEADLINE)) {
    const from = m.index + m[0].length;
    let d = dayAt(w.s.slice(from), today);
    const at = from + (d?.len ?? 0), tm = times.find(x => x.end > at && TO_TIME.test(w.f.slice(at, Math.max(at, x.start))));
    if (!tm && !d) continue;
    let end = tm?.end ?? at;
    if (tm && !d && (d = dayAt(w.s.slice(tm.end), today))) end += d.len;
    w.put(m.index, end - m.index, HOLE);
    return { ...(d ? { day: d.day } : {}), ...(tm ? { time: timeOf(tm) } : {}) };
  }
  // "Friday 17:00 latest", "vendredi à 17h au plus tard": the day right before the time.
  for (const tm of times) {
    const suffix = DEADLINE_AFTER.exec(w.f.slice(tm.end));
    if (!suffix) continue;
    const before = w.s.slice(0, tm.start), starts = [...before.matchAll(/(?<=^|\s)\S/gu)].map(m => m.index).slice(-5);
    const start = starts.find(i => dayAt(before.slice(i).trimEnd(), today)?.len === before.slice(i).trimEnd().length);
    const day = start === undefined ? undefined : dayAt(before.slice(start), today)!.day, i = start ?? tm.start;
    w.put(i, tm.end + suffix[0].length - i, HOLE);
    return { ...(day ? { day } : {}), time: timeOf(tm) };
  }
  return null;
}

const COUNT_WORD: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10, quinze: 15 };
const COUNT = '(\\d+|' + Object.keys(COUNT_WORD).join('|') + ')';
const countOf = (w: string): number => COUNT_WORD[w] ?? Number(w);
const ONES = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'];
const ORDINALS = [...ONES, 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth', ...ONES.map(x => 'twenty-' + x), 'thirtieth', 'thirty-first'];
const ORDINAL = '(?:' + ORDINALS.join('|').replaceAll('-', '[- ]') + ')';

// A word before a date that goes with it ("for Friday", "pour le 26/10", "by tomorrow").
const PRE = '(?:(?:pour|avant|jusqu\'a|jusqu\'au|d\'ici|by|before|until|for|on|next|this|ce|cette|le|la|the)\\s+){0,2}';
const MORN = '(?:\\s+(?:morning|evening|afternoon|night|matin|soir|apres-midi|apres midi))?';
const ORD = '(?:st|nd|rd|th|er|e)?';
/** A weekday beside a date ("friday november 27th", "vendredi 27/11"). */
const BESIDE = '(?:(?<wd>' + WD + '|' + WDA + '),?\\s+(?:(?:the|le)\\s+)?)?';
/** What may follow a day of the month that stands alone: the end, a time, or a small word. Never a thing: "the 3rd floor", "le 2 pièces". */
const NTH_NEXT = "(?=\\s*$|\\s*[,;:)]|\\s+(?:(?:at|a|vers|from|de)\\s+\\d|\\d{1,2}(?::|h|\\s?[ap]m)|(?:with|before|after|so|then|i|i'm|we|we're|to|for|from|in|if|when|because|avec|chez|pour|avant|apres|je|on|and(?!\\s+(?:the\\s+)?(?:\\d|" + ORDINAL + '))|et(?!\\s+(?:le\\s+)?\\d))' + END + '))';
/** "On the 26th", "before the third", "le 24", "friday the 27th"; and "vendredi 27", which is a date only when the two agree. */
const NTH = [
  '(?:(?:on|by|before|until|for|due)\\s+(?:the\\s+)?' + BESIDE + '|(?<=(?:is|are)\\s+)the\\s+|(?<wd2>' + WD + '),?\\s+(?:the\\s+)?)(?<d>\\d{1,2})(?:st|nd|rd|th)',
  '(?:on|by|before|until|due)\\s+the\\s+(?<d>' + ORDINAL + ')',
  "(?:(?:avant|pour|d'ici)\\s+)?(?:le\\s+|(?:jusqu'|d'ici\\s+)au\\s+)" + BESIDE + '(?<d>\\d{1,2})(?:er)?',
  PRE + '(?<wd>' + WD + ')\\s+(?<d>\\d{1,2})',
].map(re => new RegExp(NOT_WORD + re + NTH_NEXT, 'u'));
/** "26" or "sixteenth" as a number. */
const dayNo = (d: string): number => (/^\d/.test(d) ? Number(d) : ORDINALS.indexOf(d.replace(' ', '-')) + 1);
/** The next day of the month `d`, today included. */
function nextNth(today: DayKey, d: number): DayKey | null {
  for (let i = 0; i < 12; i++) {
    const month = addMonths(today.slice(0, 8) + '01', i), k = key(year(month), Number(month.slice(5, 7)), d);
    if (k && k >= today) return k;
  }
  return null;
}

type Groups = Record<string, string | undefined>;
/** A day in the line: today/tomorrow, a weekday (the next one, never today), 26/10, 26 oct, ISO, the 26th, in 3 days. */
function takeDate(w: Work, today: DayKey): DayKey | null {
  let m: RegExpExecArray | null;
  const tryRe = (re: string) => (m = w.take(new RegExp(NOT_WORD + re + END, 'u')));
  const dow = isoDow(today);
  /** A date with its weekday beside it. When the two disagree the weekday stays in the title, so that the person sees it. */
  const dated = (date: string, read: (g: Groups) => DayKey | null): DayKey | null => {
    if (!tryRe(PRE + BESIDE + date)) return null;
    const k = read(m!.groups!), wd = m!.groups!.wd;
    if (k && (!wd || dowOf(wd) === isoDow(k))) return k;
    w.undo();
    return k && tryRe(PRE + date) ? k : null;
  };
  // "Tonight's concert": the day that opens the line as whose it is, is its day.
  if ((m = w.take(new RegExp('^\\s*(today|tonight|tomorrow|' + WD + ")'s\\s+(?=\\p{L})", 'u')))) return m[1] === 'tomorrow' ? addDays(today, 1) : m[1]!.startsWith('to') ? today : nextWeekday(today, dowOf(m[1]!));
  const iso = dated('(?<y>\\d{4})-(?<mo>\\d{2})-(?<d>\\d{2})', g => key(Number(g.y), Number(g.mo), Number(g.d)));
  if (iso) return iso;
  // "Thursday in two weeks": the Thursday nearest to that day.
  if (tryRe(PRE + '(' + WD + ')' + MORN + '\\s+(?:in|dans)\\s+' + COUNT + '\\s+(days?|jours?|weeks?|semaines?)')) {
    const near = addDays(today, countOf(m![2]!) * (/^[ws]/.test(m![3]!) ? 7 : 1));
    return addDays(near, ((dowOf(m![1]!) - isoDow(near) + 10) % 7) - 3);
  }
  if (tryRe(PRE + '(?:(?:the\\s+)?day\\s+)?after\\s+tomorrow' + MORN) || tryRe(PRE + 'apres[- ]demain' + MORN)) return addDays(today, 2);
  if (tryRe(PRE + '(?:tomorrow|tmrw|demain)' + MORN)) return addDays(today, 1);
  if (tryRe(PRE + "(?:today|aujourd'hui|tonight|ce\\s+soir|cette\\s+nuit|ce\\s+matin|cet\\s+apres-midi|this\\s+(?:morning|evening|afternoon))")) return today;
  if (tryRe('(?:in|dans)\\s+' + COUNT + '\\s+(days?|jours?|weeks?|semaines?|months?|mois)')) {
    const n = countOf(m![1]!), u = m![2]!;
    // "Dans huit jours" is a week and "dans quinze jours" two, as French counts them.
    if (u.startsWith('j') && (m![1] === 'huit' || m![1] === 'quinze')) return addDays(today, m![1] === 'huit' ? 7 : 14);
    return u.startsWith('d') || u.startsWith('j') ? addDays(today, n) : u.startsWith('w') || u.startsWith('s') ? addDays(today, 7 * n) : addMonths(today, n);
  }
  // The weekend is its Saturday, or today once it has begun; "next weekend" said during one is the one after.
  if (tryRe(PRE + 'week-?end(?:\\s+prochain)?')) {
    const after = /next|prochain/.test(m![0]);
    return dow >= 6 ? (after ? addDays(today, 13 - dow) : today) : addDays(today, 6 - dow);
  }
  // A day of next week; next week alone is its Monday, next month its first day.
  if (tryRe(PRE + '(' + WD + ')' + MORN + '\\s+(?:of\\s+)?(?:next\\s+week|(?:de\\s+)?(?:la\\s+)?semaine\\s+prochaine)')) return addDays(today, 7 - dow + dowOf(m![1]!));
  if (tryRe('(?:next\\s+week|(?:la\\s+)?semaine\\s+prochaine)')) return addDays(today, 8 - dow);
  if (tryRe('(?:next\\s+month|(?:le\\s+)?mois\\s+prochain)')) return addMonths(today.slice(0, 8) + '01', 1);
  // The end of the week is its Friday (its Sunday once Friday has gone), of the month its last day, of the year 31 December.
  if (tryRe(PRE + "(?:end\\s+of\\s+(?:the\\s+)?|fin\\s+(?:de\\s+la\\s+|du\\s+|de\\s+l'|de\\s+)?)(week|month|year|semaine|mois|annee)")) {
    const u = m![1]!;
    if (u === 'week' || u === 'semaine') return dow <= 5 ? addDays(today, 5 - dow) : addDays(today, 7 - dow);
    if (u === 'month' || u === 'mois') return today.slice(0, 8) + pad(daysIn(year(today), Number(today.slice(5, 7))));
    return year(today) + '-12-31';
  }
  // "A week on Monday", "lundi en huit": the one after the next; "lundi en quinze", the one after that.
  if (tryRe('a\\s+week\\s+(?:on|from)\\s+(' + WD + ')')) return addDays(nextWeekday(today, dowOf(m![1]!)), 7);
  if (tryRe(PRE + '(' + WD + ')\\s+en\\s+(huit|quinze)')) return addDays(nextWeekday(today, dowOf(m![1]!)), m![2] === 'huit' ? 7 : 14);
  const figures = (g: Groups) => {
    let d = Number(g.d), mo = Number(g.mo);
    if (d <= 12 && mo > 12) [d, mo] = [mo, d]; // 10/26: month first, only when that is the one way it reads
    const y = fullYear(g.y);
    return y ? key(y, mo, d) : upcoming(today, mo, d);
  };
  const named = (g: Groups) => (g.y ? key(Number(g.y), monthOf(g.mo!), dayNo(g.d!)) : upcoming(today, monthOf(g.mo!), dayNo(g.d!)));
  const k = dated('(?<d>\\d{1,2})/(?<mo>\\d{1,2})(?:/(?<y>\\d{2,4}))?', figures)
    ?? dated('(?<d>\\d{1,2})\\.(?<mo>\\d{1,2})\\.(?<y>\\d{2,4})?', figures)
    ?? dated('(?<d>\\d{1,2})' + ORD + "\\s+(?:of\\s+|de\\s+|d')?(?<mo>" + MONTHS + ')(?:\\s+(?<y>\\d{4}))?', named)
    ?? dated('(?<d>' + ORDINAL + ')\\s+(?:of\\s+)?(?<mo>' + MONTHS + ')', named)
    ?? dated('(?<mo>' + MONTHS + ')\\s+(?<d>\\d{1,2})' + ORD + '(?:,?\\s+(?<y>\\d{4}))?', named);
  if (k) return k;
  // A day of the month alone.
  for (const re of NTH) {
    if (!(m = w.take(re))) continue;
    const { d, wd, wd2 } = m.groups!, day = nextNth(today, dayNo(d!)), beside = wd ?? wd2;
    if (day && (!beside || dowOf(beside) === isoDow(day))) return day;
    w.undo();
  }
  // A weekday by its full name, or short ("fri") after a word that says it is a day.
  if (tryRe(PRE + '(' + WD + ')(?:\\s+(?:prochain|next|this\\s+week|cette\\s+semaine))?' + MORN) || tryRe('(?:(?:on|by|before|until|for|next|this|le|ce)\\s+)(' + WDA + ')' + MORN)) return nextWeekday(today, dowOf(m![1]!));
  // Whose it is, further on ("the slides for tomorrow's class"): the day, and the words stay.
  const whose = w.anchored ? null : new RegExp(NOT_WORD + "(today|tonight|tomorrow)'s(?!\\p{L})", 'u').exec(w.f);
  return whose && (whose[1] === 'tomorrow' ? addDays(today, 1) : today);
}

// The last day of a repeat: "every Monday 19:00 until 31 Dec", "jusqu'au 31 décembre". Only read in a line that repeats, and only when the date follows the word.
const UNTIL = new RegExp(NOT_WORD + "(?:until|till|through|jusqu'au|jusqu'a|jusqu'en|jusque)\\s+", 'u');
function takeUntil(w: Work, today: DayKey): DayKey | null {
  const s0 = w.s, f0 = w.f;
  const m = w.take(UNTIL);
  if (!m) return null;
  const g0 = w.f;
  const k = takeDate(w, today);
  let i = 0;
  while (i < g0.length && g0[i] === w.f[i]) i++;
  if (k && !g0.slice(m.index, i).trim()) return k;
  w.s = s0; w.f = f0;
  return null;
}

/** What comes before "at X" when "at X" is what is said ("be at the clinic", "look at the slides"), not where a thing happens. */
const BEING = new RegExp(NOT_WORD + '(?:be|is|are|am|it\'s|look(?:ing)?|etre|est|sont|sera|c\'est)\\s*$', 'u');

/** "at <a place the person has>": the place, and it leaves the title. */
function takePlace(w: Work, places: Named[]): string | null {
  const byLength = [...places].sort((a, b) => norm(b.name).length - norm(a.name).length);
  for (const p of byLength) {
    const words = norm(p.name).split(' ').filter(Boolean);
    if (!words.length) continue;
    const name = words.map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join("[^\\p{L}\\p{N}]+");
    const m = new RegExp(NOT_WORD + "(?:at|a|in|dans|chez|au|aux|@)\\s+(?:(?:the|le|la)\\s+|l')?" + name + END, 'u').exec(w.f);
    if (!m) continue;
    // "at Hill House 602", "at Home Depot", "Tom is at Office": the room, a longer name, or being there, is what the card says, so the words stay in the title; the place is set all the same.
    if (!/^[^\S\u205f]*[\d\p{Lu}]/u.test(w.s.slice(m.index + m[0].length)) && !BEING.test(w.f.slice(0, m.index))) w.put(m.index, m[0].length, HOLE);
    return p.id;
  }
  return null;
}

/** "The fair is [on friday]", "[tomorrow] is the opening": the "is" that touched the day or the time goes with it. True when there was one. */
const IS = '(?:is|are|will\\s+be|est|sont|sera|seront)';
const IS_BEFORE = new RegExp("(?<=\\S)(?:\\s+(?:(?:that|which|qui)\\s+)?" + IS + "|[\\s.,;]+(?:it's|it\\s+is|that's|c'est))" + '(?:\\s+(?:on|at))?\\s*(?=' + HOLE + ')', 'u');
const IS_AFTER = new RegExp('^\\s*' + HOLE + "[\\s,]*(?:" + IS + "|it's|that's|c'est)\\s+(?=\\S)", 'u');
const takeIs = (w: Work): boolean => !!(w.take(IS_BEFORE) ?? w.take(IS_AFTER));

const ARTICLE = /^(?:l'|(?:the|my|our|a|an|this|that|la|le|les|un|une|mon|ma|mes|notre|ce|cette)(?![\p{L}\p{N}]))/u;
const DANGLING = /(?:^|\s)(?:on|by|for|at|to|the|and|le|la|les|pour|a|et|de|du|before|avant|vers|until|every|chaque)$/u;

/** What is left of the line, as a title: spaces and stray punctuation tidied, "at X" after a time read as ", X", first letter up. */
function tidy(w: Work, hasTime: boolean): string {
  if (hasTime) {
    const m = /(?<=\s)(at|a)\s+(?=\S)/u.exec(w.f);
    if (m && (m[1] === 'at' || w.s[m.index] === 'à' || w.s[m.index] === 'À') && !ARTICLE.test(w.f.slice(m.index + m[0].length)) && w.f.slice(0, m.index).trim() && !BEING.test(w.f.slice(0, m.index))) w.put(m.index, m[0].length, ', ');
  }
  // A small word left at the end goes only when what followed it was cut: "the shop Tom asked for" keeps its own.
  const open = new RegExp(HOLE + '[\\s,;:.\\-–—]*$', 'u').test(w.s);
  let s = w.s.replace(/[(\[]\s*[)\]]/g, ' ').replace(/\s+/g, ' ').replace(/\s+([,;:.])/g, '$1').replace(/([,;:])\s*(?:[,;:.]\s*)+/g, '$1 ').trim();
  for (;;) {
    const next = s.replace(/^[\s,;:.\-–—]+/, '').replace(/[\s,;:.\-–—]+$/, '').replace(/[\s,]+$/, '');
    const f = foldLine(next);
    const d = open ? DANGLING.exec(f) : null;
    const cut = d ? next.slice(0, d.index) : next;
    if (cut === s) break;
    s = cut;
  }
  return s ? s[0]!.toUpperCase() + s.slice(1) : '';
}

// ---------- reading a line ----------
/** `said`: how many words stood before the thing itself once the day and the time were out. */
interface Parts { title: string; said: number; /** The day to do it, when no deadline and no time was said: the day's hand. */ hand?: DayKey; slot?: Slot; clarify?: boolean; conflict?: boolean; at?: string; dueAt?: string; dur?: number; est?: number; due?: DayKey; until?: DayKey; where?: string; recur?: Recurrence }

/** The words that make a day a deadline and not a day to do it: in what `takeDate` cut ("for friday", "end of the month"), or just before it ("the sale ends friday"). */
const BY_DAY = /(?:^|\s)(?:by|before|until|till|for|pour|avant|d'ici|jusqu'(?:a|au))\s|end\s+of|fin\s+d/u;
const DUE_BEFORE = new RegExp(NOT_WORD + "(?:due|ends?|expires?|deadline|a\\s+rendre|finit|finissent|se\\s+termine(?:nt)?|expirent?|echeance)\\s*(?::\\s*)?" + HOLE, 'u');

/** "[Create] a task for tomorrow when the shop opens": the day is the card's own, and the thing is what follows. */
const CARDS_DAY = new RegExp('^(?:' + CREATE + '\\s+)?(?:an?|une?)\\s+' + CARD + '\\s*' + HOLE + "\\s*(?:(?:that|qui|que)\\s+(?=\\S)|(?=(?:when|where|quand|ou)\\s))", 'u');

const SLOT_LEAD = /^(?:block(?: off| out)?(?: time)?|set aside|time ?block|work slot|slot|bloquer|bloque|(?:reserver )?(?:un )?creneau)(?=\s|:)/u;
/** The title's own words say what its time means; else only a consistent prior choice for exactly this title settles it.
 * Corrections teach by changing the card itself. There is no extra history to sync or delete. */
function meaning(title: string, ctx: ParseContext) {
  const said = timeRole(fold(title));
  if (said) return said;
  const key = norm(title);
  const votes = new Set<string>();
  for (const t of ctx.tasks) {
    if (t.status === 'dropped' || t.template || norm(t.title) !== key) continue;
    if (t.at) votes.add('appointment');
    if (t.slot) votes.add('slot');
    if (t.dueAt && !t.slot) votes.add('deadline');
  }
  if (votes.size === 1) return [...votes][0];
  return 'ask';
}

function extract(text: string, ctx: ParseContext): Parts {
  // "Call the pool. They close at 5": what is said about a thing to do is not its day or its time, and stays as it is.
  const about = aboutLast(text);
  if (about) { const p = extract(text.slice(0, about.at), ctx); return { ...p, title: p.title + '. ' + about.text }; }
  const w = new Work(text);
  const recur = takeRecurrence(w);
  const byDay = recur ? null : takeDeadline(w, ctx.today);
  // "Une carte pour vendredi quand…": the "pour" reads as a deadline's, and the day is the card's.
  const cards = byDay?.day && !byDay.time && w.take(CARDS_DAY) ? byDay.day : null;
  const deadline = cards ? null : byDay;
  const labeled = !recur && !deadline && w.take(/^(?:deadline|echeance)\s*:\s*/u);
  const time: { at: string; dur?: number } | null = takeTime(w) ?? (recur ? null : takeSoon(w, ctx));
  const explicit = !recur && time && w.take(SLOT_LEAD);
  const len = takeDuration(w, !!explicit);
  const until = recur ? takeUntil(w, ctx.today) : null;
  w.got = '';
  const day = cards ?? takeDate(w, ctx.today);
  const own = cards ?? (day && w.take(CARDS_DAY));
  // With nothing cut ("the slides for tomorrow's class") the day is whose the thing is, not when it is done.
  const by = !own && (!w.got || BY_DAY.test(w.got) || DUE_BEFORE.test(w.f));
  const where = takePlace(w, ctx.places);
  if (explicit) w.take(/^[\s:]*(?:(?:for|to|pour|de|du temps pour)\s+)+/u);
  if (time && deadline) w.take(/,\s*work on it\s*$/u);
  if (time && !explicit) w.take(new RegExp('^(?=\\s*' + HOLE + ')[\\s,:]*(?:for|pour)\\s+(?=\\S)', 'u')); // "noon on thursday for the audition"
  const is = (time || day || deadline) && takeIs(w);
  const left = tidy(w, !!time), rest = left.slice(toListLength(left) || (time || day || deadline ? linkLength(left) : 0)), lead = rest.slice(0, openingLength(rest)), bare = rest.slice(lead.length);
  // "I have a call with Anna" at a time, or an event on a day: the event is the title.
  const have = time || day || deadline ? haveLength(fold(bare), !!time) : 0;
  const p: Parts = { title: upper(bare.slice(have)), said: words(lead) };
  if (recur) p.recur = recur;
  if (until) p.until = until;
  if (where) p.where = where;
  if (deadline?.time) p.dueAt = deadline.time;
  if (!time) {
    if (len) p.est = len;
    // "Write the report tuesday, due friday": the day to do it, and the deadline.
    const due = deadline?.day ?? (day && (deadline || labeled || recur || by) ? day : null);
    if (due) p.due = due;
    if (day && day !== due) p.hand = day;
    return p;
  }
  if (labeled) {
    p.dueAt = time.at;
    if (day) p.due = day;
    if (len) p.est = len;
    return p;
  }
  const dur = time.dur ?? len;
  const said = explicit ? 'slot' : recur || have || !p.title ? 'appointment' : meaning(p.title, ctx);
  const role = said === 'ask' && is ? 'appointment' : said; // "the quiz with Tom is thursday at 8pm" says when something happens
  if (role === 'slot' || (role === 'ask' && deadline && !/^(call|appeler)\b/u.test(fold(p.title)))) {
    p.slot = { day: day ?? dayOfTime(time.at, ctx), at: time.at, dur: Math.max(5, dur ?? 30) };
    if (deadline) p.due = deadline.day ?? p.slot.day;
  } else if (role === 'deadline' && !deadline && !dur) {
    p.dueAt = time.at;
    if (day) p.due = day;
  } else {
    p.at = time.at;
    if (dur) p.dur = dur;
    if (day || deadline?.day) p.due = day ?? deadline!.day;
    if (deadline?.day && day && day !== deadline.day) p.conflict = true;
    if (role === 'ask' && !deadline) p.clarify = true;
  }
  return p;
}

/** A run of spaces reads as one. The patterns try every way to share a run between them, so a pasted table with thousands of spaces would hang the app. */
const oneSpace = (s: string): string => s.normalize('NFC').replace(/[^\S\r\n]{2,}/gu, ' ');

/** The editor offers the same interpretation as Home without applying a command or rewriting the title. */
export function timeHint(line: string, ctx: ParseContext) {
  const text = oneSpace(line);
  if (!findTime(text)) return null;
  const p = extract(text, ctx);
  return p.conflict || p.recur ? null : p;
}

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const QUESTION = /^(?:what|what's|whats|who|whom|whose|when|why|how|which|qui|quoi|quand|pourquoi|comment|quel|quels|quelle|quelles|combien|est-ce)(?![\p{L}\p{N}])/u;
/** "When I'm in Lyon I need to…" says when, and asks nothing. "When do I need to…" asks. */
const WHEN_THEN = /^(?:when|quand)\s+(?!(?:do|does|did|is|are|was|were|am|will|would|should|can|could|must|have|has|est|sont|dois|doit|devons|faut|vais|va|peut|puis)(?!\p{L}))\S+\s+\S/u;
const FACT_VERB = '(is|was|has|had|likes|lives|works|est|etait|a|aime|habite|travaille)';
const STATEMENT = new RegExp("^\\p{Lu}[\\p{L}'-]*\\s+" + FACT_VERB + '\\s', 'u');
const NOTED = new RegExp('^' + FACT_VERB + '(?= |$)', 'u');
/** What stays a fact though it names a day: a habit ("le lundi"), how long it has been or will be so, and the past ("est partie lundi", "is born"). */
const NOT_THEN = new RegExp(NOT_WORD + "(?:le\\s+" + WD + "(?!\\s+(?:\\d|prochain|en\\s))|until|till|since|depuis|jusqu'(?:a|au|en)|(?:is|est|sont)\\s+(?:born|gone|(?:parti|venu|revenu|sorti|ne|mort|alle|arrive|rentre|tombe|passe|reste)e?s?))" + END, 'u');
/** "Anna is coming on friday", "Tom works sunday": something that happens on a day or at a time, so a card and not a fact. */
function happens(text: string, verb: string, ctx: ParseContext): boolean {
  const w = new Work(text);
  if (!/^(?:is|works|est|travaille)$/.test(verb) || NOT_THEN.test(w.f) || takeRecurrence(w)) return false;
  return !!takeTime(w) || !!takeSoon(w, ctx) || !!takeDate(w, ctx.today);
}

const saysWhen = (text: string, f: string): boolean => WHEN_THEN.test(f) && [...f.matchAll(/(?<=^\S+\s+\S+\s.*)\s(?=(?:i|we|je|on|nous|il)\s)/gu)].some(m => opensAnew(text.slice(m.index + 1)));

const BULLET = /^\s*(?:[-*•·–—]\s+|\d{1,2}[.)]\s+|\[[ xX]?\]\s*)/u;
/** The text without a list's bullet or number, an "R:" prefix, or what is said to the list ("add", "remind me to", "create a task to"). */
function stripPrefix(text: string): string {
  const s = text.replace(BULLET, '').replace(/^\s*r\s*:\s*/i, '').trim();
  return s.slice(toListLength(s, true)).trim();
}
/** And without what is said before the thing itself ("so I need to", "je dois"). */
function stripLead(text: string): string {
  const s = stripPrefix(text);
  return s.slice(openingLength(s));
}

/** Open, ordinary steps a done, move or drop may name. A standing obligation is not one: `planChanges` leaves it alone for update and drop, and "done" would close the series. */
const targets = (ctx: ParseContext): Named[] => ctx.tasks.filter(t => t.status === 'open' && !t.template).map(t => ({ id: t.id, name: t.title }));

type Target = { id: string } | { many: Named[] } | null;
function findTarget(q: string, pool: Named[]): Target {
  const bare = q.replace(/^\s*(?:the|my|a|an|le|la|les|l'|un|une|mon|ma|mes|des|du|de la)\s+/iu, '');
  for (const v of bare === q ? [q] : [q, bare]) {
    const r = findByName(v, pool);
    if ('id' in r) return r;
    if ('many' in r) return { many: r.many.slice(0, 5) };
  }
  // Not at the start of a title: the words together, then all the words anywhere in it.
  const want = norm(bare);
  if (!want) return null;
  const inside = pool.filter(p => (' ' + norm(p.name) + ' ').includes(' ' + want + ' '));
  if (inside.length === 1) return { id: inside[0]!.id };
  if (inside.length > 1) return { many: inside.slice(0, 5) };
  const ws = want.split(' ');
  const all = pool.filter(p => { const t = new Set(norm(p.name).split(' ')); return ws.every(x => t.has(x)); });
  if (all.length === 1) return { id: all[0]!.id };
  return all.length > 1 ? { many: all.slice(0, 5) } : null;
}

// The keyword is a word of its own: "finish the essay" and "terminer le rapport" are things to do, not done.
const DONE_WORD = '(?:done|finished|completed?|fait|faite|faits|faites|fini|finie|finis|finies|termine|terminee|termines|terminees)';
const DONE_PRE = /^(?:(?:done|finished|fait|fini|finie|termine|terminee|j'ai fini|j'ai fait|c'est fait)(?:\s*[:\-]\s*|\s+)|[✓✔☑]\s*[:\-]?\s*)(.+)$/u;
const DONE_SUF = new RegExp('^(.+?)\\s+(?:(?:is|are|est|sont)\\s+)?' + DONE_WORD + '$', 'u');
// Said as something that happened: "I paid the rent", "just finished the photos", "j'ai payé le loyer". Done only when the rest names a card.
const DID = [
  /^(?:i|i've|i have|we|we've|we have)\s+(?:just\s+|already\s+|finally\s+)?(?!need\s|feed\s|speed\s)(?:[a-z]+ed|paid|sent|done|made|bought|wrote|written|did|got|read|took|gave|went|built|sold|found|met)\s+(.+)$/u,
  /^just\s+(?:finished|did|done|completed)\s+(.+)$/u,
  /^(?:i'm|i\s+am|we're|we\s+are)\s+(?:done|finished)\s+with\s+(.+)$/u,
  /^j'ai\s+(?:deja\s+|enfin\s+|bien\s+)?\p{L}+(?:e|i|u|it|is)\s+(.+)$/u,
];
const DROP = /^(?:drop|abandon|scrap|supprime|supprimer|abandonne|abandonner)\s+(.+)$/u;
// Softer words for the same: a drop only when the rest names a card ("cancel the gym" with no such card is a thing to do).
const DROP_SOFT = /^(?:forget|cancel|remove|delete|laisser tomber|laisse tomber|annuler|annule|oublier|oublie|retirer|enlever)\s+(.+)$/u;
const MOVE = /^(?:move|push|postpone|reschedule|defer|reporter|reporte|deplacer|deplace|repousser|repousse|decaler|decale)\s+(.+)$/u;
const ARROW = /^(.+?)\s*(?:→|->|=>)\s*(.+)$/u;
const MOVE_TO = /\s(?:to|until|till|a|au|pour|jusqu'a|jusqu'au|vers)\s/gu;
// A move said as a fact: "the photos are for monday", "report tomorrow instead", "les impôts plutôt vendredi". Only when the rest names a card.
const MOVE_FOR = /^(.+?)\s+(?:is|are|est|sont)\s+(?:for|pour)\s+(.+)$/u;
const MOVED = /^(.+?)\s+(?:is|are|was|were|(?:has|have)\s+been|got|est|sont|a\s+ete|ont\s+ete)\s+(?:pushed|moved|postponed|rescheduled|delayed|put|(?:repouss|decal|report|deplac)ee?s?)\s+(?:back\s+)?(?:to|until|till|a|au|pour|jusqu'a|jusqu'au)\s+(.+)$/u;
const MOVE_INSTEAD = /^(.+)\s+(?:instead|plutot|finalement)$/u;
const MOVE_RATHER = /^(.+?)\s+(?:plutot|finalement|rather)\s+(.+)$/u;
// A line for a card's note: "note on the rent: …", "rent note: …", "note sur le loyer : …".
const NOTE_PRE = /^(?:note|comment|commentaire|remarque)\s+(?:(?:on|for|about|sur|pour)\s+)?(.+?)\s*:\s*(.+)$/u;
const NOTE_SUF = /^(.+?)\s+(?:note|comment|commentaire)\s*:\s*(.+)$/u;
// The timer, in words.
const PAUSE = /^(?:pause|stop|(?:pause|stop)\s+(?:the\s+)?timer|(?:arreter|arrete|stopper|stoppe|pause)\s+le\s+chrono|mettre\s+en\s+pause)$/u;
const START = /^(?:start|begin|resume|continue|commencer|commence|demarrer|demarre|lancer|lance|reprendre|reprends)\s+(?:(?:the\s+)?timer\s+(?:on|for)\s+|le\s+chrono\s+(?:sur|pour)\s+)?(.+)$/u;
const TOOK = /^(.+?)\s+(?:took|a\s+pris|m'a\s+pris)\s+(.+)$/u;
const SPENT = /^(?:(?:i\s+)?spent|j'ai\s+passe)\s+(.+?)\s+(?:on|sur)\s+(.+)$/u;
const LENGTH_ON = /^(.+?)\s+(?:on|sur)\s+(.+)$/u;

const create = (set: Record<string, unknown>) => ({ op: 'task.create' as const, set: set as { title: string } });
/** A card put in a day's hand. */
const inHand = (date: DayKey, id: string) => ({ op: 'day.update' as const, date, add: [id] });
/** The day a time with no date is on: today, or tomorrow when it has already passed today (the day-start rule decides which calendar day "today" at 09:00 is). */
function dayOfTime(at: string, ctx: ParseContext): DayKey {
  if (ctx.now === undefined) return ctx.today;
  return atOnDay(ctx.today, at, ctx.dayStart ?? '05:00', ctx.zone) <= ctx.now ? addDays(ctx.today, 1) : ctx.today;
}
const csOf = (changes: ChangeSet['changes']): ChangeSet => ({ v: 1, note: '', changes, bad: 0, by: 'me' });
const draft = (title: string): Partial<Task> => ({ title });
const upper = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** A date (and maybe a time) and nothing else: where a step moves to. */
function whenOnly(text: string, ctx: ParseContext): { due: DayKey; at?: string } | null {
  const w = new Work(text.replace(/^(?=the\s+\d)/iu, 'on ')); // "to the 26th"
  const at = takeTime(w);
  const due = takeDate(w, ctx.today);
  return due && !tidy(w, false) ? { due, ...(at ? { at: at.at } : {}) } : null;
}
/** A length and nothing else ("40 min", "1h30"): minutes. */
function lengthOnly(text: string): number | null {
  const w = new Work(text);
  const n = takeDuration(w);
  return n && !tidy(w, false) ? n : null;
}

// ---------- a name that is nearly right ----------
/** Edits between two words, a swap of two neighbours counting as one; stops caring past `max`. */
function edits(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur.push(v);
    }
    prev2 = prev; prev = cur;
  }
  return prev[b.length]!;
}
const SMALL = new Set(['the', 'a', 'an', 'my', 'le', 'la', 'les', 'l', 'un', 'une', 'mon', 'ma', 'mes', 'des', 'du', 'de', 'd']);
/** Cards whose title has every word asked for, one or more of them only nearly (a letter off in a word of four letters or more, two in one of seven; "f" for "ph"). Never the answer: an offer. */
function nearly(q: string, pool: Named[]): Named[] {
  const ws = norm(q).split(' ').filter(w => w && !SMALL.has(w));
  if (!ws.length) return [];
  const slack = (w: string) => (w.length >= 7 ? 2 : w.length >= 4 ? 1 : 0);
  const sound = (w: string) => w.replace(/ph/g, 'f');
  return pool.filter(p => {
    const have = norm(p.name).split(' ');
    return ws.every(w => have.includes(w) || (slack(w) > 0 && have.some(x => edits(sound(w), sound(x), slack(w)) <= slack(w))));
  }).slice(0, 5);
}

/** Done, move, drop, a note, the timer: the card and what to do, or why not; 'no' when the line is none of these. */
function command(text: string, f: string, ctx: ParseContext): HomeParse | 'no' {
  const pool = targets(ctx);
  const standing = ctx.tasks.filter(t => t.status === 'open' && t.template).map(t => ({ id: t.id, name: t.title }));
  type PickIntent = Extract<HomeParse, { kind: 'pick' }>['intent'];
  const nomatch: HomeParse = { kind: 'unknown', reason: 'nomatch', prefill: draft(text) };
  /** The card `q` names: its id, several to pick from, or nothing. `soft`: nothing is 'no' (the line is something else), not a card that was not found. */
  const only = ctx.only;
  const find = (intent: PickIntent, q: string, soft = false, from: Named[] = pool): { hit: string } | HomeParse | 'no' => {
    if (only && from.some(p => p.id === only)) return { hit: only };
    // A line that also names a standing obligation may mean it, which the parser leaves alone: never a guess at another step.
    if (from === pool && findTarget(q, standing)) return soft ? 'no' : nomatch;
    const r = findTarget(q, from);
    if (r && 'id' in r) return { hit: r.id };
    if (r) return { kind: 'pick', intent, candidates: r.many };
    const near = nearly(q, from);
    if (near.length) return { kind: 'pick', intent, candidates: near };
    return soft ? 'no' : nomatch;
  };
  const name = (id: string) => ctx.tasks.find(t => t.id === id)?.title ?? '';
  const aim = (intent: 'done' | 'move' | 'drop', q: string, change: (id: string) => ChangeSet['changes'][number], soft = false): HomeParse | 'no' => {
    const r = find(intent, q, soft);
    return r === 'no' || !('hit' in r) ? r : { kind: 'changes', cs: csOf([change(r.hit)]), intent, title: name(r.hit) };
  };
  // A captured part as written: the folded text has the same length as the text.
  const sub = (m: RegExpExecArray, i: number): string => {
    const j = f.indexOf(m[i]!, m.index);
    return text.slice(j, j + m[i]!.length).trim();
  };
  /** The last captured part, which ends the line, as written. */
  const last = (m: RegExpExecArray, i: number): string => text.slice(text.length - m[i]!.length).trim();
  let m: RegExpExecArray | null;

  // The timer: pause the one that runs.
  if (PAUSE.test(f)) return { kind: 'act', act: 'pause', title: '' };

  // A line for a card's note. Any open card may have one, a standing obligation too.
  if ((m = NOTE_PRE.exec(f)) || (m = NOTE_SUF.exec(f))) {
    const open = ctx.tasks.filter(t => t.status === 'open').map(t => ({ id: t.id, name: t.title }));
    const r = find('note', sub(m, 1), false, open);
    if (r === 'no' || !('hit' in r)) return r;
    const old = ctx.tasks.find(t => t.id === r.hit)?.note ?? '', line = upper(last(m, 2));
    return { kind: 'changes', cs: csOf([{ op: 'task.update' as const, id: r.hit, set: { note: old ? old + '\n' + line : line } }]), intent: 'note', title: name(r.hit) };
  }

  // "done X", "X done", "X is done", and a day it was done on: "yesterday" or "hier" at the end.
  const y = /\s+(?:yesterday|hier)$/u.exec(f);
  const g = y ? f.slice(0, y.index) : f;
  const day = y ? addDays(ctx.today, -1) : undefined;
  const done = (id: string) => ({ op: 'task.done' as const, id, ...(day ? { day } : {}) });
  if ((m = DONE_PRE.exec(g)) || (m = DONE_SUF.exec(g))) {
    const q = sub(m, 1);
    const one = aim('done', q, done);
    // "done the report and the rent": each name its own card, or the line is not that.
    if (one !== 'no' && one.kind === 'unknown') {
      const names = q.split(/\s*,\s*(?:and\s+|et\s+)?|\s+(?:and|et|&)\s+/u).map(x => x.trim()).filter(Boolean);
      const each = names.length > 1 ? names.map(n => find('done', n)) : [];
      if (each.length && each.every((r): r is { hit: string } => r !== 'no' && 'hit' in r)) return { kind: 'changes', cs: csOf(each.map(r => done(r.hit))), intent: 'several', title: '' };
    }
    return one;
  }
  for (const re of DID) if ((m = re.exec(g))) { const r = aim('done', sub(m, 1), done, true); if (r !== 'no') return r; }

  if ((m = DROP.exec(f))) return aim('drop', sub(m, 1), id => ({ op: 'task.drop' as const, id }));
  if ((m = DROP_SOFT.exec(f))) { const r = aim('drop', sub(m, 1), id => ({ op: 'task.drop' as const, id }), true); if (r !== 'no') return r; }

  // The timer: start a card that exists ("start the report"; with no such card the line is a thing to do), or time spent on one.
  if ((m = START.exec(f))) {
    const r = find('start', sub(m, 1), true);
    if (r !== 'no') return 'hit' in r ? { kind: 'act', act: 'start', id: r.hit, title: name(r.hit) } : r;
  }
  const spent = (q: string, len: string): HomeParse | 'no' => {
    const min = lengthOnly(len);
    if (!min) return 'no';
    const r = find('spent', q, true);
    return r === 'no' ? 'no' : 'hit' in r ? { kind: 'act', act: 'spent', id: r.hit, min, title: name(r.hit) } : r;
  };
  if ((m = TOOK.exec(f))) { const r = spent(sub(m, 1), last(m, 2)); if (r !== 'no') return r; }
  if ((m = SPENT.exec(f))) { const r = spent(last(m, 2), sub(m, 1)); if (r !== 'no') return r; }
  if ((m = LENGTH_ON.exec(f)) && lengthOnly(sub(m, 1))) { const r = spent(last(m, 2), sub(m, 1)); if (r !== 'no') return r; }

  // Move: "move X to <day>", "reporter X à <jour>", "X → <day>". The day is whatever parses as one, from the right. It changes the day the card
  // has: its date, else its slot's, else the hand it is in. `by`: said as a deadline ("X is for monday").
  const moveTo = (q: string, to: string, soft = false, by = false): HomeParse | 'no' => {
    const when = whenOnly(to, ctx);
    return when ? aim('move', q, id => {
      const tk = ctx.tasks.find(x => x.id === id);
      if (!by && tk?.slot && !tk.due && !tk.at) return { op: 'task.update' as const, id, set: { slot: { ...tk.slot, day: when.due, ...(when.at ? { at: when.at } : {}) } } };
      if (!by && !when.at && !tk?.due && !tk?.at) return inHand(when.due, id);
      return { op: 'task.update' as const, id, set: { due: when.due, ...(when.at ? { at: when.at } : {}) } };
    }, soft) : 'no';
  };
  if ((m = MOVE.exec(f))) {
    const x = sub(m, 1), fx = fold(x);
    for (const c of [...fx.matchAll(MOVE_TO)].reverse()) {
      const to = x.slice(c.index + c[0].length);
      if (x.slice(0, c.index).trim() && whenOnly(to, ctx)) return moveTo(x.slice(0, c.index).trim(), to);
    }
  } else if ((m = ARROW.exec(f)) && whenOnly(sub(m, 2), ctx)) return moveTo(sub(m, 1), sub(m, 2));
  // Said as a fact, and only about a card that exists.
  if ((m = MOVE_FOR.exec(f))) { const r = moveTo(sub(m, 1), last(m, 2), true, true); if (r !== 'no') return r; }
  if ((m = MOVED.exec(f)) || (m = MOVE_RATHER.exec(f))) { const r = moveTo(sub(m, 1), last(m, 2), true); if (r !== 'no') return r; }
  if ((m = MOVE_INSTEAD.exec(f))) {
    // "report tomorrow instead": the day is the longest end of the rest that reads as one.
    const ws = sub(m, 1).split(/\s+/);
    for (let k = Math.min(4, ws.length - 1); k >= 1; k--) {
      const r = moveTo(ws.slice(0, -k).join(' '), ws.slice(-k).join(' '), true);
      if (r !== 'no') return r;
    }
  }
  return 'no';
}

// ---------- a new card ----------
/** "urgent: …", "…, important", "… (urgent)", "… asap", "… !!": the ticks, and the line without them. An adjective inside the sentence stays in the title. */
function takeFlags(text: string): { text: string; urgent: boolean; important: boolean } {
  let s = text, urgent = false, important = false;
  const mark = (w: string | undefined) => { if (w?.startsWith('urgent')) urgent = true; else if (w?.startsWith('important')) important = true; };
  for (;;) {
    const f = fold(s);
    let m: RegExpExecArray | null;
    if ((m = /^(urgente?|importante?)(?:\s+(?:and|et|&)\s+(urgente?|importante?))?\s*[:\-–—]\s*(?=\S)/u.exec(f))) { mark(m[1]); mark(m[2]); s = s.slice(m[0].length); continue; }
    if ((m = /(?:,\s*|\s*\(\s*|\s+[-–—]\s+)(urgente?|importante?)(?:\s+(?:and|et|&)\s+(urgente?|importante?))?\s*\)?\s*$/u.exec(f)) && m.index > 0) { mark(m[1]); mark(m[2]); s = s.slice(0, m.index); continue; }
    if ((m = /(?:\s+(?:asap|urgently|en urgence|d'urgence|de toute urgence)|\s*!!+)\s*$/u.exec(f)) && m.index > 0) { urgent = true; s = s.slice(0, m.index); continue; }
    return { text: s.trim(), urgent, important };
  }
}

// Something waited for, not a thing to do: "waiting for the bank to call back", "en attente de la réponse", "j'attends le devis".
const WAITING = /^(?:waiting\s+(?:for|on)(?!\s+you(?!\s+to)(?!\p{L}))|wait\s+for|en\s+attente\s+(?:de\s+|d'|du\s+|des\s+)|j'attends|attendre)\s*(?=\S)/u;

/** A title longer than this many words is not a card at all (a pasted paragraph): it opens the sheet, as it is. */
const MAX_WORDS = 30;

/** One thing: a command, or a new card (`ref` names it in the change-set, for the hand it goes in). */
function parseOne(input: string, ctx: ParseContext, ref = 'c1'): HomeParse {
  const text = stripLead(input.normalize('NFC')).replace(/(\d)\.$/u, '$1');
  const f = fold(text);
  const unknown = (reason: Unknown, prefill: Partial<Task> = draft(text)): HomeParse => ({ kind: 'unknown', reason, prefill });
  if (!/[\p{L}\p{N}]/u.test(text)) return unknown('empty', {});
  const noted = /^comment\s+(?:on|for|about|sur|pour)\s.+:/u.test(f); // "comment on the photos: …" is a note, not the French for "how"
  if (text.endsWith('?') || (QUESTION.test(f) && !noted && !saysWhen(text, f))) return unknown('question');
  const cmd = command(text, f, ctx);
  if (cmd !== 'no') return cmd;
  const names = (ctx.notes ?? []).map(norm).filter(n => n.length > 1);
  const n = norm(text);
  // English imperatives with an article ("Write a letter") resemble a French name followed by "a".
  const article = /^\w+ a /u.test(f) && (opensWithVerb(f) || WORK.test(f));
  const verb = (article ? null : STATEMENT.exec(text)?.[1]) ?? names.map(x => (n.startsWith(x + ' ') ? NOTED.exec(n.slice(x.length + 1))?.[1] : null)).find(Boolean);
  if (verb && !happens(text, verb, ctx)) return unknown('memory');

  // Something waited for: its name, and the day to be asked about it if the line gives one.
  const wait = WAITING.exec(f);
  if (wait) {
    const w = new Work(text.slice(wait[0].length));
    const nudge = takeDate(w, ctx.today);
    const title = upper(tidy(w, false).replace(/[,;]?\s*(?:check|recheck|ask again|v[ée]rifier|relancer)$/iu, '').trim());
    if (title) return { kind: 'changes', cs: csOf([create({ title, kind: 'event', ...(nudge ? { nudge } : {}) })]), intent: 'add', title };
  }

  // A project the line names, and the ticks it says.
  const pj = ctx.projects?.length ? findProject(text, ctx.projects) : null;
  const flags = takeFlags(pj ? pj.text : text);
  const p = extract(flags.text, ctx);
  const prefill: Partial<Task> = { title: p.title };
  if (p.conflict) return { kind: 'sheet', prefill: draft(text) };
  if (p.slot) prefill.slot = p.slot;
  if (p.due) prefill.due = p.due;
  if (p.dueAt) { prefill.dueAt = p.dueAt; if (!p.due) prefill.due = dayOfTime(p.dueAt, ctx); } // a deadline's time: due that day, never an `at`
  if (p.at) { prefill.at = p.at; if (!p.due && !p.recur) prefill.due = dayOfTime(p.at, ctx); }
  if (p.dur) prefill.dur = p.dur;
  if (p.est) { prefill.est = p.est; prefill.estBy = 'me'; }
  if (p.where) prefill.where = p.where;
  if (flags.urgent) prefill.urgent = true;
  if (flags.important) prefill.important = true;
  const hand = p.hand ? { hand: p.hand } : {};
  if (!p.title) return { kind: 'sheet', prefill, ...hand };
  /** The suit and the project the words point to (src/domain/guess.ts). */
  const sorted = (set: Record<string, unknown>) => {
    if (pj) { set.project = pj.project.id; set.suit = pj.project.suit; } else { const s = guessSuit(p.title, ctx.suits, ctx.history); if (s) set.suit = s; }
    return set;
  };

  if (p.recur) {
    const r = p.recur;
    // Every week (on named days) or every day, at a time, with no other date: a standing obligation.
    const days = r.unit === 'day' && r.every === 1 ? [1, 2, 3, 4, 5, 6, 7] : r.unit === 'week' && r.every === 1 ? r.weekdays : [];
    if (p.at && days.length && !p.due && words(p.title) <= PLAIN_WORDS) {
      const set: Record<string, unknown> = { title: p.title, template: true, weekdays: days, at: p.at };
      if (p.dur) set.dur = p.dur;
      if (p.where) set.where = p.where;
      if (p.until) set.until = p.until;
      return { kind: 'changes', cs: csOf([create(sorted(set))]), intent: 'standing', title: p.title };
    }
    // A repeat with no time: the sheet's Repeats field holds it (a change-set has no way to say it).
    const rep: Repeat = { every: r.every, unit: r.unit, from: 'due' };
    if (r.unit === 'week' && r.weekdays.length) rep.weekdays = r.weekdays;
    if (p.until) rep.until = p.until;
    const sheet = { ...prefill, repeat: rep };
    sheet.due = p.due ?? (r.weekdays.length ? nextWeekday(ctx.today, r.weekdays.find(d => d > isoDow(ctx.today)) ?? r.weekdays[0]!) : ctx.today);
    return { kind: 'sheet', prefill: sheet };
  }

  // A sentence, not a plain line: the words of a polite opening count ("I should probably … before the weekend" is one, as it always was).
  const long = words(p.title) + p.said + words(stripPrefix(input.normalize('NFC'))) - words(text) > PLAIN_WORDS;
  if (words(p.title) > MAX_WORDS) return { ...unknown('long', prefill), ...hand };
  const set: Record<string, unknown> = { title: p.title };
  for (const k of ['due', 'dueAt', 'at', 'dur', 'slot', 'est', 'where', 'urgent', 'important'] as const) if (prefill[k] != null) set[k] = prefill[k];
  const starter = ctx.firstMove?.(p.title);
  if (starter) set.starter = starter;
  const card = create(sorted(set));
  return { kind: 'changes', cs: csOf(p.hand ? [{ ...card, ref }, inHand(p.hand, ref)] : [card]), intent: 'add', title: p.title, ...(long ? { long: true as const } : {}), ...(p.clarify ? { clarify: [0] } : {}) };
}

// ---------- several things in one line ----------
const HARD = /\s*[;\n\r]+\s*|\s+(?:and then|et puis|et ensuite|then|puis|ensuite)\s+/gu;
const SOFT = /\s*,\s*(?:(?:and|et)\s+)?|\s+(?:and|et|&)\s+/gu;
const COMMAND_START = /^(?:done|finished|fait|fini|finie|termine|terminee|drop|abandon|move|push|postpone|reporter|deplacer|decaler|supprimer|abandonner)\s/u;
// "Open Mail and reply to the agency" is one card, written the way the method asks; so is a second half that leans on the first ("… and send it").
const ONE_ACTION = /^(?:open|ouvrir|ouvre|go to|aller sur|log in|sign in|se connecter)\s/u;
/** "Her" leans when it is someone ("send her the photos"), not when it is whose a thing is ("her garden"). */
const HER = 'her(?=\\s*(?:$|[,;.])|\\s+(?:the|an?|that|some|my|our|about|to|for|if|whether|when|what|on|at|in|by|with|from|and|back|again|before|after|today|tonight|tomorrow|' + WD + ')(?!\\p{L}))';
const LEANS = new RegExp('(?<![\\p{L}\\p{N}])(?:it|them|him|' + HER + ')(?![\\p{L}\\p{N}])|-(?:le|la|les|lui|leur)(?![\\p{L}\\p{N}])', 'u');
/** A call or a visit, and what is asked there: one thing, though both halves are verbs. */
const CONTACT = /^(?:call|phone|ring|contact|email|text|message|visit|go|stop by|drop by|appeler|rappeler|telephoner|contacter|joindre|visiter|aller|passer)\s/u;
const ASK = /^(?:ask|check|find out|see (?:if|whether)|demander|verifier|savoir|se renseigner)\s/u;
/** "The weight and make of the bike": a word before "of" is a thing, not something to do. */
const NAMED_OF = /^\p{L}+\s+of\s/u;
const AND_OPENS = /\s*,?\s+(?:and|et)\s+(?:(?:that|que)\s+|qu')?/gu;
/** A full stop between two sentences, never one after an initial or a title ("J. Petit", "Dr. Petit"). */
const STOP = /(?<!(?<![\p{L}\p{N}])(?:\p{L}|dr|pr|mr|mrs|ms|mme|mlle|st|prof|vs|no|tel|apt|app|av|bd|rd|ave))\.\s+(?=\p{L})/gu;
/** A sentence that opens with one of these is about the one before it. */
const ABOUT_LAST = /^(?:they|it|he|she|this|these|those|ils?|elles?|c'est|ca|ce sont)(?![\p{L}\p{N}])/u;
/** "New tasks: …", "add these cards: …": every sentence after it is a card. */
const LISTED = /(?:cards|tasks|steps|to-?dos|reminders|cartes|taches|etapes|rappels)(?!\p{L})[^:;]*[:;]\s*$/u;

/** The sentences that follow a thing to do and are about it ("They close at 5"), and where they start. */
function aboutLast(text: string): { at: number; text: string } | null {
  const f = fold(text);
  if (!opensWithVerb(f)) return null;
  for (const m of f.matchAll(STOP)) {
    const from = m.index + m[0].length;
    if (ABOUT_LAST.test(f.slice(from)) && !opensAnew(text.slice(from))) return { at: m.index, text: text.slice(from).replace(/[\s.]+$/u, '') };
  }
  return null;
}

/** Cut `s` where `re` matches its folded form and `ok` agrees (it reads what stands between the last cut and this one, and the start of what follows); the pieces as written, without the empty ones. */
function cut(s: string, re: RegExp, ok: (before: string, after: string, mark: string) => boolean = () => true): string[] {
  const f = fold(s), out: string[] = [];
  let at = 0;
  for (const m of f.matchAll(re)) {
    const end = m.index + m[0].length;
    if (!ok(s.slice(at, m.index), s.slice(end, end + 200), m[0])) continue;
    out.push(s.slice(at, m.index)); at = end;
  }
  out.push(s.slice(at));
  return out.map(x => x.trim()).filter(x => /[\p{L}\p{N}]/u.test(x));
}

/** What a piece of a line is, past its opening, its day and its time: how it begins, whether it had a day or a time, and whether it ended with one. */
function gist(text: string, today: DayKey): { f: string; when: boolean; last: boolean } {
  const w = new Work(stripLead(text)), time = takeTime(w), day = takeDate(w, today);
  return { f: fold(stripLead(tidy(w, false))), when: !!(time || day), last: new RegExp(HOLE + '\\s*$', 'u').test(w.s) };
}
/**
 * "Add milk to my list for tomorrow", "mets du pain sur ma liste": the list named after the thing is not about it, and only the thing and its
 * day are left. What follows the name must be a day, a time or another thing: "put Tom on the list of guests" is another list.
 */
function offTheList(line: string, today: DayKey): string {
  const f = fold(line), at = PUT.exec(f)?.[0].length ?? 0;
  if (!at || LISTED.test(f.slice(0, toListLength(line, true)))) return line; // "add these two cards to my list; …" announces what follows
  for (const m of f.matchAll(ON_LIST)) {
    if (m.index < at) continue;
    const thing = 'add ' + line.slice(at, m.index), rest = line.slice(m.index + m[0].length); // read on as "add milk", "add a card to call Anna"
    if (!gist(rest, today).f) return thing + rest.replace(/^\s+(?:for|pour)(?=\s)/iu, ''); // "for tomorrow" is the card's day, not a deadline
    const next = /^[^\S\n]*(?:[,;:.!\n]\s*(?:(?:and|et|then|puis)\s+)?|(?:and|et|then|puis)\s+)/u.exec(fold(rest));
    if (next) return thing + '; ' + rest.slice(next[0].length);
  }
  return line;
}
/** Something to do, or an appointment. */
const isThing = (f: string): boolean => !/^note(?!\p{L})/u.test(f) && (APPOINTMENT.test(f) || WORK.test(f) || SLOT_LEAD.test(f) || opensWithVerb(f));

/**
 * The things a line holds. A semicolon, a new line, "then" and "puis" always part two things. So do full stops, when each sentence is a
 * thing to do or has a day or a time of its own; and "and I need to…". A comma or an "and" parts them only when every piece is a thing
 * to do of its own (it opens with a verb and has an object): "call the bank and book the dentist" is two cards, "buy milk and eggs",
 * "call Anna and Tom" and "call the garage and ask for the price" are one.
 */
function pieces(text: string, today: DayKey): string[] {
  const line = text.replace(BULLET, '').trim(), listed = LISTED.test(fold(line.slice(0, toListLength(line, true))));
  // "And then I need to…" opens the line: its "then" parts nothing. Nor does the semicolon of "add these cards; …".
  return cut(stripLead(text), HARD).flatMap(part => {
    // "From 2 till 6 pm at Gino" says when and where the thing before it is.
    const about = (after: string) => ABOUT_LAST.test(fold(after)) || /^(?:$|(?:at|in|a|au|chez)\s)/u.test(gist(cut(after, STOP)[0] ?? '', today).f);
    const sentences = cut(part, STOP, (_, after) => listed || opensAnew(after) || !about(after));
    return sentences.length > 1 && (listed || sentences.every(x => { const g = gist(x, today); return isThing(g.f) || (g.when && !/^note(?!\p{L})/u.test(g.f)); })) ? sentences : [part];
  }).flatMap(part => cut(part, AND_OPENS, (before, after) => {
    // "Anna and I need to paint the fence" is one: what stands before must be a thing to do, or end with its day or its time.
    if (!opensAnew(after) || LEANS.test(fold(cut(after, AND_OPENS)[0] ?? ''))) return false;
    const g = gist(before, today);
    return isThing(g.f) || g.last;
  })).flatMap(part => {
    const soft = cut(part, SOFT, (before, after, mark) => mark.includes(',') || !CONTACT.test(fold(stripLead(before))) || !ASK.test(fold(stripLead(after))));
    if (soft.length < 2) return [part];
    const fs = soft.map(x => fold(stripLead(x)));
    if (ONE_ACTION.test(fs[0]!) || fs.slice(1).some(x => LEANS.test(x) || NAMED_OF.test(x))) return [part];
    return fs.every(x => opensWithVerb(x) || COMMAND_START.test(x)) ? soft : [part];
  });
}

/**
 * Read a line typed or dictated on Home. `changes` is one change-set the planner accepts (new cards, with the hand of the day they are
 * for, or a standing obligation; done; move to a day; drop; a line for a card's note); `act` is the timer. A line that holds several things is read one thing
 * at a time, and is one change-set if every one of them was read.
 */
export function parseHome(line: string, ctx: ParseContext): HomeParse {
  const input = offTheList(oneSpace(line), ctx.today);
  const ps = pieces(input, ctx.today);
  if (ps.length < 2) return parseOne(input.replace(/^[\s;]+|[\s;]+$/gu, ''), ctx);
  const each = ps.map((x, i) => parseOne(x, ctx, 'c' + (i + 1)));
  // The cards in the order they were said, then each day's hand once: a second write of the same day would replace the first.
  const changes: ChangeSet['changes'] = [], hands = new Map<DayKey, string[]>(), clarify: number[] = [];
  for (const r of each) {
    if (r.kind !== 'changes') continue;
    for (const i of r.clarify ?? []) clarify.push(changes.length + i);
    for (const ch of r.cs.changes) if (ch.op === 'day.update') hands.set(ch.date, [...(hands.get(ch.date) ?? []), ...(ch.add ?? [])]); else changes.push(ch);
  }
  if (each.every(r => r.kind === 'changes')) {
    for (const [date, add] of hands) changes.push({ op: 'day.update', date, add });
    return { kind: 'changes', cs: csOf(changes), intent: 'several', title: '', ...(clarify.length ? { clarify } : {}) };
  }
  return { kind: 'unknown', reason: 'several', prefill: draft(stripLead(input)) };
}
