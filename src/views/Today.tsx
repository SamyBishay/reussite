// Today: the "Start here" card, the day's cards (its list and its fixed-time items, the same steps the Calendar shows) and the day navigator,
// which edits any day's plan and first step (brief §5, Days).
import { signal } from '@preact/signals';
import { today, settings, currentStay, places, hereZone, clockNow } from '../app/store';
import { T, dayCards, dayDoc, whereOf, candidates, carriedOn, cardsOn, minutesOn, isOpen, appointmentsToAsk, decisionsToCheck, personal, planEst, isWaiting, dayOrderOf, hasLogged, nudges, type T as Tk } from '../app/model';
import { startTask, addToday, setPlanOrder, reopen, removeToday, movePlan, setFirst, makeStartHere, notNow } from '../app/actions';
import { openTask, openDone, pauseTimer, openPick, openMove, openNote, flows, DropButton } from '../app/sheets';
import { Title, Meta, GoLink, timerLabel, openSheet, closeSheet } from '../app/ui';
import { ChainFold } from '../app/ChainFold';
import { DoneFold } from '../app/DoneFold';
import { Clock } from '../app/Clock';
import { MissedNow, openCarried } from '../app/CarryUi';
import { NudgeRow } from '../app/EventUi';
import { Rings, TimerRings } from '../app/Rings';
import { openPlanDay } from '../flows/morning';
import { openClose } from '../flows/close';
import { PeriodNav } from '../app/PeriodNav';
import { DeckFold } from './Matrix';
import { tabOn } from '../app/simpleStart';
import { ReviewBanner, reviewDue } from '../app/ReviewBanner';
import { openDecisionPage } from '../flows/decision';
import { t, fmtMin, fmtDate } from '../i18n';
import { groupPlan, inArea, type PlanGroup } from '../domain/areas';
import { splitDone } from '../domain/lists';
import { withTime } from '../domain/calendar';
import { wallOf } from '../domain/zone';
import { areaFilter, areaOfStep } from '../app/areas';
import { areaName } from '../app/sheets';
import { addDays, daysBetween } from '../domain/dates';
import { useSortable, GRIP } from '../app/sortable';
import { CommandBox } from '../ai/ui';
import { SyncCards } from '../app/SyncSettings';
import { HomeCardNow } from '../app/HomeCards';

export { openClose };

/** The day being looked at; null is today. Device-local. */
export const dayView = signal<string | null>(null);
/** A day's cards as shown: its list and its fixed-time items; a step that waits for another is inside its head's card, not a row of its own. */
const shownPlan = (k: string) => dayCards(k).filter(id => !isWaiting(id));
/** When each floating step is projected to start today (HH:MM by id), from the day's order. */
type Projected = ReadonlyMap<string, string>;
/** A day's list under headings: a half spent in an area reads "Afternoon · Heliopolis", other areas by name; the steps with no area need none (unless they come after one). */
function PlanLists({ ids, k, optional, from, testid, proj, seq }: { ids: string[]; k: string; optional: Set<string>; from: number; testid?: string; proj?: Projected; seq?: string[] }) {
  const groups = groupPlan(ids, id => areaOfStep(T(id)!), dayDoc(k)?.areas);
  let n = from;
  return <>{groups.map((g, i) => {
    const start = n;
    n += g.ids.filter(id => T(id)!.status === 'open').length;
    return <PlanGroupList key={g.area ?? ''} g={g} k={k} optional={optional} from={start} first={i === 0} many={groups.length > 1} testid={testid} proj={proj} shown={seq ?? ids} />;
  })}</>;
}
function PlanGroupList({ g, k, optional, from, first, many, testid, proj, shown }: { g: PlanGroup; k: string; optional: Set<string>; from: number; first: boolean; many: boolean; testid?: string; proj?: Projected; shown: string[] }) {
  const listRef = useSortable<HTMLOListElement>(ids => void setPlanOrder(ids, k));
  let n = from;
  // An area's heading shows when there are several groups, or when a half of the day is spent in it (the heading names the half).
  const head = g.area ? (many || g.half ? (g.half ? t('halfIn', { half: t(g.half === 'am' ? 'halfAm' : 'halfPm'), area: areaName(g.area) }) : areaName(g.area)) : null) : !many || first ? null : t('areaOther');
  return (
    <>
      {head && <h3 class="areahead" data-testid="area-head">{head}</h3>}
      <ol class="tableau" ref={listRef} {...(testid ? { 'data-testid': testid } : {})}>{g.ids.map(id => { const tk = T(id)!; if (tk.status === 'open') n++; return <Row key={id} tk={tk} n={n} k={k} optional={optional.has(id)} at={proj?.get(id)} shown={shown} />; })}</ol>
    </>
  );
}

