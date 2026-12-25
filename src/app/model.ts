// Read-side helpers, ported from v1. They read the signals, so views that call them re-render.
import { computed } from '@preact/signals';
import { tasks, storedTasks, zones, sessions, projects, days, exchanges, settings, today, pagePlace, viewAll, here, hereZone, decisions, places, stays, clockNow, addresses, people, type WithId } from './store';
import type { Task, Day, Session, Address, Person, Slot } from '../data/schema';
import { dueState, slotState, slotsFor, eventMissed as eventMissedAt, deadlineGap, passedAppointments, type DueState, type SlotState, type Clock } from '../domain/slots';
import { fit, predict, type Point, type Prediction } from '../domain/estimates';
import type { Quadrant } from '../domain/tasks';
import * as L from '../domain/lists';
import * as C from '../domain/chains';
import { minutesByTask, ratio as ratioOf } from '../domain/ratio';
import { nudgesDue, waitingList } from '../domain/events';
import { addDays } from '../domain/dates';
import { fixedOnDay } from '../domain/agenda';
import { greeting, type LineInput } from '../domain/greeting';
import { fromTheBox } from '../domain/hands';
import { dayOrder, type DayOrder, type FixedItem } from '../domain/dayOrder';
import { proposeDay, loadOf, type Proposal, type PropStep } from '../domain/propose';
import { atOnDay, placeOfDay, wallOf } from '../domain/zone';
import { cardZone, localCard, occurrenceOn, ownOf, zoneName, type OwnTime } from '../domain/cardZone';
import { offerAddresses, offerPeople, lastVisit } from '../domain/offers';
import { onPage, zoneOfPlace } from '../domain/places';
import { showsInArea } from './areas';
import { en } from '../i18n/en';
import { t as tr, fmtDate, type Key } from '../i18n';
import { deviceZone } from '../domain/zones';
import { outcomeOf } from '../domain/goal';
import { factsOf, featureOn, reviewWaits } from '../domain/start';

export type T = WithId<Task>;

export const T = (id: string): T | undefined => tasks.value.get(id);
// The rules themselves live in src/domain/lists.ts (the connector uses them too); these read the signals.
export const whereOf = (t: T): string => L.whereOf(t, projects.value);
/** On the page being viewed (or `place`): its own steps plus everything marked Anywhere. With the view on Everywhere and no `place`, every step is. */
export const inPlace = (t: T, place?: string) => (place === undefined ? viewAll.value || L.inPlace(t, pagePlace.value, projects.value, places.value) : L.inPlace(t, place, projects.value, places.value));
/** An open work step: not a standing obligation, not a fixed commitment, not an event the person waits for. */
export const isOpen = (t: T | undefined): t is T => L.isOpen(t);
/** Something the person waits for (schema 6, src/domain/events.ts): dormant, and out of every list of work. */
export const isEvent = (t: Pick<T, 'kind'> | undefined): boolean => L.isEvent(t);
/** Obligations (standing, or a copy of one) never sit in the matrix or the planner's pool; their urgent and important flags are ignored. */
export const isObligation = (t: T): boolean => L.isObligation(t, tasks.value);
/** The chains of the open steps (src/domain/chains.ts), rebuilt once whenever the steps change. */
export const chains = computed(() => C.chainIndex(tasks.value));
/** A chain's head carries the earliest due date of its chain, so the chain is ordered by its nearest deadline (the quadrant is the ticks only). */
const withChainDue = (t: T): T => { const d = C.effectiveDue(chains.value, t.id, t.due); return d === (t.due ?? null) ? t : { ...t, due: d }; };
/** The box a step is in: its two ticks, nothing else. */
export const quad = (t: T): Quadrant => L.quadOf(t);
/** The chain a step heads (with "+n after"), if it has one. */
export const chainOfHead = (id: string) => chains.value.chains.get(id);
/** A step that waits for another in a chain: shown inside its head's card, not on its own. */
export const isWaiting = (id: string) => C.isWaiting(chains.value, id);

export const waitingOn = (t: T): T[] => L.waitingOn(t, tasks.value);
export const blocked = (t: T) => isWaiting(t.id);

