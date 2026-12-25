// Carried, missed and re-slotted, one at a time (plan 2 Nov, S3; the three rules of 11 Dec 2026). A step left open yesterday is decided on its own card: Today / Another day (a day, or No date: shelved, still open) /
// Drop it / Make it a decision (and "Already done", for what was done and not ticked). A fixed-time item whose time has passed gets
// one small card: Happened / Missed (New time or Remove); a card whose slot passed, Re-slot. Nothing moves until the person answers; there is no bulk carry, no count, nothing red.
// The ritual (src/flows/checkin.tsx) and the stand-alone sheet ("Decide them one at a time", from Today and the bell) share these.
import { useEffect, useState } from 'preact/hooks';
import { today, clockNow, toast, settings } from './store';
import { T, isOpen, carriedOn, skippedOpen, handDay, appointmentsToAsk, clockNow3, dayZone, timeOnDay, type T as Tk } from './model';
import { carry, planOn, shelve, droppedLine, finishTask, missAppointment, setSlot, patchTask } from './actions';
import { deadlineWhen, openSlot, slotText } from './SlotUi';
import type { Slot } from '../data/schema';
import { openSheet, closeSheet } from './sheet';
import { Title, Meta } from './ui';
import { flows } from './sheets';
import { ConfirmButton, DropButton } from './ConfirmButton';
import { addDays } from '../domain/dates';
import { DayChips } from './due';
import { wallOf } from '../domain/zone';
import { t, fmtDate } from '../i18n';

/** The next days a step can be put on: tomorrow, then up to five more. */
const DAYS_AHEAD = 6;
const dayLabel = (k: string) => fmtDate(k, { weekday: 'short', day: 'numeric' });
const DONE_MINUTES = [5, 15, 30, 60];

/** What the screens that ask say: yesterday, or an earlier day when a card typed for a skipped one is among them. */
export const carryText = () => t(skippedOpen().length ? 'carryTextEarlier' : 'carryText');
export const carriedTitle = () => t(skippedOpen().length ? 'ciCarriedTitleEarlier' : 'ciCarriedTitle');

/** One open step from yesterday, or from the skipped day it was typed for, and what to do with it. `release` false keeps it on that day's list too (the check-in writes the day's list itself). */
export function CarriedCard({ tk, k, release, onNext }: { tk: Tk; k: string; release: boolean; onNext: () => void }) {
  const [mode, setMode] = useState<'ask' | 'day' | 'done'>('ask');
  const heavy = (tk.carried || 0) >= 2, y = addDays(k, -1);
  const [its] = useState(() => { const d = handDay(tk.id); return d && d < y ? d : y; });
  const answer = async (f: () => Promise<unknown> | void) => { await f(); onNext(); };
  return (
    <div class="carrycard" data-testid="carried-card">
      <p class="t"><Title s={tk.title} /></p>
      <p class="meta"><Meta tk={tk} /></p>
      {its < y && <p class="hint" data-testid="carried-from"><b>{t('hand')}</b> {deadlineWhen(its)}</p>}
      {heavy && <p class="hint" data-testid="carried-heavy">{t('ciHeavyHint')}</p>}
      {mode === 'ask' && (
        <>
          <div class="go">
            <button class="btn primary" type="button" data-testid="carried-today" onClick={() => void answer(() => carry([tk.id], k, release))}>{t('pickToday')}</button>
            <button class="btn" type="button" data-testid="carried-other" onClick={() => setMode('day')}>{t('carryAnotherDay')}</button>
            <button class="btn" type="button" data-testid="carried-decision" onClick={() => void (async () => { await planOn(tk.id, k); await patchTask(tk.id, { kind: 'decision' }); flows.decide(null, { taskId: tk.id }); })()}>{t('carryDecision')}</button>
          </div>
          <div class="go quiet">
            <DropButton tk={tk} testid="carried-drop" onDrop={onNext} />
            <button class="btn ghost small" type="button" data-testid="carried-done" onClick={() => setMode('done')}>{t('alreadyDone')}</button>
            {heavy && <button class="btn ghost small" type="button" onClick={() => flows.breakDown(tk.id)}>{t('shrinkIt')}</button>}
          </div>
        </>
      )}
      {mode === 'day' && (
        <>
          <p class="hint">{t('carryWhichDay')}</p>
          <DayChips from={k} testid="carried-days" onPick={d => void answer(async () => { await planOn(tk.id, d); toast(t('plannedOn', { date: fmtDate(d) })); })}>
            <button type="button" data-testid="carried-nodate" onClick={() => void answer(async () => { await shelve(tk.id, its); toast(t('carryShelved')); })}>{t('pickClear')}</button>
          </DayChips>
          <div class="go quiet"><button class="btn ghost small" type="button" onClick={() => setMode('ask')}>{t('cancel')}</button></div>
        </>
      )}
      {mode === 'done' && (
        <>
          <p class="hint">{t('carryDoneHint')}</p>
          <div class="chips-pick small">
            {DONE_MINUTES.map(m => <button type="button" onClick={() => void answer(() => finishTask(tk, m, its))}>{m === 60 ? '60+' : m}</button>)}
            <button type="button" onClick={() => void answer(() => finishTask(tk, null, its))}>{t('didntTimeShort')}</button>
          </div>
          <div class="go quiet"><button class="btn ghost small" type="button" onClick={() => setMode('ask')}>{t('cancel')}</button></div>
        </>
      )}
    </div>
  );
}

