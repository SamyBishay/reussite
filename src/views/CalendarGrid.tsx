// The Calendar tab's grid (brief §16), drawn by Schedule-X (MIT) and loaded on its own, so the library stays out of
// the main bundle. It only draws: what is on each day comes from src/domain/calView.ts, a tap opens the step's
// sheet, and a drag writes through the same actions as the Move menu. The library's own header is hidden; the tab
// has its own bar (Calendar.tsx) and drives this through the `mode` and `date` it is given.
import 'temporal-polyfill/global';
import { createCalendar, createViewDay, createViewList, createViewMonthGrid, createViewWeek, type CalendarEventExternal } from '@schedule-x/calendar';
import { createCalendarControlsPlugin } from '@schedule-x/calendar-controls';
import { createCurrentTimePlugin } from '@schedule-x/current-time';
import { createDragAndDropPlugin } from '@schedule-x/drag-and-drop';
import '@schedule-x/theme-default/dist/index.css';
import '../styles/calendar.css';
import { effect } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { addresses, clockNow, days, hereZone, places, projects, settings, stays, tasks, today } from '../app/store';
import { moveFixed, setSlot } from '../app/actions';
import { T, clockNow3, slotStateOf } from '../app/model';
import { readSlot } from '../domain/slots';
import { openTask } from '../app/sheets';
import { dayView } from './Today';
import { deviceZone } from '../domain/zones';
import { isPhone, PHONE_DAYS, type CalMode } from '../app/nav';
import { t, lang } from '../i18n';
import { addDays } from '../domain/dates';
import { appSlot, calViewEvents, type CalViewEvent } from '../domain/calView';
import { gridScrollTop } from '../domain/calScroll';
import { weekOf } from '../domain/calendar';
import { wallOf } from '../domain/zone';
import { isoDow } from '../domain/repeat';
import { areaFilter } from '../app/areas';

export type GridMode = Exclude<CalMode, 'log'>;

function openDay(k: string) {
  dayView.value = k === today.value ? null : k;
  location.hash = '#today';
}

/** The days the events are computed for: the month around the date, with a week either side. */
export function windowAround(date: string): [string, string] {
  const first = date.slice(0, 8) + '01';
  const last = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return [addDays(first, -8), addDays(last, 8)];
}

const plain = (k: string) => Temporal.PlainDate.from(k);

function labelOf(e: CalViewEvent): string {
  return e.kind === 'half' ? t('halfIn', { half: t(e.half === 'am' ? 'halfAm' : 'halfPm'), area: e.title }) : e.kind === 'slot' ? (e.slotState === 'passed' ? t('slotPassedWord') : e.slotState === 'late' ? t('slotLateWord') : t('slotWord')) + ' · ' + e.title : e.title;
}

/** A library event from ours. A fixed-time item is on the grid at its clock reading; a stay and a half day are all-day. */
function toLibrary(e: CalViewEvent, zone: string, phone: boolean): CalendarEventExternal {
  const base = {
    id: e.id, title: labelOf(e), ...(e.where ? { location: e.where } : {}),
    calendarId: e.kind === 'stay' ? 'stay' : e.suit && (e.kind === 'fixed' || e.kind === 'slot') ? e.suit : 'neutral',
    _options: { disableDND: phone || !e.movable, disableResize: true, additionalClasses: ['k-' + e.kind, ...(e.done ? ['is-done'] : []), ...(e.slotState ? ['is-' + e.slotState] : []), ...(e.running ? ['is-running'] : []), ...(e.time ? ['is-timed'] : [])] },
  };
  if (e.time && e.endTime) {
    const at = (time: string) => Temporal.PlainDateTime.from(`${e.date}T${time}:00`).toZonedDateTime(zone);
    return { ...base, start: at(e.time), end: at(e.endTime) };
  }
  return { ...base, start: plain(e.date), end: plain(e.endDate ?? e.date) };
}

export interface GridProps {
  mode: GridMode;
  /** The date shown (the Monday-first week or the month around it), YYYY-MM-DD. */
  date: string;
}