export const dayDoc = (k: string): WithId<Day> | undefined => days.value.get(k);
export const rawPlan = (k: string): string[] => L.rawPlan(days.value, k);
/** A day's hand as cards: a chain is one card, its head in the place of the first of its steps on the list (src/domain/lists.ts). */
export const planOf = (k: string) => L.planOf({ days: days.value, tasks: tasks.value }, k, chains.value);
/** A day's cards: its list and its fixed-time items (src/domain/lists.ts). */
/** The day whose hand a card is in. */
export const handDay = (id: string) => L.ownerDay({ days: days.value, tasks: tasks.value }, id);
export const dayCards = (k: string) => L.dayCards({ days: days.value, tasks: tasks.value }, k, chains.value);

export const spent = computed(() => minutesByTask(sessions.value.values()));
export const spentOf = (id: string) => spent.value.get(id) ?? 0;

export function cardsOn(k: string): T[] {
  const out = [...tasks.value.values()].filter(t => t.status === 'done' && !t.template && !isEvent(t) && t.doneDay === k);
  return out.sort((a, b) => String(a.doneAt ?? '').localeCompare(String(b.doneAt ?? '')));
}
export function minutesOn(k: string): number {
  let m = 0;
  for (const s of sessions.value.values()) if (s.d === k) m += Number(s.m) || 0;
  return m;
}
export function minutesOnFor(k: string, taskId: string): number {
  let m = 0;
  for (const s of sessions.value.values()) if (s.d === k && s.taskId === taskId) m += Number(s.m) || 0;
  return m;
}
export const allCards = () => [...tasks.value.values()].filter(t => t.status === 'done' && !t.template && !isEvent(t)).length;
export const ratio = computed(() => ratioOf(tasks.value.values(), spent.value));
export const running = (): T | undefined => [...tasks.value.values()].find(t => t.started && t.status === 'open' && !isEvent(t));
export const elapsedSec = (t: T, now = Date.now()) => (t.started ? Math.max(0, (now - Date.parse(t.started)) / 1000) : 0);
/** The time already logged on a card, in seconds (every session of every run). */
export const loggedSec = (id: string): number => spentOf(id) * 60;
/** A card with logged time is continued, never started. */
export const hasLogged = (id: string): boolean => spentOf(id) > 0;
/** What a running timer shows: the card's logged total plus this run. Each run is still saved as its own session. */
export const shownSec = (t: T, now = Date.now()): number => loggedSec(t.id) + elapsedSec(t, now);
/** `started` moved back by the logged total, for the day's order: the time left in the estimate counts what is already done. */
const startedWithLogged = (t: T): string => (t.started && hasLogged(t.id) ? new Date(Date.parse(t.started) - loggedSec(t.id) * 1000).toISOString() : t.started!);

const byOrder = L.byOrder;
export { byOrder };
/** A project's open steps that can move its goal, in the project's own order: not a standing step, not something the person waits for (the Sunday review's "Moves the goal?"). */
export const goalSteps = (projectId: string): T[] => [...tasks.value.values()].filter(x => x.project === projectId && x.status === 'open' && !x.template && !L.isEvent(x)).sort(byOrder);
export const byPriority = (a: T, b: T): number => L.byPriority(withChainDue(a), withChainDue(b), { projects: projects.value });

export function candidates(k = today.value, place?: string): T[] {
  const plan = new Set(rawPlan(k));
  return [...tasks.value.values()].filter(t => isOpen(t) && !isObligation(t) && inPlace(t, place) && !blocked(t) && !plan.has(t.id)).sort(byPriority);
}
/** Events to ask about today (their nudge day has come), and every open event with what it holds back (src/domain/events.ts). */
export const nudges = computed(() => nudgesDue(tasks.value.values(), today.value));
export const waiting = computed(() => waitingList(tasks.value.values(), today.value));
export const sessionsOf = (id: string): WithId<Session>[] =>
  [...sessions.value.values()].filter(s => s.taskId === id).sort((a, b) => String(a.d + a.at).localeCompare(String(b.d + b.at)));