/** The arrow to the top: "Start here" on a row. */
const TO_TOP = <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5h14M12 20V9M7 13l5-5 5 5" /></svg>;
/** Passes the card for today: the next one in the hand takes its place, with nothing asked. `others`: how many could. */
const NotNow = ({ id, others }: { id: string; others: number }) =>
  <button class="btn small ghost" type="button" data-testid="not-now" onClick={() => void notNow(id, others)}>{t('notNow')}</button>;
/** The appointment it is time to leave for while Start here is a card, which stays. */
type Leave = { time: string; title: string };

function CardMore({ tk, first = false }: { tk: Tk; first?: boolean }) {
  const show = () => openSheet(
    <div data-testid="first-options">
      <h3><Title s={tk.title} /></h3>
      <button class="btn" type="button" onClick={() => openTask(tk.id, 'matrix', first)}>{t('details')}</button>
      <DropButton tk={tk} question onDrop={closeSheet} />
    </div>
  );
  return <button type="button" class="btn small ghost" data-testid="first-more" aria-label={t('moreLabel')} aria-haspopup="dialog" onClick={show}>⋯</button>;
}

/**
 * Start here (15 Nov: fewer buttons on the face). One main row: Start (Continue once time is logged; Pause while it runs) and Played; one quiet row:
 * Note, Move, Not now, More, and I'm stuck only for a card that was paused or carried over. A tap on the card opens its sheet, which holds the rest
 * (Swap, I started earlier, I'm stuck, the whole form). `tests/e2e/taps.spec.ts` keeps every quick change within the taps it took before.
 */
function FirstCard({ tk, others, leave }: { tk: Tk; others: number; leave?: Leave }) {
  const run = !!tk.started;
  const hasGo = !!tk.link || !!tk.prompt || !!tk.app;
  const stuckOnFace = !run && (hasLogged(tk.id) || !!tk.resume || (tk.carried || 0) > 0);
  return (
    <section class={'first tap' + (run ? ' running' : ' focus')} data-testid="first" data-task={tk.id} onClick={openFromBody(tk.id, true)} tabIndex={0} onKeyDown={openOnKey(tk.id, true)}>
      <div class="top">
        <p class="eyebrow">{run ? t('running') : t('startHere')}</p>
      </div>
      <p class="t"><Title s={tk.title} /></p>
      {tk.starter && !run && <p class="starter">{t('starterIs', { s: tk.starter })}</p>}
      <p class="meta"><Meta tk={tk} /></p>
      {leave && <p class="leave" data-testid="first-leave">{t('leaveFor', { t: leave.time, title: leave.title })}</p>}
      <ChainFold tk={tk} />
      {tk.resume && <p class="resume">{t('resume', { text: tk.resume })}</p>}
      <div class="go">
        {run ? (
          <>
            <span class="timerbox"><TimerRings tk={tk} /><Clock tk={tk} big /></span>
            <button class="btn" type="button" data-testid="pause-timer" onClick={() => pauseTimer(tk.id)}>{t('pause')}</button>
            <button class="btn primary" type="button" data-testid="start-played" onClick={() => openDone(tk.id)}>{t('done')}</button>
            <GoLink tk={tk} variant="small" />
          </>
        ) : (
          <>
            {hasGo && <GoLink tk={tk} variant="big" />}
            <button class={'btn' + (hasGo ? '' : ' primary')} type="button" data-testid="go-timer" onClick={() => startTask(tk.id)}>{timerLabel(tk, hasGo ? 'justStart' : 'start')}</button>
            <button class="btn" type="button" data-testid="start-played" onClick={() => openDone(tk.id)}>{t('done')}</button>
          </>
        )}
      </div>
      <div class="go quiet">
        <button class="btn small ghost" type="button" data-testid="first-note" onClick={() => openNote(tk.id)}>{t('note')}</button>
        {!run && <button class="btn small ghost" type="button" data-testid="first-move" onClick={() => openMove(tk.id)}>{t('moveShort')}</button>}
        <NotNow id={tk.id} others={others} />
        {!run && <CardMore tk={tk} first />}
        {stuckOnFace && <button class="btn small ghost" type="button" onClick={() => flows.stuck(tk.id)} data-testid="stuck">{t('imStuck')}</button>}
      </div>
      {!run && hasGo && <p class="hint">{t('openingStartsTimer')}</p>}
    </section>
  );
}

