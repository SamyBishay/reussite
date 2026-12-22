// The hour grid's zoom (src/domain/calZoom.ts): a short card's name shows, and −/+, Ctrl+wheel and two fingers change how tall an hour is.
import { test, expect, type Page } from '@playwright/test';
import { importSample, noSideways, stubNow, expandSheet, appDay } from './helpers';

/** A quarter-hour card at 14:30 today, then the Calendar's Day view at 15:00. */
async function open(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  const x = new Date(); x.setHours(15, 0, 0, 0);
  await stubNow(page, x);
  await importSample(page);
  await page.goto('/#task/t2');
  const sheet = page.getByTestId('sheet');
  await sheet.getByTestId('task-schedule').locator('summary').click();
  await sheet.locator('input[name=due]').fill(appDay(0));
  await sheet.locator('input[name=at]').fill('14:30');
  await expandSheet(page);
  await sheet.locator('input[name=end]').fill('14:45');
  await sheet.getByTestId('label').fill('Lease');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByTestId('tab-calendar').click();
  await page.getByTestId('cal-day').click();
}

const hourPx = (page: Page) => page.evaluate(() => Math.round(document.querySelector<HTMLElement>('.sx__week-grid')!.offsetHeight / 24));
/** The minute of the day in the middle of the grid's scroll viewport. */
const middle = (page: Page) => page.evaluate(() => {
  const v = document.querySelector('.sx__view-container')!.getBoundingClientRect(), g = document.querySelector<HTMLElement>('.sx__week-grid')!;
  const head = document.querySelector<HTMLElement>('.sx__week-header')!.offsetHeight;
  return (v.top + head + (v.height - head) / 2 - g.getBoundingClientRect().top) / (g.offsetHeight / 1440);
});
/** The card's name is drawn whole inside its box. */
const nameFits = (page: Page) => page.evaluate(() => {
  const e = [...document.querySelectorAll('.sx__time-grid-event')].find(x => x.textContent!.includes('Lease'))!;
  const b = e.getBoundingClientRect(), n = e.querySelector('.sx__time-grid-event-title')!.getBoundingClientRect();
  return n.height >= 9 && n.top >= b.top - 0.5 && n.bottom <= b.bottom + 0.5;
});

for (const [width, height] of [[320, 568], [1280, 800]] as [number, number][]) {
  test(`at ${width} wide a quarter-hour card shows its name at every level, and + and − keep the middle hour`, async ({ page, isMobile }) => {
    test.skip(isMobile && width > 800, 'a phone has no desktop width');
    await open(page, width, height);
    await expect.poll(() => hourPx(page)).toBe(96);
    await expect.poll(() => nameFits(page)).toBe(true);
    await page.waitForTimeout(500); // the opening scroll has settled
    const before = await middle(page);
    for (const px of [72, 48]) {
      await page.getByTestId('cal-zoom-out').click();
      await expect.poll(() => hourPx(page)).toBe(px);
      await expect.poll(() => nameFits(page)).toBe(true);
    }
    await expect(page.getByTestId('cal-zoom-out')).toBeDisabled();
    for (const px of [72, 96, 144]) {
      await page.getByTestId('cal-zoom-in').click();
      await expect.poll(() => hourPx(page)).toBe(px);
    }
    await expect.poll(async () => Math.abs(await middle(page) - before)).toBeLessThan(20);
    await expect(page.getByTestId('cal-zoom-in')).toBeInViewport({ ratio: 1 });
    await noSideways(page, 'zoomed');
    // Remembered on the device.
    await page.reload();
    await page.getByTestId('tab-calendar').click();
    await expect.poll(() => hourPx(page)).toBe(144);
  });
}

test('Ctrl + wheel and two fingers on the grid change the hours, and a plain wheel does not', async ({ page }) => {
  await open(page, 390, 844);
  await expect.poll(() => hourPx(page)).toBe(96);
  const grid = page.locator('.sx__week-grid');
  await grid.dispatchEvent('wheel', { deltaY: -120, clientY: 400 });
  await grid.dispatchEvent('wheel', { deltaY: -120, clientY: 400, ctrlKey: true });
  await expect.poll(() => hourPx(page)).toBe(144);
  // Two fingers moving together: a touch event made by hand, since not every browser lets a test build one.
  await grid.evaluate(el => {
    const send = (type: string, gap: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'touches', { value: [{ clientX: 200, clientY: 400 - gap / 2 }, { clientX: 200, clientY: 400 + gap / 2 }] });
      el.dispatchEvent(e);
    };
    send('touchstart', 200);
    send('touchmove', 140);
  });
  await expect.poll(() => hourPx(page)).toBe(96);
});

test('Month and Agenda have no zoom buttons', async ({ page }) => {
  await importSample(page);
  await page.getByTestId('tab-calendar').click();
  for (const mode of ['month', 'agenda']) {
    await page.getByTestId('cal-' + mode).click();
    await expect(page.getByTestId('cal-zoom-in')).toHaveCount(0);
  }
});