// ---------- personal estimates (brief §5) ----------
/** Data points: done steps with a frozen estimate and recorded time. "Didn't time it" has no sessions, so it's left out. */
export const estPoints = computed((): (Point & { id: string; title: string })[] => L.estPointsOf(tasks.value.values(), sessions.value.values()));
export const estModel = computed(() => fit(estPoints.value, today.value));
export const personal = (t: Pick<T, 'est' | 'app' | 'project' | 'suit' | 'estBy'>): Prediction | null =>
  predict(estModel.value, { est: t.est, app: t.app, project: t.project, suit: t.suit, estBy: t.estBy });
/** The estimate the planner uses: personal when there is one, else the person's own. */
export const planEst = (t: T) => personal(t)?.value ?? t.est ?? null;

/** The day a standing obligation was last played (its copies carry `from`). */
export function lastDoneOf(templateId: string): string | null {
  let last: string | null = null;
  for (const t of tasks.value.values()) if (t.from === templateId && t.status === 'done' && t.doneDay && (!last || t.doneDay > last)) last = t.doneDay;
  return last;
}
/** Decisions whose check date has come. */
export const decisionsToCheck = (k = today.value) => L.decisionsToCheck(decisions.value.values(), k);

export const yesterdayOpen = (k = today.value) => L.yesterdayOpen({ days: days.value, tasks: tasks.value }, k, addDays(k, -1));

/** What Home's box put in today's hand and in those of the two weeks before (the time a passed appointment is asked about too). */
const typed = computed(() => fromTheBox(exchanges.value.values(), addDays(today.value, -14), today.value, T));
/** The cards typed on Home for a day before yesterday and never answered (`typedOpen`, src/domain/lists.ts). */
export const skippedOpen = (k = today.value): string[] => L.typedOpen({ days: days.value, tasks: tasks.value }, k, typed.value).map(x => x.id).filter(id => !T(id)?.at);

/**
 * The open steps to decide one at a time (Today / Another day / Drop it / Make it a decision): yesterday's, still open and on no
 * later list, after those typed on Home for a day that was skipped. Never an appointment (`at`: a passed one is asked on its own day, Happened / Missed, `appointmentsToAsk`). A card whose
 * slot passed is carried like any other (DECISIONS 2026-12-14).
 */
export const carriedOn = (k = today.value): string[] =>
  [...skippedOpen(k), ...yesterdayOpen(k).filter(id => { const x = T(id); return isOpen(x) && !x.at; })];

/** The clock the three rules read (src/domain/slots.ts): today, the reading where the person is, the day-start rule. */
export const clockNow3 = (): Clock => ({ today: today.value, now: clockHHMM(), dayStart: settings.value.dayStart });
/** Rule 1: does this card need a slot before its deadline (`none`), or is its slot after it (`late`)? Not for a card that waits in a chain. */
export const deadlineGapOf = (tk: T): 'none' | 'late' | null => (blocked(tk) || isWaiting(tk.id) ? null : deadlineGap(tk, clockNow3(), settings.value.urgencyDays));
/**
 * Rule 2: the passed appointments still to answer (Happened / Missed), oldest first, each with its own day (its due date, else its
 * list's): today's and the last fourteen days'. They are never carried; until answered they stay on their day.
 */
export const appointmentsToAsk = (): { id: string; day: string }[] =>
  passedAppointments(tasks.value.values(), x => x.due ?? handDay(x.id), clockNow3());

/**
 * The one order of a day (src/domain/dayOrder.ts), for Home's Start here, Today's card and list and the next-step bar: the day's open
 * cards, without the steps that wait for another, within Today's area filter, with its fixed-time items (standing ones not yet placed
 * too) laid out against the clock. Follows the clock for today; another day is laid out from its start. Its first item is Start here.
 */