/** Start here when a fixed-time item has taken over (src/domain/dayOrder.ts): its time, when to leave, and what can be done with it. A standing item not yet placed on the day has a card to edit only. */
function FixedFirst({ tk, time, leave, others }: { tk: Tk; time: string; leave: string; others: number }) {
  return (
    <section class="first focus tap" data-testid="first" data-task={tk.id} data-fixed="1" onClick={openFromBody(tk.id)} tabIndex={0} onKeyDown={openOnKey(tk.id)}>
      <div class="top">
        <p class="eyebrow">{t('startHere')}</p>
        {tk.template && <div class="edits"><button class="btn" type="button" onClick={() => openTask(tk.id)}>{t('edit')}</button></div>}
      </div>
      <p class="t" data-testid="first-fixed-line"><Title s={withTime(tk.title, time)} /> · {t('leaveAtLine', { t: leave })}</p>
      <p class="meta"><Meta tk={tk} /></p>
      {!tk.template && (
        <div class="go">
          <button class="btn primary" type="button" onClick={() => startTask(tk.id)} data-testid="go-timer">{timerLabel(tk)}</button>
          <button class="btn" type="button" data-testid="start-played" onClick={() => openDone(tk.id)}>{t('done')}</button>
        </div>
      )}
      <div class="go quiet"><NotNow id={tk.id} others={others} /></div>
    </section>
  );
}

/** Start here when nothing on the list is open: the step the list would pick next, one tap from started. */
function SuggestCard({ tk, played, others }: { tk: Tk; played: boolean; others: number }) {
  const start = async () => { await addToday(tk.id, true); await startTask(tk.id); };
  return (
    <section class="first focus" data-testid="first" data-task={tk.id}>
      {played && <Rings />}
      <div class="top"><p class="eyebrow">{t('startHere')}</p></div>
      {played && <p class="hint" style="margin:0"><b>{t('listPlayed')}</b> {t('allDone')}</p>}
      <p class="t"><Title s={tk.title} /></p>
      {tk.starter && <p class="starter">{t('starterIs', { s: tk.starter })}</p>}
      <p class="meta"><Meta tk={tk} /></p>
      <div class="go">
        <button class="btn primary" type="button" onClick={() => void start()} data-testid="suggest-start">{timerLabel(tk)}</button>
        <button class="btn" type="button" onClick={() => addToday(tk.id)}>{t('putFirst')}</button>
        <button class="btn" type="button" onClick={() => openPick('list')}>{t('chooseFromList')}</button>
      </div>
      <div class="go quiet">
        {!played && <button class="btn small ghost" type="button" onClick={openPlanDay} data-testid="checkin">{t('planTheDay')}</button>}
        <NotNow id={tk.id} others={others} />
        <CardMore tk={tk} />
      </div>
    </section>
  );
}

/** A tap on the body of Start here (running or not) or of a running row opens its sheet; a timer keeps running. Buttons, links and fields inside it keep their own meaning. */
const openFromBody = (id: string, first = false) => (e: MouseEvent) => {
  if ((e.target as Element).closest('button, a, input, select, textarea, summary, label, .grip')) return;
  openTask(id, 'matrix', first);
};
/** The same from the keyboard: Enter or Space on the card itself (it takes the focus, as its Edit button did). */
const openOnKey = (id: string, first = false) => (e: KeyboardEvent) => {
  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  openTask(id, 'matrix', first);
};

