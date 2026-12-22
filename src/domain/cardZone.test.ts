import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import type { Place, Stay, Task } from '../data/schema';
import { agenda, occurrencesToPlace, type AgendaData, type AgendaSettings } from './agenda';
import { calViewEvents } from './calView';
import { cardZone, localCard, localCards, occurrenceOn, ownOf, ownPatch, toLocal, toOwn, withZone, zoneName, zonesFor, type Zones } from './cardZone';
import { addDays } from './dates';
import { newTaskFields } from './effects';
import { stepLine } from './lists';
import { copyId } from './standing';

const PARIS = 'Europe/Paris', CAIRO = 'Africa/Cairo';
type W<T> = T & { id: string };
const place = (id: string, name: string, timeZone: string, parentId?: string): W<Place> => ({ id, name, timeZone, order: 0, ...(parentId ? { parentId } : {}) });
const places = new Map([place('france', 'France', PARIS), place('cairo', 'Cairo', CAIRO), place('helio', 'Heliopolis', PARIS, 'cairo'), place('tokyo', 'Tokyo', 'Asia/Tokyo')].map(p => [p.id, p]));
const projects = new Map<string, { where: string; suit: 'S' }>([['thesis', { where: 'france', suit: 'S' }]]);
const card = (id: string, x: Partial<Task>): W<Task> => ({ ...newTaskFields(id, null, null, x, new Map(), '2026-12-01T08:00:00.000Z', 1), id });
const inPlace = (here: string, stays: W<Stay>[] = []): Zones => zonesFor(places, stays, here, '05:00', PARIS);
const local = (t: W<Task>, z: Zones) => localCard(t, places, projects, z);
const DAY = '2027-01-12';