export function dayOrderOf(k: string = today.value, day = dayDoc(k)): DayOrder {
  const s = settings.value;
  const zone = dayZone(k);
  const byDay = days.value;
  const data = { tasks: tasks.value, days: day && day !== byDay.get(k) ? new Map(byDay).set(k, day) : byDay, decisions: decisions.value, places: places.value, stays: stays.value };
  const events = fixedOnDay(data, s, k).filter(e => e.taskId && T(e.taskId));
  const timed = new Set(events.map(e => e.taskId!));
  const cur = running(), pick = k === today.value ? day?.pick ?? null : null;
  const fixed: FixedItem[] = events.filter(e => e.taskId === cur?.id || showsInArea('today', T(e.taskId!)!))
    .map(e => ({ id: e.taskId!, at: e.at, dur: e.dur, lead: e.lead, standing: !!e.template }));
  // The card being done is the day's whatever its area or the hand say. A slot that has passed takes no card out of the day.
  const cards = L.dayCards(data, k, chains.value).filter(id => !timed.has(id) && !isWaiting(id) && isOpen(T(id))
    && (id === cur?.id || showsInArea('today', T(id)!)));
  if (k === today.value && cur && !timed.has(cur.id) && !cards.includes(cur.id)) cards.push(cur.id);
  const rid = [...fixed.map(f => f.id), ...cards].find(id => T(id)?.started);
  // The morning's shape: nothing is placed before the start it chose, and the day ends when it said (else at the setting's `dayEnd`).
  const shape = day?.shape, floor = atOnDay(k, s.dayStart, s.dayStart, zone);
  const start = shape?.start ? Math.max(floor, atOnDay(k, shape.start, s.dayStart, zone)) : floor;
  return dayOrder({
    now: k === today.value ? Math.max(clockNow.value, floor) : floor, floor: start, end: atOnDay(k, shape?.end || s.dayEnd, s.dayStart, zone),
    cards, est: id => planEst(T(id)!), fixed, running: rid ? { id: rid, started: startedWithLogged(T(rid)!) } : null, optional: new Set(day?.optional ?? []),
    pick, later: k === today.value ? day?.later ?? [] : [],
  });
}

/**
 * Plan my day's slots for a day: one per open planned step, at the start and for the length the day's one order gives it (`slotsFor`,
 * src/domain/slots.ts). Fixed-time items are not slots, and a step the day has no room left for gets none.
 */
export function slotsOfDay(k: string = today.value, day = dayDoc(k)): Map<string, Slot> {
  const s = settings.value, zone = dayZone(k), shape = day?.shape;
  const slots = slotsFor(dayOrderOf(k, day), k, atOnDay(k, shape?.end || s.dayEnd, s.dayStart, zone), zone);
  const cur = running();
  if (cur && !rawPlan(k).includes(cur.id)) slots.delete(cur.id); // timed from outside the hand: no slot for it
  return slots;
}

/**
 * The morning's proposal for a day (src/domain/propose.ts) from the list as it stands, and the suit and project of every step it names
 * (what the AI's reply is read against). The day is laid out from now (or its start) to the end of the day, around its fixed-time items.
 */
export function proposalFor(k: string = today.value): { proposal: Proposal; known: Map<string, { suit: Task['suit']; project: string }>; loadFor: (ids: string[], extra?: Record<string, number | null>) => Proposal['load'] } {
  const s = settings.value;
  const zone = dayZone(k), place = here.value;
  const data = { tasks: tasks.value, days: days.value, decisions: decisions.value, places: places.value, stays: stays.value };
  const events = fixedOnDay(data, s, k).filter(e => e.taskId && T(e.taskId)).sort((a, b) => a.at - b.at);
  const fixed: FixedItem[] = events.map(e => ({ id: e.taskId!, at: e.at, dur: e.dur, lead: e.lead, standing: !!e.template }));
  const timed = new Set(events.map(e => e.taskId!));
  const onList = new Set(rawPlan(k));
  const steps: PropStep[] = [...tasks.value.values()]
    // Not a standing item, a fixed-time one (those are the first section's) or a step the person put on a later day.
    .filter(x => isOpen(x) && !isObligation(x) && !x.at && !timed.has(x.id) && !((L.ownerDay(data, x.id) ?? k) > k))
    .map(x => ({
      id: x.id, suit: x.suit, project: x.project, quad: quad(x), due: x.due, blocked: blocked(x), order: x.order || 0, onList: onList.has(x.id),
      atPlace: inPlace(x, place), specific: whereOf(x) !== 'any' && inPlace(x, place),
    }));
  const floor = atOnDay(k, s.dayStart, s.dayStart, zone), shape = dayDoc(k)?.shape;
  const layout = {
    now: k === today.value ? Math.max(clockNow.value, floor) : floor, floor: shape?.start ? Math.max(floor, atOnDay(k, shape.start, s.dayStart, zone)) : floor,
    end: atOnDay(k, shape?.end || s.dayEnd, s.dayStart, zone), est: (id: string) => { const x = T(id); return x ? planEst(x) : null; }, fixed,
  };
  const checks = nudges.value.map(x => x.id);
  const carried = carriedOn(k);
  const proposal = proposeDay({
    today: k, steps, fixed: events.map(e => e.taskId!), checks, carried, layout,
    projects: [...projects.value.values()].map(p => ({ id: p.id, status: p.status, due: p.due, order: p.order || 0, hasGoal: !!outcomeOf(p) })),
  });
  const known = new Map<string, { suit: Task['suit']; project: string }>();
  for (const id of [...steps.map(x => x.id), ...timed, ...checks, ...carried]) { const x = T(id); if (x) known.set(id, { suit: x.suit, project: x.project }); }
  return { proposal, known, loadFor: (ids, extra = {}) => loadOf({ ...layout, est: id => (id in extra ? extra[id] : layout.est(id)) }, ids) };
}

