// The same words for a time on Home, in the editor, and on a saved card.
import { useState } from 'preact/hooks';
import { effect } from '@preact/signals';
import type { ChangeSet } from '../ai/changeset';
import { today } from './store';
import { handDay, ownText, type T } from './model';
import { shiftTime } from '../domain/calendar';
import { t, fmtDate } from '../i18n';
import { openSheet, closeSheet, sheet } from './sheet';
import { deadlineWhen } from './SlotUi';

export const timingRoles = ['appointment', 'workSlot', 'deadline'] as const;
export type TimingRole = typeof timingRoles[number];
const hints = { appointment: 'atFieldHint', workSlot: 'slotHint', deadline: 'dueFieldHint' } as const;

/** What the line under Home says of a card's times. `hand`: the day whose hand it is in, when no time of its own says the day. */
export function timingSummary(tk: T) {
  const beside = (own: string | null) => (own ? ' (' + own + ')' : '');
  const range = (at: string, dur?: number | null) => at + (dur ? '–' + shiftTime(at, dur) : '');
  const parts: { role: TimingRole | 'hand'; text: string; day?: string }[] = [];
  const hand = tk.at || tk.slot ? undefined : handDay(tk.id);
  if (hand && hand >= today.value) parts.push({ role: 'hand', text: deadlineWhen(hand), day: hand });
  if (tk.at) parts.push({ role: 'appointment', text: (tk.due ? deadlineWhen(tk.due) + ' ' : '') + range(tk.at, tk.dur) + beside(ownText(tk)) });
  if (tk.slot) parts.push({ role: 'workSlot', text: deadlineWhen(tk.slot.day) + ' ' + range(tk.slot.at, tk.slot.dur) });
  if (tk.due && (!tk.at || tk.dueAt)) parts.push({ role: 'deadline', text: deadlineWhen(tk.due, tk.dueAt) + beside(ownText(tk, 'dueAt')) });
  return parts;
}

/** An ambiguous clock reading has a tentative day and start. Only the chosen meaning survives. */
export function timeFields(role: TimingRole, day: string, at: string, dur?: number | null) {
  if (role === 'deadline') return { due: day, dueAt: at, ...(dur ? { est: dur } : {}) };
  if (role === 'workSlot') return { slot: { day, at, dur: Math.max(5, dur ?? 30) } };
  return { due: day, at, ...(dur ? { dur } : {}) };
}

function TimeChoice({ cs, indexes, done }: { cs: ChangeSet; indexes: number[]; done: () => void }) {
  const [step, setStep] = useState(0);
  const ch = cs.changes[indexes[step]!];
  if (ch?.op !== 'task.create' || !ch.set.at || !ch.set.due) return null;
  const { due, at, dur, ...rest } = ch.set;
  const choose = (role: TimingRole) => {
    ch.set = { ...rest, ...timeFields(role, due, at, dur) };
    if (step + 1 === indexes.length) done();
    else setStep(step + 1);
  };
  return <div data-testid="time-choice">
    <h3>{t('timeMeaning', { time: at })}</h3>
    <p>{rest.title} · {fmtDate(due)}</p>
    <div class="bigchoices">{timingRoles.map(role =>
      <button type="button" class="btn" data-testid={'choose-' + role} onClick={() => choose(role)}>
        <b>{t(role)}</b><small>{t(hints[role])}</small>
      </button>)}</div>
  </div>;
}

/** Cancelling anywhere in the list keeps the original text. No changes have been applied yet. */
export function clarifyTimes(cs: ChangeSet, indexes: number[]): Promise<boolean> {
  return new Promise(resolve => {
    const dialog = <TimeChoice cs={cs} indexes={indexes} done={() => { resolve(true); closeSheet(); }} />;
    openSheet(dialog);
    const stop = effect(() => {
      if (sheet.value !== dialog) { stop(); resolve(false); }
    });
  });
}