describe('a card on the clock of its own zone', () => {
  it('an appointment at 10:00 in France is at 11:00 in Cairo, and at 10:00 in France', () => {
    const t = card('dentist', { where: 'france', due: DAY, at: '10:00', dur: 30 });
    expect(local(t, inPlace('cairo'))).toMatchObject({ due: DAY, at: '11:00', dur: 30 });
    expect(ownOf(local(t, inPlace('cairo')))).toEqual({ zone: PARIS, due: DAY, at: '10:00', dueAt: null });
    expect(local(t, inPlace('france'))).toBe(t);
  });

  it('the difference follows the clocks of both: none in the weeks when only France has changed', () => {
    const at = (due: string) => local(card('x', { where: 'france', due, at: '10:00' }), inPlace('cairo')).at;
    expect([at('2027-03-20'), at('2027-04-10'), at('2027-05-10'), at('2027-11-15')]).toEqual(['11:00', '10:00', '11:00', '11:00']);
  });

  it('a card set to Anywhere follows the person, unless it has a zone of its own, which wins over its place', () => {
    const z = inPlace('cairo');
    const any = card('pills', { due: DAY, at: '09:00' });
    expect(local(any, z)).toBe(any);
    expect(local(card('call', { due: DAY, at: '10:00', timeZone: PARIS }), z).at).toBe('11:00');
    expect(local(card('call', { due: DAY, at: '10:00', where: 'cairo', timeZone: PARIS }), z).at).toBe('11:00');
    expect(cardZone(card('a', { where: 'helio' }), places, projects)).toBe(CAIRO); // an area has its place's
    expect(cardZone({ where: '', project: 'thesis' }, places, projects)).toBe(PARIS); // no place of its own: its project's
    expect(cardZone(card('a', { where: 'france', timeZone: 'Not/AZone' }), places, projects)).toBe(PARIS);
  });

  it('a deadline with a time moves too; a day alone, a slot and something waited for do not', () => {
    const z = inPlace('cairo');
    expect(local(card('form', { where: 'france', due: DAY, dueAt: '18:00' }), z)).toMatchObject({ due: DAY, dueAt: '19:00' });
    for (const t of [card('a', { where: 'france', due: DAY }), card('b', { where: 'france', slot: { day: DAY, at: '10:00', dur: 30 } }), card('c', { where: 'france', kind: 'event', due: DAY, at: '10:00' })]) expect(local(t, z)).toBe(t);
  });

  it('the day moves with the hour: a morning in Tokyo is the day before in France, by the day-start rule', () => {
    const t = card('tokyo call', { where: 'tokyo', due: DAY, at: '09:00' }); // 01:00 in Paris, still the 11th's night
    expect(local(t, inPlace('france'))).toMatchObject({ due: '2027-01-11', at: '01:00' });
    // The appointment and the deadline share one day: the deadline stops at its edge.
    expect(local(card('x', { where: 'tokyo', due: DAY, at: '09:00', dueAt: '20:00' }), inPlace('france'))).toMatchObject({ due: '2027-01-11', at: '01:00', dueAt: '04:59' });
  });

  it('reads each day in the zone of its stay, and leaves the map alone when nothing changes', () => {
    const stay: W<Stay> = { id: 's', placeId: 'cairo', from: '2027-01-10', to: '2027-01-20', note: '' };
    const m = new Map([card('in', { where: 'france', due: DAY, at: '10:00' }), card('out', { where: 'france', due: '2027-01-25', at: '10:00' })].map(t => [t.id, t]));
    const l = localCards(m, places, projects, inPlace('france', [stay]));
    expect([l.get('in')!.at, l.get('out')!.at]).toEqual(['11:00', '10:00']);
    expect(localCards(m, places, projects, inPlace('france'))).toBe(m);
  });

  it('what a card says on its own clock is never stored: no field of the card carries it', () => {
    const l = local(card('dentist', { where: 'france', due: DAY, at: '10:00' }), inPlace('cairo'));
    expect(Object.keys(l).sort()).toEqual(Object.keys(card('dentist', { where: 'france', due: DAY, at: '10:00' })).sort());
    expect(ownOf({ ...l, title: 'x' })?.at).toBe('10:00');
  });

  it('an hour that belongs to no day (flying west) is shown at the start of the next, not a day away', () => {
    const stay: W<Stay> = { id: 's', placeId: 'tokyo', from: '2027-01-01', to: DAY, note: '' };
    expect(toLocal(DAY, '23:00', PARIS, inPlace('france', [stay]))).toEqual({ day: '2027-01-13', at: '05:00' });
  });
});

