// The app installed on an iPhone's home screen, and the room its top edge (`#topbar`, src/app/Topbar.tsx) leaves for the status bar (`--sat`, src/styles/tokens.css).
//
// iOS lays the same installed app out in one of two ways, and which one changes with the iOS version, with when the icon was added, and between launches (WebKit bugs 301994, 313800,
// 317153, 336512; Apple: with the `default` style "the web content is displayed below the status bar"):
//   - below the bar: the page starts under the status bar, `env(safe-area-inset-top)` is 0, and the page is shorter than the screen by the bar (47 to 62px). It needs no room at all.
//   - under the bar: the page starts at the top of the screen and the inset says how tall the bar is. It needs exactly that.
// So an inset of 0 nearly always means "nothing to leave". Until 2026-12-22 it was read as "not reported" and 86px were added on top of the bar, because the page's height was looked at once,
// at start-up, while iOS can still be settling it: the owner's date pill sat 145px down, 47 (the bar) + 86 + 12. Now the height and the inset are watched for as long as the app is open.
// The 86px floor is left for a page that is as tall as the screen and still reads 0 once things have settled (seen on the owner's phone in November). The classes go on <html>:
// `ios-app` at start-up (`markIosApp`, called from main.tsx), and `ios-noinset` while that last case holds.

/** What the detection reads; the browser's own objects fill it in `markIosApp`, a test fills it by hand. */
export interface IosEnv {
  /** `navigator.standalone`: true only for a web app launched from the iOS home screen. */
  standalone?: boolean;
  /** `matchMedia('(display-mode: standalone)').matches` */
  displayStandalone?: boolean;
  userAgent?: string;
  /** `CSS.supports('-webkit-touch-callout', 'none')`: WebKit on iOS only. */
  touchCallout?: boolean;
}

/** An iPhone's home-screen app: `navigator.standalone`, or the standalone display mode together with an iPhone user agent and iOS-only WebKit. iPads have no island and report their inset. */
export function isIosApp(e: IosEnv): boolean {
  const phone = /iPhone|iPod/.test(e.userAgent ?? '');
  if (!phone) return false;
  return e.standalone === true || (!!e.displayStandalone && !!e.touchCallout);
}

/** The page's top edge, measured. `gap`: how much shorter than the screen the page is, in px. */
export interface TopReading { portrait: boolean; inset: number; gap: number }

/** A status bar is 20 to 62px tall: a page this much shorter than the screen starts below it. More than that is something else (a keyboard). */
const BAR_MIN = 15, BAR_MAX = 100;

/**
 * Does the page run under the status bar with nothing to say so? Only then is the floor used. Null: this reading says nothing either way (landscape, where the inset is 0 by design;
 * a gap too big to be the bar), leave things as they are.
 */
export function wantsFloor(on: boolean, r: TopReading): boolean | null {
  if (!on) return false;
  if (!r.portrait) return null;
  if (r.inset >= 0.5) return false;
  if (r.gap > BAR_MAX) return null;
  return r.gap < BAR_MIN;
}

export const IOS_CLASS = 'ios-app';
export const NOINSET_CLASS = 'ios-noinset';

/** How long a page has to stay as tall as the screen, with an inset of 0, before the floor is used: iOS can report the whole screen first and settle a moment later. */
export const SETTLE_MS = 1200;

/** What was read since the app opened, one line per change, newest last: Settings → Layout diagnostics shows it. */
export const topReadings: (TopReading & { ms: number; floor: boolean })[] = [];

/** Two hidden elements that are as tall as the page and as the inset: a ResizeObserver on them hears every change of either, with or without a `resize` event. */
function probes(): { page: HTMLElement; inset: HTMLElement } {
  const make = (css: string) => {
    const el = document.createElement('div');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;' + css;
    document.documentElement.appendChild(el);
    return el;
  };
  return { page: make('bottom:0'), inset: make('height:env(safe-area-inset-top,0px)') };
}

export function markIosApp(): boolean {
  if (typeof document === 'undefined') return false;
  const w = window as unknown as { navigator: Navigator & { standalone?: boolean } };
  let touchCallout = false, displayStandalone = false;
  try { touchCallout = !!(window.CSS && CSS.supports('-webkit-touch-callout', 'none')); } catch { /* none */ }
  try { displayStandalone = window.matchMedia('(display-mode: standalone)').matches; } catch { /* none */ }
  const on = isIosApp({ standalone: w.navigator.standalone, displayStandalone, touchCallout, userAgent: navigator.userAgent });
  document.documentElement.classList.toggle(IOS_CLASS, on);
  if (on && !watching) { watching = true; watchTop(); }
  return on;
}

let watching = false;
function watchTop() {
  const root = document.documentElement, el = probes();
  let timer = 0;
  const read = (): TopReading => {
    // The shortest of what the browser says of the page's height: one of them can lag behind.
    const height = Math.min(window.innerHeight, root.clientHeight, el.page.getBoundingClientRect().height);
    return { portrait: window.innerHeight >= window.innerWidth, inset: el.inset.getBoundingClientRect().height, gap: Math.max(screen.width, screen.height) - height };
  };
  const note = (r: TopReading) => {
    const floor = root.classList.contains(NOINSET_CLASS), last = topReadings[topReadings.length - 1];
    if (last && last.inset === r.inset && last.gap === r.gap && last.portrait === r.portrait && last.floor === floor) return;
    topReadings.push({ ...r, ms: Math.round(performance.now()), floor });
    if (topReadings.length > 8) topReadings.splice(1, 1); // the first one, at start-up, is kept
  };
  const look = (settled = false) => {
    const r = read(), want = wantsFloor(true, r);
    if (want === false) {
      clearTimeout(timer); timer = 0;
      root.classList.remove(NOINSET_CLASS);
    } else if (want && settled) root.classList.add(NOINSET_CLASS);
    else if (want && !root.classList.contains(NOINSET_CLASS)) timer ||= window.setTimeout(() => { timer = 0; look(true); }, SETTLE_MS);
    note(r);
  };
  look();
  if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(() => look()); ro.observe(el.page); ro.observe(el.inset); }
  for (const type of ['resize', 'orientationchange', 'pageshow']) window.addEventListener(type, () => look());
  document.addEventListener('visibilitychange', () => look());
}
