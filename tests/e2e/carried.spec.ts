// Carried and missed, one at a time (plan 2 Nov, S3): yesterday's open steps are each decided on their own card, an appointment whose
// time passed is asked once, Happened or Missed (New time makes a new appointment, or Remove; DECISIONS 2026-12-11), and nothing moves
// until the person answers. The clock is fixed to Monday 26 October, 15:00.
import { test, expect, type Page } from '@playwright/test';
import { carryOne, expandSettings, noSideways, dealTheDay } from './helpers';

const sheet = (page: Page) => page.getByTestId('sheet');
const NOW = new Date(2026, 9, 26, 15, 0, 0);
const YESTERDAY = '2026-10-25', TODAY = '2026-10-26', TOMORROW = '2026-10-27';
const step = (title: string, o: Record<string, unknown> = {}) => ({
  title, project: 'inbox', suit: 'S', kind: 'task', urgent: true, important: true, due: null, est: 20, estBy: 'samy', spent: 0, sessions: [], status: 'open',
  doneDay: null, doneAt: null, started: null, resume: null, carried: 0, where: 'any', template: false, note: '', order: 1, created: '2026-10-01T09:00:00Z', src: 'page',
  starter: 'Open the file', ...o,
});
const day = (date: string, plan: string[]) => ({ date, plan, launches: [], first: null, checkin: null, closed: null, summary: null });
const world = (extra: Record<string, Record<string, unknown>> = {}) => ({
  exported: '2026-10-25T00:00:00Z', source: 'reussite-v1',
  tasks: {
    a: step('Answer the landlord'), b: step('Tidy the desk', { order: 2 }), c: step('Sort the receipts', { order: 3 }),
    call: step('Call the dentist', { at: '14:00', dur: 30, due: YESTERDAY, order: 4 }),
    bank: step('Call the bank', { at: '10:00', dur: 30, due: TODAY, order: 5 }),
    ...extra,
  },
  projects: { inbox: { name: 'Inbox', suit: 'S', where: 'any', goal: null, goalBy: null, due: null, order: 99, status: 'active' } },
  days: { [YESTERDAY]: day(YESTERDAY, ['a', 'b', 'c', 'call']), [TODAY]: day(TODAY, ['bank']) }, decisions: {}, meta: { settings: { here: 'home' } },
});
const store = (page: Page, name: string) => page.evaluate(n => new Promise<Record<string, unknown>[]>((res, rej) => {
  const open = indexedDB.open('reussite');
  open.onerror = () => rej(open.error);
  open.onsuccess = () => { const all = open.result.transaction(n).objectStore(n).getAll(); all.onsuccess = () => res(all.result); };
}), name);
const doc = async (page: Page, name: string, id: string) => (await store(page, name)).find(d => d.id === id) as Record<string, any>;