export function CalendarGrid({ mode, date }: GridProps) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ controls: ReturnType<typeof createCalendarControlsPlugin>; sync: () => void } | null>(null);
  const timed = useRef<{ date: string; time: string }[]>([]);
  /** The scrolling of the hour grid (see `place` below): `token` ends an earlier run, `moved` is set once the person scrolls or touches the grid. */
  const scroll = useRef({ token: 0, moved: false, height: 0 });
  const latest = useRef({ mode, date });
  latest.current = { mode, date };
  const zone = hereZone.value || deviceZone();
  const language = lang.value;
  const phone = isPhone();

  // The calendar itself: made once per language, zone and phone/tablet size; the date and the view are moved below.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const controls = createCalendarControlsPlugin();
    const byId = new Map<string, CalViewEvent>();
    const locale = language === 'fr' ? 'fr-FR' : 'en-GB';
    const text = {
      '+ {{n}} events': t('calMore', { n: '{{n}}' }), '+ 1 event': t('calMoreOne'), 'No events': t('calNoEvents'),
      'Full day- and multiple day events': t('calAllDay'), 'Link to {{n}} more events on {{date}}': t('calMoreLink', { n: '{{n}}', date: '{{date}}' }),
      'Link to 1 more event on {{date}}': t('calMoreLinkOne', { date: '{{date}}' }), Today: t('pickToday'), Day: t('calDay'), Week: t('calWeek'), Month: t('calMonth'), List: t('calAgenda'),
      to: t('calTo'),
    };
    const colors = (v: string) => ({ main: `var(--suit-${v})`, container: 'var(--card)', onContainer: 'var(--ink)' });
    const neutral = { main: 'var(--ink-3)', container: 'var(--card)', onContainer: 'var(--ink)' };
    const calendar = createCalendar({
      views: [createViewDay(), createViewWeek(), createViewMonthGrid(), createViewList()],
      defaultView: 'week',
      selectedDate: plain(latest.current.date),
      locale, firstDayOfWeek: 1, timezone: zone as never, isDark: false, isResponsive: false,
      // The library looks a language up by its locale without the hyphen (frFR, enGB); under 'fr-FR' none of these was ever found, and its English keys showed.
      translations: { [locale.replace('-', '')]: text },
      weekOptions: { gridHeight: 1152, nDays: 7, eventWidth: 96, gridStep: 60 },
      monthGridOptions: { nEventsPerDay: 4 },
      calendars: {
        S: { colorName: 'S', lightColors: colors('S'), darkColors: colors('S') }, D: { colorName: 'D', lightColors: colors('D'), darkColors: colors('D') },
        C: { colorName: 'C', lightColors: colors('C'), darkColors: colors('C') }, H: { colorName: 'H', lightColors: colors('H'), darkColors: colors('H') },
        neutral: { colorName: 'neutral', lightColors: neutral, darkColors: neutral },
        stay: { colorName: 'stay', lightColors: { main: 'var(--sea-deep)', container: 'var(--sea-soft)', onContainer: 'var(--sea-deep)' }, darkColors: { main: 'var(--sea-deep)', container: 'var(--sea-soft)', onContainer: 'var(--sea-deep)' } },
      },
      callbacks: {
        onEventClick: ev => {
          const e = byId.get(String(ev.id));
          if (e?.taskId) openTask(e.taskId, 'calendar');
        },
        onClickDate: d => openDay(d.toString()),
        onClickPlusEvents: d => openDay(d.toString()),
        onEventUpdate: ev => {
          const e = byId.get(String(ev.id));
          const start = ev.start;
          if ((e?.kind !== 'fixed' && e?.kind !== 'slot') || !e.taskId || !(start instanceof Temporal.ZonedDateTime)) { sync(); return; }
          const slot = appSlot(start.toPlainDate().toString(), start.toPlainTime().toString().slice(0, 5), settings.value.dayStart);
          if (slot.day === e.day && slot.at === e.time) { sync(); return; }
          // A slot moves as a slot (its length kept, the move logged); an event moves as an event.
          if (e.kind === 'slot') {
            const cur = readSlot(T(e.taskId)?.slot);
            void (cur ? setSlot(e.taskId, { day: slot.day, at: slot.at, dur: cur.dur }, slotStateOf(cur) === 'passed' ? 'reslotted' : 'moved') : Promise.resolve()).finally(sync);
          } else void moveFixed(e.taskId, slot.day, slot.at).finally(sync);
        },
      },
    }, [controls, createDragAndDropPlugin(15), createCurrentTimePlugin()]);

    // The events follow the data: any change to what a day is made of puts the library back in line.
    function sync() {
      const [from, to] = windowAround(latest.current.date);
      const evs = calViewEvents(
        { tasks: tasks.value, days: days.value, projects: projects.value, places: places.value, stays: stays.value, addresses: addresses.value },
        { dayStart: settings.value.dayStart, area: areaFilter(), clock: clockNow3() },
        from, to,
      );
      // Today's planned steps are not drawn here: projectedEvents (src/domain/calView.ts) is kept but shelved (DECISIONS.md, 2026-11-01).
      byId.clear();
      for (const e of evs) byId.set(e.id, e);
      timed.current = evs.filter(e => e.time).map(e => ({ date: e.date, time: e.time! }));
      calendar.events.set(evs.map(e => toLibrary(e, zone, phone)));
    }
    api.current = { controls, sync };
    const stopMoving = () => { scroll.current.moved = true; };
    for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) el.addEventListener(ev, stopMoving, { passive: true });
    calendar.render(el);
    const stop = effect(() => { void [clockNow.value, tasks.value, days.value, projects.value, places.value, stays.value, addresses.value, settings.value, lang.value]; sync(); });
    move(controls, latest.current.mode, latest.current.date, phone);
    settle();
    return () => { stop(); scroll.current.token++; for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) el.removeEventListener(ev, stopMoving); calendar.destroy(); api.current = null; };
  }, [language, zone, phone]);

  // A new view or date from the bar.
  useEffect(() => {
    const a = api.current;
    if (!a) return;
    move(a.controls, mode, date, phone);
    a.sync();
    settle();
  }, [mode, date]);

  // The grid fills the room the tab leaves it (a flexible height, src/styles/calendar.css) and scrolls inside; when that room changes (a rotation, the keyboard, a banner),
  // the hour grid is placed again, unless the person has scrolled it.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const h = el.clientHeight;
      if (h !== scroll.current.height) { scroll.current.height = h; if (!scroll.current.moved) settle(); }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /**
   * Scroll the hour grid (Day and 3-day views): the time now in the middle of the visible hours when today is shown, else the day's first event (src/domain/calScroll.ts).
   * Computed from the measured scroll viewport, so it is only right once the grid has its height (the observer above) and the library has drawn the view.
   */
  function place(): number | null {
    const el = host.current;
    const { mode: m, date: d } = latest.current;
    if (!el || (m !== 'day' && m !== 'week')) return null;
    const view = el.querySelector<HTMLElement>('.sx__view-container'), grid = el.querySelector<HTMLElement>('.sx__week-grid');
    if (!view || !grid || !view.clientHeight || !grid.offsetHeight) return null;
    const head = el.querySelector<HTMLElement>('.sx__week-header')?.offsetHeight ?? 0;
    const days = m === 'day' ? [d] : phone ? Array.from({ length: PHONE_DAYS }, (_, i) => addDays(d, i)) : weekOf(d);
    const nowMs = clockNow.value;
    const wall = Temporal.Instant.fromEpochMilliseconds(nowMs).toZonedDateTimeISO(zone).toPlainDate().toString();
    const shown = new Set<string>(days);
    view.scrollTop = gridScrollTop({
      pxPerMin: grid.offsetHeight / 1440, visible: view.clientHeight - head,
      now: shown.has(wall) ? wallOf(nowMs, zone) : null,
      times: timed.current.filter(x => shown.has(x.date)).map(x => x.time),
    });
    return view.scrollTop;
  }
  /** Place the grid now and again over the next frames (until it stops changing), while the library draws the view and the height settles; the person's own scrolling ends it. */
  function settle() {
    const s = scroll.current, mine = ++s.token;
    s.moved = false;
    let n = 0, last: number | null = null, same = 0;
    // Done once eight frames in a row put it in the same place (the view is drawn and the height has settled), or after 40 frames.
    const step = () => {
      if (mine !== s.token || s.moved) return;
      const at = place();
      same = at != null && at === last ? same + 1 : 0;
      last = at;
      if (same < 8 && ++n < 40) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  return <div ref={host} class="sxhost" data-testid="calendar-grid" data-mode={mode} />;
}

const VIEW: Record<GridMode, string> = { day: 'day', week: 'week', month: 'month-grid', agenda: 'list' };

/** Show `mode` on `date`. A phone's week is three days starting on the date, so the week starts on that weekday. */
function move(controls: ReturnType<typeof createCalendarControlsPlugin>, mode: GridMode, date: string, phone: boolean) {
  const threeDays = mode === 'week' && phone;
  controls.setFirstDayOfWeek((threeDays ? isoDow(date) : 1) as never);
  controls.setWeekOptions({ gridHeight: 1152, nDays: threeDays ? PHONE_DAYS : 7, eventWidth: 96, gridStep: 60, timeAxisFormatOptions: { hour: '2-digit', minute: '2-digit' }, eventOverlap: true });
  controls.setView(VIEW[mode]);
  controls.setDate(plain(date));
}
