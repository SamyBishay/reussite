// The browser's side of installing (src/domain/install.ts says which kind): whether the app already runs as one, and the prompt
// Chrome and its relatives offer, which arrives once, early, and is lost unless kept. `watchInstall` is called from main.tsx.
import { signal } from '@preact/signals';
import { installKind, type InstallKind } from '../domain/install';

interface PromptEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

/** The browser offers its own Install dialog: the button shows. */
export const canPrompt = signal(false);
/** It was installed from this tab: the next step is to open it from the home screen. */
export const justInstalled = signal(false);
let kept: PromptEvent | null = null;

export function watchInstall(): void {
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); // the app asks with its own button, not the browser's bar
    kept = e as PromptEvent;
    canPrompt.value = true;
  });
  window.addEventListener('appinstalled', () => { justInstalled.value = true; canPrompt.value = false; kept = null; });
}

export async function promptInstall(): Promise<void> {
  const e = kept;
  if (!e) return;
  kept = null; canPrompt.value = false; // the browser allows one prompt per event
  await e.prompt();
  if ((await e.userChoice).outcome === 'accepted') justInstalled.value = true;
}

const media = (q: string) => { try { return matchMedia(q).matches; } catch { return false; } };

export function installKindNow(): InstallKind {
  const nav = navigator as Navigator & { standalone?: boolean };
  return installKind({
    ua: nav.userAgent ?? '', touchPoints: nav.maxTouchPoints ?? 0,
    standalone: nav.standalone === true || media('(display-mode: standalone)') || media('(display-mode: minimal-ui)') || media('(display-mode: window-controls-overlay)'),
  });
}
