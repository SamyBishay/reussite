// Home with the on-screen keyboard open. The box sits right on the keyboard (the owner, 22 Dec 2026), and is never behind it, as it was on 11 Nov.
// An emulated engine has no keyboard. The app's own handler runs here on every engine (a touch screen is claimed), and the test plays the keyboard in each way a phone reports it:
//   tab     only `visualViewport` gets shorter (a Safari tab, Chrome on Android);
//   app     `innerHeight` gets shorter as well, and the page goes on behind the keyboard (what left the box hidden on 11 Nov);
//   shrink  the page itself gets shorter (a home-screen app on iOS 26);
//   silent  nothing is reported.
// Where the real keyboard is can only be seen on the phone (invariant 11: unverified on device).
import { test, expect, type Page } from '@playwright/test';
import { goTab, importSample, morningClock, noSideways, setLanguage, PHONES, LANGS } from './helpers';

type Way = 'tab' | 'app' | 'shrink' | 'silent';
/** The keyboard with its suggestions and the bar with the ✓: 396 of 844 on the owner's iPhone; the smallest iPhone's. */
const KEYBOARD = (height: number) => (height > 600 ? 396 : 304);

async function claimTouch(page: Page) {
  await page.addInitScript(() => {
    const mm = window.matchMedia.bind(window);
    window.matchMedia = (q: string) => (q === '(hover: none), (pointer: coarse)' ? ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList) : mm(q));
    const w = window as unknown as { __kb: { vv: number; inner: number } };
    w.__kb = { vv: 0, inner: 0 };
    const real = Object.getOwnPropertyDescriptor(window, 'innerHeight')!.get!;
    const vv = new EventTarget();
    Object.defineProperties(vv, { height: { get: () => real.call(window) - w.__kb.vv }, width: { get: () => document.documentElement.clientWidth }, offsetTop: { value: 0 }, offsetLeft: { value: 0 }, scale: { value: 1 } });
    Object.defineProperty(window, 'visualViewport', { value: vv });
    Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => real.call(window) - w.__kb.inner });
  });
}
async function keyboard(page: Page, way: Way, size: { width: number; height: number }, up: boolean) {
  const k = up ? KEYBOARD(size.height) : 0;
  if (way === 'shrink') await page.setViewportSize({ width: size.width, height: size.height - k });
  await page.evaluate(([way, k]) => {
    (window as unknown as { __kb: object }).__kb = { vv: way === 'tab' || way === 'app' ? k : 0, inner: way === 'app' ? k : 0 };
    window.visualViewport!.dispatchEvent(new Event('resize'));
  }, [way, k] as const);
}
const boxes = (page: Page) => page.evaluate(() => {
  const q = (s: string) => { const b = document.querySelector(s)!.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, h: b.height }; };
  return { bar: q('.homebar'), mark: q('.hello .mark'), img: q(getComputedStyle(document.querySelector('.hello .mark-l')!).display === 'none' ? '.hello .mark-d' : '.hello .mark-l'), line: q('.hello .greetline'), form: q('[data-testid=home-input-bar]'), field: q('[data-testid=home-input]'), sy: scrollY, tab: getComputedStyle(document.querySelector('.tabbar')!).display };
});
/** Everything Home shows is above `edge`, in order, with nothing over anything else. */
function inOrder(r: Awaited<ReturnType<typeof boxes>>, where: string) {
  expect(r.mark.h, where + ': the logo has a size').toBeGreaterThan(24);
  expect(Math.abs(r.img.h - r.mark.h), where + ': the picture is as tall as its place').toBeLessThanOrEqual(1);
  expect(r.mark.top, where + ': the logo is below the bar').toBeGreaterThanOrEqual(r.bar.bottom - 1);
  expect(r.line.top, where + ': the greeting is below the logo').toBeGreaterThanOrEqual(r.mark.bottom - 1);
  expect(r.form.top, where + ': the input is below the greeting').toBeGreaterThanOrEqual(r.line.bottom - 1);
  expect(r.sy, where + ': the page does not scroll').toBe(0);
  expect(r.tab, where + ': no tab bar').toBe('none');
}