describe('against another implementation (Temporal)', () => {
  it('every conversion names the same instant, and comes back to the time it started from', () => {
    const all = [PARIS, CAIRO, 'America/New_York', 'Asia/Tokyo', 'Asia/Kolkata', 'Australia/Lord_Howe', 'America/St_Johns', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'];
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const clock = () => String(rnd(24)).padStart(2, '0') + ':' + String(rnd(60)).padStart(2, '0');
    // A time before the day starts is on the next calendar date.
    const instant = (day: string, at: string, zone: string) => Temporal.PlainDateTime.from(`${at < '05:00' ? addDays(day, 1) : day}T${at}`).toZonedDateTime(zone, { disambiguation: 'compatible' }).epochMilliseconds;
    for (let i = 0; i < 3000; i++) {
      const own = all[rnd(all.length)]!, theirs = all[rnd(all.length)]!, day = addDays('2026-01-01', rnd(900)), at = clock();
      const z: Zones = { dayStart: '05:00', zoneOfDay: () => theirs };
      const l = toLocal(day, at, own, z), when = instant(day, at, own);
      // A reading that the clocks going back show twice names two instants: skip those, as the reading alone cannot tell them apart.
      const p = Temporal.PlainDateTime.from(`${l.at < '05:00' ? addDays(l.day, 1) : l.day}T${l.at}`);
      const twice = p.toZonedDateTime(theirs, { disambiguation: 'earlier' }).epochMilliseconds !== p.toZonedDateTime(theirs, { disambiguation: 'later' }).epochMilliseconds;
      if (twice) continue;
      expect(instant(l.day, l.at, theirs), `${day} ${at} ${own} → ${theirs}`).toBe(when);
      const back = toOwn(l.day, l.at, own, z);
      expect(instant(back.day, back.at, own), `${day} ${at} ${own} ← ${theirs}`).toBe(when);
    }
  });
});

describe('writing', () => {
  const z = inPlace('cairo');
  it('a time picked on the person\'s clock is stored on the card\'s', () => {
    const t = local(card('dentist', { where: 'france', due: DAY, at: '10:00' }), z);
    expect(ownPatch(t, { due: '2027-01-14', at: '15:00' }, PARIS, z)).toEqual({ due: '2027-01-14', at: '14:00' });
    expect(ownPatch(t, { due: '2027-01-14' }, PARIS, z)).toEqual({ due: '2027-01-14', at: '10:00' }); // the hour seen, 11:00, is kept
    expect(ownPatch(t, { due: null }, PARIS, z)).toEqual({ due: null });
    expect(ownPatch(card('x', { due: DAY, at: '10:00' }), { at: '12:00' }, undefined, z)).toEqual({ at: '12:00' });
  });

  it('a one-off at Anywhere keeps the zone of the place it was given its time in, so it stays put when the person travels', () => {
    const w = (cur: W<Task> | undefined, p: Partial<Task>, zones = inPlace('france')) => withZone(cur, p, places, projects, zones);
    const made = w(undefined, card('call', { due: DAY, at: '10:00' })) as W<Task>;
    expect(made.timeZone).toBe(PARIS);
    expect(local(made, z).at).toBe('11:00');
    expect(w(undefined, card('a', { due: DAY, at: '10:00', timeZone: null })).timeZone).toBeNull(); // "wherever I am", said
    // Its place's clock is enough; a series, a copy of one, and a card with no time follow the person.
    for (const x of [{ where: 'france', at: '10:00', due: DAY }, { template: true, weekdays: [1], at: '09:00' }, { from: 's', at: '09:00', due: DAY }, { due: DAY }]) expect(w(undefined, card('a', x))).not.toHaveProperty('timeZone');
    // A card from before keeps following the person when edited; one given its first time does not.
    expect(w(card('old', { due: DAY, at: '10:00' }), { at: '11:00' })).toEqual({ at: '11:00' });
    expect(w(card('new', { due: DAY }), { at: '11:00' })).toEqual({ at: '11:00', timeZone: PARIS });
    // A new place brings its own clock; losing the time loses the zone.
    expect(w(made, { where: 'cairo' })).toEqual({ where: 'cairo', timeZone: null });
    expect(w(made, { at: null })).toEqual({ at: null, timeZone: null });
    expect(w(made, { title: 'Call' })).toEqual({ title: 'Call' });
    expect(w(undefined, card('a', { due: DAY, at: '10:00' }), { dayStart: '05:00', zoneOfDay: () => 'UTC' })).not.toHaveProperty('timeZone');
  });

  it('names a zone by the card\'s place, else a place in it, else its city', () => {
    expect([zoneName(PARIS, places, 'france'), zoneName(PARIS, places), zoneName('America/New_York', places)]).toEqual(['France', 'France', 'New York']);
  });
});

describe('the day\'s events', () => {
  const S: AgendaSettings = { dayStart: '05:00', here: 'cairo', morningAt: '', eveningAt: '', reviewDay: 7, reviewTime: '', notifyLead: 30 };
  const zones = inPlace('cairo');
  const data = (...ts: W<Task>[]): AgendaData => ({ tasks: localCards(new Map(ts.map(t => [t.id, t])), places, projects, zones), days: new Map(), decisions: new Map(), places, stays: new Map() });
  const utc = (iso: string) => Date.parse(iso);

  it('an appointment in France is notified, exported and drawn at its real moment', () => {
    const d = data(card('dentist', { where: 'france', due: DAY, at: '10:00', dur: 30 }));
    expect(agenda(d, S, DAY, DAY)).toMatchObject([{ id: 'fixed:dentist:' + DAY, day: DAY, time: '11:00', at: utc('2027-01-12T09:00:00Z') }]);
    const cal = calViewEvents({ tasks: d.tasks, days: new Map(), projects: new Map(), places, stays: new Map(), addresses: new Map() }, { dayStart: '05:00', zones }, DAY, DAY);
    expect(cal).toMatchObject([{ day: DAY, time: '11:00', endTime: '11:30', movable: true }]);
  });

  it('a weekly series keeps its place\'s clock through both changes of hour', () => {
    const choir = card('choir', { where: 'france', template: true, weekdays: [1], at: '19:00', dur: 60 });
    const evs = agenda(data(choir), S, '2027-03-22', '2027-04-28');
    // France changes on 28 March, Egypt on 30 April.
    expect(evs.map(e => [e.day, e.time])).toEqual([['2027-03-22', '20:00'], ['2027-03-29', '19:00'], ['2027-04-05', '19:00'], ['2027-04-12', '19:00'], ['2027-04-19', '19:00'], ['2027-04-26', '19:00']]);
    for (const e of evs) expect(new Date(e.at).toLocaleTimeString('en-GB', { timeZone: PARIS, hour: '2-digit', minute: '2-digit' })).toBe('19:00');
  });

  it('a series whose day shifts: Monday morning in Tokyo is Sunday night here, and its copy, or its day off, is found by its own Monday', () => {
    const z = inPlace('france'), s = { ...S, here: 'france' };
    const tpl = card('standup', { where: 'tokyo', template: true, weekdays: [1], at: '09:00', dur: 30 }); // Mon 09:00 Tokyo = Mon 01:00 Paris, Sunday's night
    const read = (...ts: W<Task>[]): AgendaData => ({ ...data(), tasks: localCards(new Map(ts.map(t => [t.id, t])), places, projects, z) });
    const sunday = '2027-01-10', monday = '2027-01-11';
    expect(agenda(read(tpl), s, sunday, sunday)).toMatchObject([{ id: 'fixed:standup:' + monday, day: sunday, source: monday, time: '01:00', at: utc('2027-01-11T00:00:00Z') }]);
    expect(agenda(read(tpl), s, monday, monday)).toEqual([]);
    expect(occurrencesToPlace(read(tpl), s, sunday, 0)).toMatchObject([{ tpl: { id: 'standup' }, day: monday }]);
    expect(occurrenceOn('09:00', 'Asia/Tokyo', sunday, z)).toEqual({ source: monday, at: '01:00' });
    const copy = (x: Partial<Task>, id = copyId('standup', monday)) => card(id, { where: 'tokyo', from: 'standup', due: monday, at: '09:00', ...x });
    const cal = (d: AgendaData) => calViewEvents({ tasks: d.tasks, days: new Map(), projects: new Map(), places, stays: new Map(), addresses: new Map() }, { dayStart: '05:00', zones: z }, sunday, monday);
    expect(cal(read(tpl))).toMatchObject([{ day: sunday, date: monday, time: '01:00', movable: false }]);
    for (const c of [copy({}), copy({}, 'other')]) {
      expect(agenda(read(tpl, c), s, sunday, monday).map(e => [e.taskId, e.day, e.id])).toEqual([[c.id, sunday, 'fixed:standup:' + monday]]);
      expect(cal(read(tpl, c)).map(e => e.taskId)).toEqual([c.id]);
    }
    expect(agenda(read(tpl, copy({ status: 'dropped' })), s, sunday, monday)).toEqual([]);
  });

  it('a card\'s line says what is stored beside what is seen', () => {
    const t = local(card('dentist', { where: 'france', due: DAY, at: '10:00' }), zones);
    expect(stepLine(t, { projects: new Map() })).toContain(`| ${DAY} (its own clock: ${DAY} at 10:00 Europe/Paris) |`);
  });
});