async function start(page: Page, tab = 'today', extra: Record<string, Record<string, unknown>> = {}) {
  await page.clock.setFixedTime(NOW);
  await page.goto('/#settings');
  await expandSettings(page);
  await page.getByTestId('open-import').click();
  await page.getByTestId('import-file').setInputFiles({ name: 'export.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(world(extra))) });
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(sheet(page)).toBeHidden();
  await page.getByTestId('tab-' + tab).click();
}
/** Today on each of yesterday's three open cards, waiting each time for the answered card to go and the next one to show. */
async function carryThree(page: Page) {
  const card = page.getByTestId('carried-card');
  await carryOne(page);
  await expect(card).toContainText('Tidy the desk');
  await carryOne(page);
  await expect(card).toContainText('Sort the receipts');
  await carryOne(page);
}
async function ritual(page: Page) {
  await dealTheDay(page);
  await expect(page.getByTestId('ci-yesterday')).toBeVisible();
}

test('Another day, No date: the step is shelved, still open, off yesterday and with no due date', async ({ page }) => {
  await start(page, 'today', { a: step('Answer the landlord', { due: YESTERDAY }) });
  await ritual(page);
  const card = page.getByTestId('carried-card');
  await expect(card).toContainText('Answer the landlord');
  await page.getByTestId('carried-other').click();
  await page.getByTestId('carried-nodate').click();
  await expect(page.locator('.toast')).toContainText('no date');
  await expect(card).toContainText('Tidy the desk');
  const a = await doc(page, 'tasks', 'a');
  expect(a.status).toBe('open');
  expect(a.due).toBeNull();
  expect((await doc(page, 'days', YESTERDAY)).plan).not.toContain('a');
  expect((await doc(page, 'days', TODAY)).plan ?? []).not.toContain('a');
});

test('the ritual asks about each left-open step on its own, and nothing moves before the answer', async ({ page }) => {
  await start(page);
  await ritual(page);
  const card = page.getByTestId('carried-card');
  await expect(card).toContainText('Answer the landlord');
  expect((await doc(page, 'days', YESTERDAY)).plan).toEqual(['a', 'b', 'c', 'call']); // opening it moved nothing
  expect((await doc(page, 'days', TODAY)).plan).toEqual(['bank']);

  // Another day: tomorrow.
  await page.getByTestId('carried-other').click();
  await page.locator('[data-testid=carried-days] [data-day="' + TOMORROW + '"]').click();
  await expect(card).toContainText('Tidy the desk');
  expect((await doc(page, 'days', TOMORROW)).plan).toEqual(['a']);
  expect((await doc(page, 'days', YESTERDAY)).plan).not.toContain('a');

  // Today.
  await page.getByTestId('carried-today').click();
  await expect(card).toContainText('Sort the receipts');
  expect((await doc(page, 'tasks', 'b')).carried).toBe(1);

  // Drop it, on a second tap.
  await page.getByTestId('carried-drop').click();
  await expect(card).toContainText('Sort the receipts'); // armed, not yet dropped
  expect((await doc(page, 'tasks', 'c')).status).toBe('open');
  await page.getByTestId('carried-drop').click();
  await expect(page.locator('.toast')).toContainText('Dropped');
  expect((await doc(page, 'tasks', 'c')).status).toBe('dropped');

  // Passed appointments, asked on their own, oldest first: yesterday's Missed with a new time (a new card), then today's Happened.
  await expect(page.getByTestId('ci-missed')).toBeVisible();
  await expect(sheet(page).getByTestId('missed-card')).toContainText('“Call the dentist” was on Sun 25 at 14:00.');
  await sheet(page).getByTestId('missed-missed').click();
  await sheet(page).getByTestId('missed-move').click();
  await sheet(page).locator('[data-testid=missed-move-form] [data-day="' + TOMORROW + '"]').click();
  await sheet(page).getByTestId('missed-at').fill('09:30');
  await sheet(page).getByTestId('missed-move-go').click();
  await expect(sheet(page).getByTestId('missed-card')).toContainText('“Call the bank” was at 10:00.');
  expect(await doc(page, 'tasks', 'call')).toMatchObject({ at: '14:00', due: YESTERDAY, status: 'dropped', missed: true });
  expect((await store(page, 'tasks')).find(d => d.prev === 'call')).toMatchObject({ title: 'Call the dentist', at: '09:30', due: TOMORROW, status: 'open', dur: 30 });
  await sheet(page).getByTestId('missed-done').click();
  await expect(page.getByTestId('ci-shape')).toBeVisible();
  expect(await doc(page, 'tasks', 'bank')).toMatchObject({ status: 'done', doneDay: TODAY });
});

test('Remove on a timed item drops it, on a second tap', async ({ page }) => {
  await start(page);
  await ritual(page);
  await carryThree(page);
  await expect(sheet(page).getByTestId('missed-card')).toContainText('“Call the dentist” was on Sun 25 at 14:00.');
  await sheet(page).getByTestId('missed-missed').click();
  await sheet(page).getByTestId('missed-remove').click();
  expect((await doc(page, 'tasks', 'call')).status).toBe('open');
  await sheet(page).getByTestId('missed-remove').click();
  await expect(sheet(page).getByTestId('missed-card')).toContainText('Call the bank');
  expect(await doc(page, 'tasks', 'call')).toMatchObject({ status: 'dropped', missed: true });
});

test('Make it a decision opens the decision with the step, on today’s list', async ({ page }) => {
  await start(page);
  await ritual(page);
  await page.getByTestId('carried-decision').click();
  await expect(page.getByTestId('ci-yesterday')).toHaveCount(0);
  expect(await doc(page, 'tasks', 'a')).toMatchObject({ kind: 'decision', status: 'open' });
  expect((await doc(page, 'days', TODAY)).plan).toContain('a');
});

test('Today and the bell offer the same cards, with no bulk carry', async ({ page }) => {
  await start(page);
  await page.getByTestId('attention-toggle').click();
  await expect(page.getByTestId('carry-card')).toContainText('Some cards from yesterday are still open');
  expect((await doc(page, 'days', TODAY)).plan).toEqual(['bank']);
  await page.getByTestId('carry-open').click();
  await expect(page.getByTestId('carried-sheet')).toBeVisible();
  await carryThree(page);
  await expect(sheet(page)).toBeHidden();
  await expect(page.getByTestId('carry-card')).toHaveCount(0);
  expect((await doc(page, 'days', TODAY)).plan).toEqual(['bank', 'a', 'b', 'c']);
});

test('a passed appointment is one small card on the bell page and on Today: Happened, or Missed with a new time, then it is gone', async ({ page }) => {
  await start(page, 'home');
  await expect(page.getByTestId('greeting-hello')).not.toContainText(/missed|passed|carried|behind/i);
  await expect(page.getByTestId('missed-card')).toHaveCount(0); // Home says nothing of it; the bell has the dot
  await expect(page.getByTestId('bell-dot')).toBeVisible();
  await page.getByTestId('home-bell').click();
  await expect(page.getByTestId('missed-card')).toContainText('“Call the dentist” was on Sun 25 at 14:00.');
  await page.getByTestId('tab-today').click();
  await page.getByTestId('attention-toggle').click();
  await page.getByTestId('missed-done').click(); // Happened: played on its own day
  await expect(page.getByTestId('missed-card')).toContainText('Call the bank');
  expect(await doc(page, 'tasks', 'call')).toMatchObject({ status: 'done', doneDay: YESTERDAY });
  await page.getByTestId('missed-missed').click();
  await page.getByTestId('missed-move').click();
  await expect(page.getByTestId('missed-at')).toHaveValue(/^1[5-9]:\d\d$/); // today again: a time that has not passed
  await page.getByTestId('missed-at').fill('17:00');
  await page.getByTestId('missed-move-go').click();
  await expect(page.getByTestId('missed-card')).toHaveCount(0);
  await expect.poll(() => doc(page, 'tasks', 'bank')).toMatchObject({ at: '10:00', status: 'dropped', missed: true });
  await expect.poll(async () => (await store(page, 'tasks')).find(d => d.prev === 'bank')).toMatchObject({ at: '17:00', due: TODAY, status: 'open' });
  await page.getByTestId('tab-home').click();
  await expect(page.getByTestId('missed-card')).toHaveCount(0); // Home never carries it
  await page.getByTestId('home-bell').click();
  await expect(page.getByTestId('missed-card')).toHaveCount(0);
});

for (const width of [320, 375, 430]) {
  test(`the cards don’t scroll sideways at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await start(page, 'home');
    await page.getByTestId('home-bell').click();
    await noSideways(page, 'the bell page with the missed card');
    await page.getByTestId('missed-missed').click();
    await page.getByTestId('missed-move').click();
    await noSideways(page, 'the move form');
    await page.getByTestId('tab-today').click();
    await ritual(page);
    await noSideways(page, 'carried card');
    await page.getByTestId('carried-other').click();
    await noSideways(page, 'carried days');
    await page.getByTestId('carried-days').locator('button').first().click();
    const card = page.getByTestId('carried-card');
    await expect(card).toContainText('Tidy the desk'); // the first card went to another day
    await carryOne(page);
    await expect(card).toContainText('Sort the receipts');
    await card.getByTestId('carried-done').click();
    await expect(card.getByRole('button', { name: '15', exact: true })).toBeVisible(); // how long it took
    await noSideways(page, 'already done');
  });
}
