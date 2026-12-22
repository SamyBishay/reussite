// Is the on-screen keyboard open, and where is its top edge? Phones only (no hover). A focused text field is the first signal: it comes before the keyboard does. While it is open `body.kb`
// hides the tab bar, `--kb` is how far something fixed to the bottom has to rise to sit right on the keyboard, and `--kbtop` is the y of the keyboard's top edge, the room a screen has left.
//
// What a browser says of the keyboard differs (looked up on 2026-12-22):
//   - a Safari tab and Chrome on Android: only `visualViewport` gets shorter, and the page (what `position: fixed` is fixed to) goes on behind the keyboard;
//   - an iPhone home-screen app on iOS 26: `innerHeight` gets shorter as well (874 to 471 on an iPhone 17: the keyboard and the bar with the ✓ above it), so `innerHeight - visualViewport.height`
//     is 0 with the keyboard wide open. That was the sum used until then, and the likely reason why Home's box was left behind the keyboard on 11 Nov (reported by others, not measured on the owner's phone).
// So nothing here reads `innerHeight`. The bottom that fixed things really have is measured with a hidden element, and the keyboard's height against the height seen while it was closed.
// Until the browser says something, and if it never does, the box waits where the keyboard was the last time, or at a height that no phone's keyboard reaches: never behind it.
const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image', 'date', 'time', 'datetime-local', 'month', 'week']);
const isText = (el: Element | null): boolean =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !NOT_TEXT.has(el.type)) || (el instanceof HTMLElement && el.isContentEditable);

/** A phone or tablet: no hover, or a coarse pointer. */
export const isTouch = () => matchMedia('(hover: none), (pointer: coarse)').matches;

/** In px. `rest`: the height with the keyboard closed. `layout`: the bottom of the page, where `bottom: 0` is. `top` and `visible`: the part of the page in view (`visualViewport`). */
export interface KeyboardReading { rest: number; layout: number; top: number; visible: number }

/** Less than this is a browser's own bar, not a keyboard. */
const KB_MIN = 120;

/** Where the keyboard is. `seen`: the browser reports one. `height`: the keyboard's. `lift`: how far something at `bottom: 0` has to rise; `expected` (the keyboard's height) stands in until it is seen. */
export function keyboardAt(r: KeyboardReading, expected: number): { seen: boolean; height: number; lift: number } {
  const covered = Math.max(0, Math.round(r.layout - r.top - r.visible));
  const height = Math.max(covered, Math.round(r.rest - r.visible));
  const seen = height > KB_MIN;
  return { seen, height, lift: seen ? covered : Math.max(0, Math.round(expected - Math.max(0, r.rest - r.layout))) };
}

/** A height no phone's keyboard (with the suggestions and the ✓ bar) goes above: 386 of 844 on the owner's iPhone, about 304 of 568 on the smallest. The box and the top bar keep 140px. */
export function safeKeyboard(rest: number, width: number): number {
  return Math.round(Math.max(0, Math.min(width > rest ? rest * 0.65 : Math.max(rest / 2, 310), rest - 140)));
}

/** The height a turned phone has with the keyboard closed, when it is turned with the keyboard open. */
export function turnedHeight(width: number, a: number, b: number): number {
  return width > (a + b) / 2 ? Math.min(a, b) : Math.max(a, b);
}

/** The keyboard under Home's box the last time, by the width of the screen: kept on the device, so the box goes straight to its place. */
const HEIGHTS = 'reussite.keyboard';
function heights(): Record<string, number> {
  try { const v: unknown = JSON.parse(localStorage.getItem(HEIGHTS) ?? '{}'); return v && typeof v === 'object' ? v as Record<string, number> : {}; } catch { return {}; }
}
function remember(width: number, height: number) {
  const all = heights();
  if (all[width] === height) return;
  try { localStorage.setItem(HEIGHTS, JSON.stringify({ ...all, [width]: height })); } catch { /* it is measured again the next time */ }
}

/** The last reading with a field in use, for Settings → Layout diagnostics. */
export let lastKeyboard: (KeyboardReading & { seen: boolean; lift: number }) | null = null;