/** The zone a day's clock is read in (its stay's place, else the one chosen by hand). */
export const dayZone = (k: string): string | undefined => placeOfDay(k, stays.value.values(), settings.value.here, id => zoneOfPlace(places.value, id)).timeZone;

// ---------- a card on another zone's clock (src/domain/cardZone.ts) ----------
/** A card as it is stored, on its own clock: what its sheet edits. `T` is the same card on the person's clock. */
export const stored = (id: string): T | undefined => storedTasks.value.get(id);
/** The zone a card's times are written in; undefined when they follow the person. */
export const zoneOfCard = (tk: Pick<Task, 'where' | 'project'> & Partial<Pick<Task, 'timeZone'>>): string | undefined => cardZone(tk, places.value, projects.value);
/** Times typed on a card's own clock, on the person's. */
export const localTimes = (tk: T): T => localCard(tk, places.value, projects.value, zones.value);
/** A standing card's time on the person's clock on day `k`. */
export const standingAt = (tk: T, k: string): string | null => (tk.at && ownOf(tk) ? occurrenceOn(tk.at, ownOf(tk)!.zone, k, zones.value).at : tk.at ?? null);
/** "10:00 in France": a card's time on its own clock, when that is not the person's (with its date when that differs too); null when there is nothing to add. */
export function ownText(tk: T, of: 'at' | 'dueAt' = 'at'): string | null {
  const own: OwnTime | undefined = ownOf(tk), time = own?.[of];
  if (!own || !time || (tk.template && own.zone === (hereZone.value ?? deviceZone()))) return null;
  return tr('ownTime', { time: (own.due && own.due !== tk.due ? fmtDate(own.due) + ' ' : '') + time, place: zoneName(own.zone, places.value, whereOf(tk)) });
}

/** The instant of a clock time (HH:MM) on a day, by the day-start rule and the day's zone. */
export const timeOnDay = (k: string, hhmm: string): number => atOnDay(k, hhmm, settings.value.dayStart, dayZone(k));

/** The card Home shows under its line now, or none (src/domain/greeting.ts): Plan the day, or Close the day. Start here is Today's alone. */
export const greetingNow = computed(() => {
  const k = today.value, o = dayOrderOf(k), first = o.order[0];
  // A fixed-time item whose time has passed is not a card played, nor one still to play: a day with only those has no list yet.
  const hand = dayCards(k).filter(id => !o.missed.includes(id) && !isWaiting(id) && showsInArea('today', T(id)!));
  const boxed = typed.value.get(k);
  return greeting({
    closed: !!dayDoc(k)?.closed, planned: hand.length, dealt: !!dayDoc(k)?.checkin || hand.some(id => !boxed?.has(id)), running: !!running(), hasFirst: !!first,
  });
});