function Row({ tk, n, k, optional, at, shown }: { tk: Tk; n: number; k: string; optional?: boolean; at?: string; shown?: readonly string[] }) {
  const done = tk.status === 'done', run = !!tk.started;
  const isToday = k === today.value;
  return (
    <li {...(done ? {} : { 'data-sort': '' })} class={'row' + (done ? ' done' : '') + (run ? ' running' : '') + (optional ? ' optional' : '')} data-row={tk.id} data-task={tk.id} onClick={run ? openFromBody(tk.id) : undefined}>
      <span class={'num' + (done ? ' suit-' + tk.suit : '')} aria-hidden="true">{done ? settings.value.suits[tk.suit]?.glyph : n}</span>
      <div class="body">
        <p class="t"><Title s={tk.title} />{optional && <> <span class="tag">{t('ifRoom')}</span></>}</p>
        <p class="meta"><Meta tk={tk} />{run && <><span aria-hidden="true">·</span><Clock tk={tk} /></>}{at && !run && !done && !tk.at && <><span aria-hidden="true">·</span><span class="proj-at" data-testid="proj-at" title={t('projectedAt', { t: at })}>{t('projectedAt', { t: at })}</span></>}{!done && (tk.link || tk.prompt || tk.app) && <><span aria-hidden="true">·</span><GoLink tk={tk} variant="inline" /></>}</p>
        {!done && <ChainFold tk={tk} />}
        {tk.resume && !done && <p class="resume">{t('resume', { text: tk.resume })}</p>}
      </div>
      <div class="ctrls">
        {!done && <>
          <span class="grip" aria-hidden="true" data-testid="grip">{GRIP}</span>
          <button class="icon-btn kbd-only" type="button" onClick={() => movePlan(tk.id, -1, k, shown)} aria-label={t('earlier')}>↑</button>
          <button class="icon-btn kbd-only" type="button" onClick={() => movePlan(tk.id, 1, k, shown)} aria-label={t('later')}>↓</button>
        </>}
        {done ? <button class="icon-btn" type="button" onClick={() => reopen(tk.id)} aria-label={t('reopen')}>↺</button>
          : !isToday ? <>
            <button class="icon-btn" type="button" onClick={() => removeToday(tk.id, k)} aria-label={t('takeOff')}>×</button>
          </>
          : run ? <><button class="icon-btn" type="button" onClick={() => pauseTimer(tk.id)} aria-label={t('pause')}>❚❚</button><button class="icon-btn ok" type="button" onClick={() => openDone(tk.id)} aria-label={t('done')}>✓</button></>
            : <><button class="icon-btn" type="button" onClick={() => void makeStartHere(tk.id)} aria-label={t('startHere')} title={t('startHere')} data-testid="row-first">{TO_TOP}</button><button class="icon-btn" type="button" onClick={() => startTask(tk.id)} aria-label={timerLabel(tk)} data-testid="row-start">▶</button><button class="icon-btn ok" type="button" onClick={() => openDone(tk.id)} aria-label={t('done')} data-testid="row-done">✓</button></>}
        <button class="icon-btn" type="button" onClick={() => openTask(tk.id)} aria-label={t('details')} data-testid="details">⋯</button>
      </div>
    </li>
  );
}

function Navigator({ k }: { k: string }) {
  const td = today.value;
  const go = (d: string | null) => { dayView.value = d === td ? null : d; };
  const n = daysBetween(td, k);
  const label = n === 0 ? t('pickToday') : n === -1 ? t('pickYesterday') : n === 1 ? t('pickTomorrow') : fmtDate(k, { weekday: 'short', day: 'numeric', month: 'short' });
  return (
    <PeriodNav class="daynav" name={t('dayNav')} label={label} away={n !== 0} onToday={() => go(null)}
      onPrev={() => go(addDays(k, -1))} onNext={() => go(addDays(k, 1))} prevLabel={t('prevDay')} nextLabel={t('nextDay')}
      pick={{ value: k, label: t('pickADay'), onPick: go }} testids={{ prev: 'prev-day', next: 'next-day', label: 'day-label' }} />
  );
}

function StayNotice() {
  const s = currentStay.value;
  if (!s || s.from !== today.value) return null;
  let seen = false;
  try { seen = localStorage.getItem('reussite.stay.' + s.id) === '1'; } catch { /* fine */ }
  if (seen) return null;
  return (
    <div class="banner" role="status" data-testid="stay-notice">
      <p>{t('stayStarts', { place: places.value.get(s.placeId)?.name ?? s.placeId, date: fmtDate(s.to) })}</p>
      <button class="btn small ghost" type="button" onClick={e => { try { localStorage.setItem('reussite.stay.' + s.id, '1'); } catch { /* fine */ } (e.currentTarget as HTMLElement).parentElement!.remove(); }}>{t('ok')}</button>
    </div>
  );
}