/** Steps decided one after the other; `onDone` when the last is answered (or none is left open). */
export function CarriedFlow({ ids, k, release, onDone }: { ids: string[]; k: string; release: boolean; onDone: () => void }) {
  const [i, setI] = useState(0);
  const left = ids.slice(i).map(id => T(id)).filter(isOpen);
  const tk = left[0];
  useEffect(() => { if (!tk) onDone(); }, [!tk]);
  if (!tk) return null;
  return <CarriedCard key={tk.id} tk={tk} k={k} release={release} onNext={() => setI(ids.indexOf(tk.id) + 1)} />;
}

/**
 * A passed appointment, asked once (DECISIONS 2026-12-11): **Happened** (played on its day) or **Missed**, then **New time** (a new
 * appointment; this one is kept as missed) or **Remove**. It stays on its own day until answered and is never carried.
 */
export function MissedCard({ id, onNext, on }: { id: string; onNext: () => void; on?: string }) {
  const tk = T(id);
  const [mode, setMode] = useState<'ask' | 'missed' | 'move'>('ask');
  const [day, setDay] = useState(today.value);
  const [at, setAt] = useState(tk?.at ?? '');
  if (!tk) return null;
  const its = on ?? tk.due ?? today.value;
  const later = (d: string, hhmm: string) => (d === today.value && timeOnDay(d, hhmm) <= clockNow.value ? nextQuarter() : hhmm);
  const nextQuarter = () => {
    const w = wallOf(clockNow.value, dayZone(today.value));
    const m = Math.ceil((Number(w.slice(0, 2)) * 60 + Number(w.slice(3, 5)) + 1) / 15) * 15;
    return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  };
  const pick = (d: string) => { setDay(d); setAt(later(d, tk.at ?? '')); };
  const remove = async () => { toast(droppedLine((await missAppointment(id)).freed)); onNext(); };
  return (
    <div class="banner missed" data-testid="missed-card">
      <p>{its === today.value ? t('missedLine', { title: tk.title, time: tk.at ?? '' }) : t('missedLineDay', { title: tk.title, time: tk.at ?? '', date: dayLabel(its) })}</p>
      {mode === 'ask' && (
        <div class="go">
          <button class="btn small primary" type="button" data-testid="missed-done" onClick={() => void finishTask(tk, null, its).then(onNext)}>{t('apptHappened')}</button>
          <button class="btn small" type="button" data-testid="missed-missed" onClick={() => setMode('missed')}>{t('apptMissed')}</button>
        </div>
      )}
      {mode === 'missed' && (
        <div class="go">
          <button class="btn small" type="button" data-testid="missed-move" onClick={() => { setMode('move'); pick(today.value); }}>{t('apptNewTime')}</button>
          <ConfirmButton cls="btn small" testid="missed-remove" label={t('missedRemove')} confirmLabel={t('dropAgain')} onConfirm={remove} />
          <button class="btn small ghost" type="button" onClick={() => setMode('ask')}>{t('cancel')}</button>
        </div>
      )}
      {mode === 'move' && (
        <div class="missed-move" data-testid="missed-move-form">
          <div class="chips-pick small">
            {Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(today.value, i)).map((d, i) => (
              <button type="button" aria-pressed={day === d} data-day={d} onClick={() => pick(d)}>{i === 0 ? t('pickToday') : i === 1 ? t('pickTomorrow') : dayLabel(d)}</button>
            ))}
          </div>
          <label class="field"><span>{t('atField')}</span><input type="time" value={at} data-testid="missed-at" onInput={e => setAt((e.target as HTMLInputElement).value)} /></label>
          <div class="go">
            <button class="btn small primary" type="button" disabled={!at} data-testid="missed-move-go" onClick={() => void missAppointment(id, { day, at }).then(() => { toast(t('apptNewMade', { date: dayLabel(day), time: at })); onNext(); })}>{t('apptNewTimeGo')}</button>
            <button class="btn small ghost" type="button" onClick={() => setMode('missed')}>{t('cancel')}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Appointments one after the other, each on its own day; `onDone` when the last is answered. */
export function MissedFlow({ items, onDone }: { items: { id: string; day: string }[]; onDone: () => void }) {
  const [i, setI] = useState(0);
  const left = items.slice(i).filter(x => T(x.id)?.status === 'open');
  const x = left[0];
  useEffect(() => { if (!x) onDone(); }, [!x]);
  if (!x) return null;
  return <MissedCard key={x.id} id={x.id} on={x.day} onNext={() => setI(items.indexOf(x) + 1)} />;
}

/** The first passed appointment still to answer, today's or an earlier day's, as one small card on Today and the bell. */
export function MissedNow() {
  const x = appointmentsToAsk()[0];
  return x ? <MissedCard key={x.id} id={x.id} on={x.day} onNext={() => {}} /> : null;
}

/** The open steps of yesterday (and those typed for a skipped day), decided one at a time in a sheet of their own (Today's card and the bell open it). */
function CarriedSheet({ ids }: { ids: string[] }) {
  const [title] = useState(carriedTitle);
  return (
    <div class="flow" data-testid="carried-sheet">
      <h3>{title}</h3>
      <CarriedFlow ids={ids} k={today.value} release onDone={closeSheet} />
    </div>
  );
}
export function openCarried() {
  const ids = carriedOn(today.value);
  if (ids.length) openSheet(<CarriedSheet key={'cs' + Date.now()} ids={ids} />);
}