/** The clock reading where the person is, HH:MM (the signal moves with the clock, so what reads it re-renders). */
export const clockHHMM = (): string => wallOf(clockNow.value, hereZone.value);
/** Where a deadline stands today (src/domain/slots.ts): ahead, today, passed (today, its time gone) or carried (an earlier day). */
export const dueStateOf = (due: string, dueAt?: string | null, k: string = today.value): DueState => dueState(due, dueAt, k, clockHHMM(), settings.value.dayStart);
/** Is this step an event whose time has passed and that is not done? (Its day is its due date, else the list it is on.) */
export const eventMissed = (tk: Task & { id: string }): boolean =>
  tk.status === 'open' && !!tk.at && eventMissedAt(tk.due ?? handDay(tk.id), tk.at, tk.dur, today.value, clockHHMM(), settings.value.dayStart);
/** Where a step's slot stands against the clock: ahead, now or passed. */
export const slotStateOf = (s: Slot, k: string = today.value): SlotState => slotState(s, k, clockHHMM(), settings.value.dayStart);

/** What the greeting's line needs (src/domain/greeting.ts): the hour where the person is, for the greetings that belong to it. */
export function lineInputNow(): LineInput {
  return { clock: wallOf(clockNow.value, hereZone.value), dayStart: settings.value.dayStart };
}

// ---------- addresses and people (phase 4) ----------
/**
 * The module is on (Settings → Addresses & People). Off hides the screens and the offers; what is stored stays. Off is a new install's start
 * (src/domain/start.ts): there, an address or a person that arrives (sync, an import, the connector) turns it on.
 */
export const addressesOn = () => featureOn(settings.value.addressesPeople, settings.value.simpleSince, addresses.value.size > 0 || people.value.size > 0);
/** Places and trips are on (Settings → Method → Places): the place pill and menu, the place field, stays and Plan this trip. Off on a new install until turned on or until a place or a stay exists. */
export const placesOn = () => featureOn(settings.value.placesTrips, settings.value.simpleSince, places.value.size > 0 || stays.value.size > 0);

// ---------- the simple start (src/domain/start.ts) ----------
/** The deck as the simple start's rules count it. */
export const deckFacts = computed(() => factsOf(tasks.value.values(), projects.value.values(), days.value.values()));
/** A new install's weekly review waits (no box, no nudge) until the deck is a week old and holds ten cards. Never on an install from before. */
export const reviewWaitsOn = (day: string): boolean => reviewWaits(settings.value.simpleSince, day, deckFacts.value);

/** A category's name: what the person typed, else the app's word for it in the current language, else its id. */
export function categoryName(id: string): string {
  const c = settings.value.addressCategories.find(x => x.id === id);
  if (c?.name.trim()) return c.name;
  const key = 'addressCat_' + id;
  return key in en ? tr(key as Key) : c?.id ?? id;
}
/** The categories in the person's order, with their names. A category an address still has but the list lost shows by its id. */
export const categories = (): { id: string; name: string }[] => settings.value.addressCategories.map(c => ({ id: c.id, name: categoryName(c.id) }));

export type A = WithId<Address>;
export type P = WithId<Person>;
export const addressById = (id: string | null | undefined): A | undefined => (id ? addresses.value.get(id) : undefined);
export const personById = (id: string | null | undefined): P | undefined => (id ? people.value.get(id) : undefined);
export const lastVisitOf = lastVisit;

/** Addresses on a place's page (its own plus Anywhere), by name; with the view on Everywhere and no `place`, all of them. */
export const addressesIn = (place?: string): A[] =>
  [...addresses.value.values()].filter(a => (place === undefined ? viewAll.value || onPage(places.value, a.placeId, pagePlace.value) : onPage(places.value, a.placeId, place))).sort((a, b) => a.name.localeCompare(b.name));
export const peopleIn = (place?: string): P[] =>
  [...people.value.values()].filter(p => (place === undefined ? viewAll.value || onPage(places.value, p.placeId, pagePlace.value) : onPage(places.value, p.placeId, place))).sort((a, b) => a.name.localeCompare(b.name));

/** What the planner offers for a leisure obligation: up to three addresses in the current place (`place`), `category` narrowing them. */
export const offerAddressesNow = (category: string | null = null, place = here.value): A[] => (addressesOn() ? offerAddresses(addresses.value.values(), { place, category, places: places.value }) : []);
/** What the planner offers for a people obligation: up to three people in the current place, seen least recently first. */
export const offerPeopleNow = (place = here.value): P[] => (addressesOn() ? offerPeople(people.value.values(), { place, places: places.value }) : []);