/** Another day's plan: its list and first step, editable. Past days show their cards. */
function OtherDay({ k }: { k: string }) {
  const past = k < today.value;
  const plan = shownPlan(k);
  const d = dayDoc(k);
  const cards = cardsOn(k);
  const open = plan.filter(id => isOpen(T(id)));
  const sd = splitDone(plan, id => T(id)!.status === 'done');
  const optional = new Set(d?.optional ?? []);
  return (
    <div data-testid="other-day">
      {past && (
        <section class="first">
          <p class="eyebrow">{t('cardsThatDay')}</p>
          <p class="t">{t('cardsPlayed2', { n: cards.length })} · {fmtMin(minutesOn(k))}</p>
          {cards.length > 0 && <p class="meta">{cards.map(c => <span class={'suit-' + c.suit}>{settings.value.suits[c.suit]?.glyph}</span>)}</p>}
        </section>
      )}
      {!past && (
        <section class="first">
          <p class="eyebrow">{t('firstStepOf', { date: fmtDate(k, { weekday: 'long', day: 'numeric', month: 'long' }) })}</p>
          <label class="field" style="margin:0">
            <select value={d?.first?.id ?? ''} onChange={e => { const v = (e.target as HTMLSelectElement).value; if (v) void setFirst(v, k); }} aria-label={t('firstStep')}>
              <option value="">{t('chooseOne')}</option>
              {[...open.map(id => T(id)!), ...candidates(k).slice(0, 12)].map(x => <option value={x.id}>{x.title}</option>)}
            </select>
          </label>
        </section>
      )}
      <h2 class="sec">{t('dayList')}</h2>
      {plan.length ? <PlanLists ids={sd.open} k={k} optional={optional} from={0} /> : <p class="hint">{t('emptyDay')}</p>}
      <DoneFold n={sd.done.length}><ol class="tableau">{sd.done.map(id => <Row key={id} tk={T(id)!} n={0} k={k} />)}</ol></DoneFold>
    </div>
  );
}

