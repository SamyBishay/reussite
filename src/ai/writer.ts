// The app's Writer for change-sets: every write goes through store.ts and actions.ts.
import { db, createDoc, saveSettings, update, tasks, storedTasks, zones, today, places, projects, days, decisions, stays, memory, addresses, settings } from '../app/store';
import { createTask, newTaskDoc, patchTask, finishTask, dropTask, skipStanding, writeDay, settle, saveStay } from '../app/actions';
import { addressesOn } from '../app/model';
import type { Task } from '../data/schema';
import type { Snapshot, Writer } from './apply';
import { fieldsOf, type Stored } from '../data/doc';

export const appWriter = (cause = 'review'): Writer => ({
  createTask: f => { const { title, suit, project, ...extra } = f; return createTask(newTaskDoc(title, suit ?? null, project ?? null, extra), cause); },
  create: (c, fields) => createDoc(c, fields, undefined, cause),
  update: (c, id, patch) => (c === 'tasks' ? patchTask(id, patch as Partial<Task>, cause) : update(c, id, patch, cause)),
  finish: async (id, day) => { const tk = tasks.value.get(id); if (tk && tk.status === 'open') await finishTask(tk, null, day, undefined, cause); },
  drop: async id => { await dropTask(id, cause); },
  skip: (id, day) => skipStanding(id, day, cause),
  day: (k, patch) => writeDay(k, patch, undefined, cause).then(() => undefined),
  settle: (slotted, before) => settle(slotted, before, cause, 'ai'),
  stay: (id, s) => saveStay(id, s, cause),
  settings: p => saveSettings(p, cause),
  read: async (c, id) => { const d = await db.table_(c).get(id); return d && !d._del ? fieldsOf(d as Stored<Record<string, unknown>>) : undefined; },
});

export const snapshot = (): Snapshot => ({
  // A change-set speaks each card's own clock, as it is stored (docs/CHANGESET.md).
  today: today.value, tasks: storedTasks.value, zones: zones.value, projects: projects.value, days: days.value, decisions: decisions.value, places: places.value, stays: stays.value, memory: memory.value,
  settings: { suits: settings.value.suits, language: settings.value.language, aiPreferences: settings.value.aiPreferences },
  // With the module off nothing is suggested: the screens are hidden, and a new address would be unseen.
  ...(addressesOn() ? { addresses: addresses.value, categories: settings.value.addressCategories.map(c => c.id) } : {}),
});

export const gen = { id: (p: string) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), now: () => new Date().toISOString(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