for (const [width, height] of PHONES) for (const way of ['tab', 'app', 'shrink'] as const) {
  test(`Home's box sits right on the keyboard, and goes straight there the next time (${width}×${height}, ${way})`, async ({ page }) => {
    const size = { width, height }, edge = height - KEYBOARD(height);
    await claimTouch(page);
    await page.setViewportSize(size);
    await page.goto('/');
    await expect(page.getByTestId('greeting-hello')).toBeVisible();
    const field = page.getByTestId('home-input');
    await field.focus();
    await expect(page.locator('body.kb')).toHaveCount(1);
    // Before the keyboard is reported the box is already in view, above where it comes.
    expect((await boxes(page)).form.bottom).toBeLessThanOrEqual(edge + 1);
    await keyboard(page, way, size, true);
    await expect.poll(async () => Math.abs((await boxes(page)).form.bottom - edge), { message: 'the box is on the keyboard' }).toBeLessThanOrEqual(1);
    let r = await boxes(page);
    expect(edge - r.field.bottom, 'nothing but a small gap between the field and the keyboard').toBeLessThanOrEqual(12);
    inOrder(r, way);
    await noSideways(page, 'home with the keyboard open');
    // Two lines typed: the box grows upwards, its bottom stays on the keyboard.
    await field.fill('one\ntwo\nthree');
    await expect.poll(async () => (await boxes(page)).field.h).toBeGreaterThan(r.field.h + 20);
    expect(Math.abs((await boxes(page)).form.bottom - edge)).toBeLessThanOrEqual(1);
    await field.fill('');
    // Closed: the box is back above the tab bar.
    await field.blur();
    await keyboard(page, way, size, false);
    await expect(page.locator('body.kb')).toHaveCount(0);
    await expect.poll(async () => { const b = await page.evaluate(() => [document.querySelector('[data-testid=home-input-bar]')!.getBoundingClientRect().bottom, document.querySelector('.tabbar')!.getBoundingClientRect().top]); return Math.abs(b[0]! - b[1]!); }).toBeLessThanOrEqual(1);
    // The next time, after a reload too, it goes to its place at once: the keyboard has not been reported yet.
    await page.reload();
    await expect(page.getByTestId('greeting-hello')).toBeVisible();
    await field.focus();
    await expect(page.locator('body.kb')).toHaveCount(1);
    r = await boxes(page);
    expect(Math.abs(r.form.bottom - edge), 'the box goes straight to its place').toBeLessThanOrEqual(1);
  });
}

for (const [width, height] of PHONES) for (const lang of LANGS) {
  test(`with the keyboard open every greeting fits above the box (${width}×${height}, ${lang})`, async ({ page }) => {
    const size = { width, height };
    await claimTouch(page);
    await page.setViewportSize(size);
    await morningClock(page);
    await importSample(page);
    await setLanguage(page, lang);
    await goTab(page, 'home');
    await expect(page.getByTestId('greeting-hello')).toBeVisible();
    await page.getByTestId('home-input').focus();
    await keyboard(page, 'tab', size, true);
    await expect.poll(async () => Math.abs((await boxes(page)).form.bottom - (height - KEYBOARD(height)))).toBeLessThanOrEqual(1);
    inOrder(await boxes(page), lang);
    // The longest line of each size the greeting has (`GreetingLine`), in place of the one that was drawn.
    for (const [cls, n] of [['', 28], [' long', 60], [' xlong', 90]] as const) {
      await page.getByTestId('greeting-hello').evaluate((el, [cls, n]) => { el.setAttribute('class', 'greetline' + cls); el.textContent = 'Slow is smooth and smooth is fast, said the tortoise to the hare, who was already asleep under a tree by the side of the long road.'.slice(0, n); }, [cls, n] as const);
      inOrder(await boxes(page), lang + cls);
    }
  });
}

for (const [width, height] of PHONES) {
  test(`a phone that reports no keyboard keeps the box in the upper half (${width}×${height})`, async ({ page }) => {
    await claimTouch(page);
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.getByTestId('greeting-hello')).toBeVisible();
    await page.getByTestId('home-input').focus();
    await keyboard(page, 'silent', { width, height }, true);
    await expect(page.locator('body.kb')).toHaveCount(1);
    const r = await boxes(page);
    expect(r.form.bottom).toBeLessThanOrEqual(height * 0.5);
    inOrder(r, 'silent');
  });
}

// A page that never scrolls is put back at the top if iOS scrolls it (touch engines only: the handler is for phones).
test('a locked page that gets scrolled goes back to the top', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the keyboard handler runs on touch devices');
  await page.goto('/#home');
  await expect(page.getByTestId('greeting')).toBeVisible();
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'tall'; d.style.cssText = 'height:3000px;width:1px;position:absolute;top:0;left:0'; document.body.appendChild(d); window.scrollTo(0, 400); });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});