export function Today() {
  const td = today.value;
  const k = dayView.value && dayView.value !== td ? dayView.value : td;
  if (k !== td) return <div><Navigator k={k} /><OtherDay k={k} /></div>;
  const d = dayDoc(k);
  const every = shownPlan(k);
  // Narrowed to an area (the place menu's View): that area's steps and Anywhere's.
  const af = areaFilter();
  const plan = af ? every.filter(id => inArea(whereOf(T(id)!), af)) : every;
  const open = plan.filter(id => isOpen(T(id)));
  // The day's one order (src/domain/dayOrder.ts): its first item is Start here (a fixed-time item once it takes over), the list follows it,
  // with the time each floating step is projected to start. Cards the order leaves out (a fixed item whose time has passed) come last.
  const day = dayOrderOf(k), dorder = day.order;
  const fo = dorder[0], fid = fo?.id;
  // A fixed-time item whose time has passed is not a card played, nor one still to play: a list of only those has nothing to say yet.
  const live = every.filter(id => !day.missed.includes(id));
  const sd = splitDone(plan, id => T(id)!.status === 'done');
  const inOrder = new Set(sd.open);
  const seq = [...dorder.map(x => x.id).filter(id => inOrder.has(id)), ...sd.open.filter(id => !dorder.some(x => x.id === id))];
  const yOpen = carriedOn(k);
  const rest = seq.filter(id => id !== fid);
  const zone = hereZone.value;
  const proj: Projected = new Map(dorder.filter(x => x.kind === 'step' && x.id !== fid).map(x => [x.id, wallOf(x.start, zone)]));
  const optional = new Set(d?.optional ?? []);
  const work = open.filter(id => !optional.has(id));
  const est = work.reduce((a, id) => a + (planEst(T(id)!) ?? 0), 0);
  const lo = work.reduce((a, id) => { const x = T(id)!; return a + (personal(x)?.lo ?? x.est ?? 0); }, 0);
  const hi = work.reduce((a, id) => { const x = T(id)!; return a + (personal(x)?.hi ?? x.est ?? 0); }, 0);
  const more = open.length - (fid && open.includes(fid) ? 1 : 0);
  // Who could take Start here from the card that has it: the other steps, and an appointment that is due.
  const others = dorder.filter(x => x.id !== fid && (x.kind === 'step' || x.start <= clockNow.value)).length;
  const leave = day.leave && T(day.leave.id) ? { time: wallOf(day.leave.start, zone), title: T(day.leave.id)!.title } : undefined;
  // Nothing open on the list: Start here still shows, with the step the list would pick next (those passed with "Not now" last).
  const pool = !fid && !(af && every.length && !plan.length) ? candidates() : [];
  const passed = d?.later ?? [];
  const s = pool.find(x => !passed.includes(x.id)) ?? passed.map(id => pool.find(x => x.id === id)).find(Boolean);
  const checks = decisionsToCheck(k);
  // Count prompts, never the number of unfinished cards. Appointments are asked one at a time.
  const prompts = checks.length + nudges.value.length + Number(reviewDue(k)) + Number(!!appointmentsToAsk().length) + Number(!!yOpen.length);
  return (
    <div class="todayview" data-testid="todayview">
      <Navigator k={k} />
      <StayNotice />
      <HomeCardNow />
      {fid && fo ? (fo.kind === 'fixed' && !T(fid)!.started ? <FixedFirst tk={T(fid)!} time={wallOf(fo.at!, zone)} leave={wallOf(fo.start, zone)} others={others} /> : <FirstCard tk={T(fid)!} others={others} leave={leave} />) : af && every.length && !plan.length ? (
        <section class="first" data-testid="area-nothing"><p class="t">{t('areaNothing', { area: areaName(af) })}</p></section>
      ) : s ? <SuggestCard tk={s} played={live.length > 0} others={pool.length - 1} /> : !live.length ? (
        <section class="first" data-testid="first">
          <Rings />
          <p class="eyebrow">{t('noListYet')}</p>
          <p class="t">{t('planTheDayQ')}</p>
          <div class="go"><button class="btn primary" type="button" onClick={openPlanDay} data-testid="checkin">{t('planTheDay')}</button></div>
        </section>
      ) : (
        <section class="first"><Rings /><p class="eyebrow">{t('listPlayed')}</p><p class="t">{t('allDone')}</p><p class="hint">{t('addOneOrClose')}</p></section>
      )}
      <SyncCards />
      <div class="after-first">
        {/* No row of adders (15 Nov): the round plus adds, and its sheet offers From your deck and Leisure & people. */}
        {rest.length > 0 && (
          <>
            <h2 class="sec">{fid ? t('then') : t('todaysList')} <span class="hint-inline">
              {more ? t('more', { n: more }) : t('allPlayed')}
              {est > 0 && ' · ' + (lo !== hi ? t('estimatedRange', { t: fmtMin(est), lo: fmtMin(lo), hi: fmtMin(hi) }) : t('estimatedToday', { t: fmtMin(est) }))}
            </span></h2>
            <PlanLists ids={rest} k={k} optional={optional} from={fid ? 1 : 0} testid="plan-list" proj={proj} seq={seq} />
          </>
        )}
        <DoneFold testid="attention" n={prompts} label={t('needsAttention', { n: prompts })}>
          {checks.map(dc => (
            <div key={dc.id} class="banner" data-testid="decision-check"><p>{t('checkDecision', { title: dc.title })}</p><button class="btn small" type="button" onClick={() => openDecisionPage(dc.id, true)}>{t('checkNow')}</button></div>
          ))}
          {nudges.value.map(tk => <NudgeRow key={tk.id} tk={tk} />)}
          <ReviewBanner compact day={k} />
          <MissedNow />
          {yOpen.length > 0 && (
            <div class="carry" data-testid="carry-card"><p>{t('carryText')}</p><button class="btn small" type="button" onClick={openCarried} data-testid="carry-open">{t('carryButton')}</button></div>
          )}
        </DoneFold>
        <DoneFold n={sd.done.length}><ol class="tableau" data-testid="done-list">{sd.done.map(id => <Row key={id} tk={T(id)!} n={0} k={k} />)}</ol></DoneFold>
        {/* A new install: until the Matrix tab arrives, the deck is here, under today's hand. */}
        {!tabOn('matrix') && <DeckFold />}
        <CommandBox scope={{ kind: 'today' }} />
        <button class="btn primary close-day" type="button" onClick={openClose}>{d?.closed ? t('closeAgain') : t('closeTheDay')}</button>
      </div>
    </div>
  );
}