export function startKeyboard() {
  if (!isTouch()) return;
  const vv = window.visualViewport, root = document.documentElement;
  const edge = document.createElement('div');
  edge.setAttribute('aria-hidden', 'true');
  edge.style.cssText = 'position:fixed;left:0;bottom:0;width:0;height:0;visibility:hidden;pointer-events:none';
  root.appendChild(edge);
  let focus = false, seen = false, pressing = false;
  // `idle`: no field in use, and the last keyboard has had the time to go: what is in view then is the whole height.
  let idle = true, idleTimer = 0, rest = 0, width = 0, atHome = false, highest = 0;
  const read = (): KeyboardReading => {
    const layout = edge.getBoundingClientRect().bottom, scale = vv?.scale ?? 1, visible = vv ? vv.height * scale : layout, w = root.clientWidth;
    if (idle) rest = 0;
    else if (w !== width) { rest = turnedHeight(w, screen.width, screen.height); highest = 0; }
    width = w;
    rest = Math.max(rest, visible, layout);
    return { rest, layout, top: vv && scale <= 1.01 ? vv.offsetTop : 0, visible };
  };
  const update = () => {
    const r = read(), k = keyboardAt(r, heights()[width] ?? safeKeyboard(r.rest, width));
    // Once the keyboard has been seen, closing it by gesture (focus stays) brings the bar back.
    if (k.seen) seen = true;
    // A finger that is down keeps things as they are: the bar coming back under it would swallow the tap
    // on the button that took the focus away.
    const was = document.body.classList.contains('kb');
    const open = pressing ? was : focus && !(seen && !k.seen);
    document.body.classList.toggle('kb', open);
    if (was && !open) { unscroll(); setTimeout(() => { unscroll(); window.scrollTo(window.scrollX, window.scrollY); }, 120); }
    root.style.setProperty('--kb', (open ? k.lift : 0) + 'px');
    if (open) root.style.setProperty('--kbtop', Math.round(r.layout - k.lift) + 'px'); else root.style.removeProperty('--kbtop');
    if (!open && highest) { remember(width, highest); highest = 0; }
    if (focus && open) { lastKeyboard = { ...r, seen: k.seen, lift: k.lift }; if (k.seen && atHome) highest = Math.max(highest, k.height); }
  };
  // Home and the Calendar are one screen tall and never scroll, yet iOS scrolls the page by itself to show a focused field (even under overflow:hidden) and can leave it scrolled when the keyboard goes:
  // the sticky top edge is then out of sight and the fixed tab bar is not at the bottom. Put such a page back at the top. (Asked of the screen on display, not only of the lock class, which goes a moment after the screen changes: a scroll to something on the next screen must not be undone.)
  const unscroll = () => { const d = document.documentElement; if (document.querySelector('.app[data-view="home"], .app[data-view="calendar"]') && d.classList.contains('home-lock') && (window.scrollY || d.scrollTop || document.body.scrollTop)) { window.scrollTo(0, 0); d.scrollTop = 0; document.body.scrollTop = 0; } };
  window.addEventListener('scroll', unscroll, { passive: true });
  document.addEventListener('focusin', e => {
    const el = e.target as Element;
    focus = isText(el); seen = false;
    if (focus) {
      // Placed before the keyboard comes: a field that is already in view gives iOS no reason to move the page.
      if (idle) { read(); idle = false; highest = 0; }
      clearTimeout(idleTimer); atHome = !!el.closest('.homein');
    }
    update();
  });
  // Moving from one field to the next fires focusout first; look again once focus has landed.
  document.addEventListener('focusout', () => setTimeout(() => {
    focus = isText(document.activeElement);
    if (!focus) {
      seen = false;
      clearTimeout(idleTimer); idleTimer = window.setTimeout(() => { idle = true; }, 1000);
    }
    update();
  }, 50));
  addEventListener('pointerdown', () => { pressing = true; }, true);
  const lift = () => { pressing = false; setTimeout(update, 150); };
  addEventListener('pointerup', lift, true);
  addEventListener('pointercancel', lift, true);
  addEventListener('resize', update);
  vv?.addEventListener('resize', update);
  vv?.addEventListener('scroll', update);
}
