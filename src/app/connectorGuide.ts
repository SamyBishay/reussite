// Like the calendar zoom, this is device-only UI state. Never save a code, URL or key.
import { signal } from '@preact/signals';
import { AI_APPS, type AiApp } from '../data/aiApps';

const GUIDE = 'reussite.connectorGuide';
const ACTIVE = 'reussite.connecting';
export type Move = 'address' | 'code' | 'test';
type Place = { app: AiApp; move: Move; baseline: number };

function read(): Place | null {
  try {
    const [name, move, last] = (localStorage.getItem(GUIDE) ?? '').split('/');
    const app = AI_APPS.find(a => a === name);
    if (app && (move === 'address' || move === 'code' || move === 'test') && Number.isFinite(Number(last)))
      return { app, move, baseline: Number(last) };
  } catch { /* storage unavailable */ }
  return null;
}

export const guide = signal(read());
export function rememberGuide(p: Place | null) {
  guide.value = p;
  try {
    if (p) localStorage.setItem(GUIDE, [p.app, p.move, p.baseline].join('/'));
    else localStorage.removeItem(GUIDE);
  } catch { /* the in-memory position still works */ }
}

// Reopen a sheet interrupted by a reload, but leave a deliberately closed sheet closed.
export function guiding(active: boolean) {
  try {
    if (active) sessionStorage.setItem(ACTIVE, '1');
    else sessionStorage.removeItem(ACTIVE);
  } catch { /* Settings can still resume */ }
}
export function interrupted() {
  try { return !!guide.value && sessionStorage.getItem(ACTIVE) === '1'; }
  catch { return false; }
}
