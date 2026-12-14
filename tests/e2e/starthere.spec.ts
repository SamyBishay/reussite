// Start here is the person's to choose (DECISIONS.md 2026-12-14): a card played or picked by hand stays there until it is done, passed with
// "Not now" or another is chosen; "Not now" sends a card to the back of the day's queue without dropping it.
import { test, expect, type BrowserContextOptions, type Page } from '@playwright/test';
import { appDay, expandSettings, morningClock, noSideways, PHONES, LANGS, setLanguage } from './helpers';

type Doc = [string, Record<string, unknown>];
const HLC = '0000000000001:0001:seed';
const card = (id: string, title: string, o: Record<string, unknown> = {}): Doc => [id, {
  title, suit: 'S', project: 'inbox', kind: 'task', urgent: false, important: true, due: null, est: 15, status: 'open', doneDay: null, doneAt: null,
  started: null, resume: null, carried: 0, where: 'any', template: false, note: '', order: 1, src: 'page', advances: null, ...o,
}];

/** Today's hand, restored from a backup (Settings → Data), then Today. */
async function seed(page: Page, cards: Doc[]) {
  const stamp = ([id, f]: Doc) => ({ id, _v: 9, _hlc: Object.fromEntries(Object.keys(f).map(k => [k, HLC])), ...f });
  const day: Doc = [appDay(0), { date: appDay(0), plan: cards.map(c => c[0]), launches: [], first: null, checkin: null, closed: null, summary: null }];
  const file = { format: 'reussite-backup', schema: 9, exported: new Date().toISOString(), data: { tasks: cards.map(stamp), days: [stamp(day)] } };
  await page.goto('/#settings');
  await expandSettings(page);
  page.once('dialog', d => void d.accept());
  await page.getByTestId('data').locator('input[type=file]').first().setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await expect(page.locator('.toast')).toContainText('Backup restored');
  await page.goto('/#today');
}
const first = (page: Page) => page.getByTestId('first');
const row = (page: Page, id: string) => page.locator(`[data-row="${id}"]`);

test.beforeEach(async ({ page }) => { await morningClock(page); await page.goto('/'); });

test('Play on a list card whose slot has passed: it is Start here, running', async ({ page }) => {
  await seed(page, [card('a', 'Alpha card'), card('b', 'Bravo card', { slot: { day: appDay(0), at: '07:00', dur: 30 } })]);
  await expect(first(page)).toContainText('Alpha card');
  await row(page, 'b').getByTestId('row-start').click();
  await expect(first(page)).toContainText('Bravo card');
  await expect(first(page).getByTestId('pause-timer')).toBeVisible();
});

test('Play on a list card while an appointment is Start here: the card is Start here, running', async ({ page }) => {
  await seed(page, [card('x', 'Dentist', { at: '08:50', dur: 60, due: appDay(0) }), card('b', 'Bravo card')]);
  await expect(first(page)).toContainText('Dentist');
  await row(page, 'b').getByTestId('row-start').click();
  await expect(first(page)).toContainText('Bravo card');
  await expect(first(page).getByTestId('pause-timer')).toBeVisible();
});

const HAND = [card('a', 'Alpha card', { order: 1 }), card('b', 'Bravo card', { order: 2 }), card('c', 'Charlie card', { order: 3 })];
const notNow = (page: Page) => first(page).getByTestId('not-now').click();

test('any card of the hand is made Start here in one tap, and stays through Pause and a reload', async ({ page }) => {
  await seed(page, HAND);
  await row(page, 'c').getByTestId('row-first').click();
  await expect(first(page)).toContainText('Charlie card');
  await expect(first(page).getByTestId('go-timer')).toBeVisible(); // picked, not started
  await page.reload();
  await expect(first(page)).toContainText('Charlie card');
  await first(page).getByTestId('go-timer').click();
  await first(page).getByTestId('pause-timer').click();
  await expect(first(page)).toContainText('Charlie card');
  // Choosing another while one runs stops it.
  await first(page).getByTestId('go-timer').click();
  await row(page, 'a').getByTestId('row-first').click();
  await expect(first(page)).toContainText('Alpha card');
  await expect(row(page, 'c')).not.toHaveClass(/running/);
});

test('"Not now": the next card takes its place at once, the passed one goes to the back and comes round again; it survives a reload', async ({ page }) => {
  await seed(page, HAND);
  await notNow(page);
  await expect(first(page)).toContainText('Bravo card');
  await expect(page.getByTestId('sheet')).toHaveCount(0); // nothing asked
  await expect(page.getByTestId('plan-list').locator('li').last()).toContainText('Alpha card');
  await page.reload();
  await expect(first(page)).toContainText('Bravo card');
  await notNow(page);
  await expect(first(page)).toContainText('Charlie card');
  await notNow(page);
  await expect(first(page)).toContainText('Alpha card'); // the others have had their turn
  await expect(page.getByTestId('done-list').locator('li')).toHaveCount(0); // not a drop
});

test('"Not now" on a running card pauses it and passes it', async ({ page }) => {
  await seed(page, HAND.slice(0, 2));
  await first(page).getByTestId('go-timer').click();
  await notNow(page);
  await expect(first(page)).toContainText('Bravo card');
  await expect(row(page, 'a')).not.toHaveClass(/running/);
});

test('"Not now" on the only card left says so and keeps it', async ({ page }) => {
  await seed(page, HAND.slice(0, 1));
  await notNow(page);
  await expect(page.locator('.toast')).toContainText('This is the only card left.');
  await expect(first(page)).toContainText('Alpha card');
});

test('an appointment whose time to leave has come is said on a card picked by hand, which stays', async ({ page }) => {
  await seed(page, [card('x', 'Dentist', { at: '09:20', dur: 60, due: appDay(0) }), card('b', 'Bravo card')]);
  await expect(first(page)).toContainText('Dentist'); // nothing picked: the appointment takes over, as before
  await row(page, 'b').getByTestId('row-first').click();
  await expect(first(page)).toContainText('Bravo card');
  await expect(first(page).getByTestId('first-leave')).toContainText('Dentist');
});

test('a passed card and the picked one reach another device by sync', async ({ page, browser }, info) => {
  test.slow();
  // Sync on first: a backup restored while it is on goes up whole.
  await page.goto('/#settings');
  await expandSettings(page);
  await page.getByTestId('sync-setup').click();
  await page.getByTestId('sync-make-key').click();
  const key = (await page.getByTestId('recovery-key').innerText()).trim();
  await page.keyboard.press('Escape');
  await seed(page, HAND);
  await notNow(page);
  await expect(first(page)).toContainText('Bravo card');
  await page.goto('/#settings');
  await expandSettings(page);
  await page.getByTestId('sync-now').click();
  await expect(page.getByTestId('sync-status')).toContainText('Synced at', { timeout: 20_000 });
  const ctx = await browser.newContext(info.project.use as BrowserContextOptions);
  const other = await ctx.newPage();
  await morningClock(other);
  await other.goto('/#settings');
  await expandSettings(other);
  await other.getByTestId('sync-join').click();
  await other.getByTestId('sync-join-key').fill(key);
  await other.getByTestId('sync-join-go').click();
  await expect(other.getByTestId('sheet')).toBeHidden();
  await other.goto('/#today');
  await expect(async () => {
    await other.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(first(other)).toContainText('Bravo card', { timeout: 800 });
  }).toPass({ timeout: 25_000, intervals: [700, 1000, 1500] });
  await ctx.close();
});

for (const [w, h] of PHONES) for (const lang of LANGS) {
  test(`the row's Start here and the card's Not now are thumb-sized and nothing scrolls sideways (${w}×${h}, ${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await seed(page, [card('a', 'Write to the agency about the heating that stopped working again'), card('b', 'Bravo card', { carried: 2 }), card('c', 'Charlie card')]);
    if (lang === 'fr') { await setLanguage(page, 'fr'); await page.goto('/#today'); }
    await noSideways(page, 'Today');
    for (const target of [row(page, 'b').getByTestId('row-first'), first(page).getByTestId('not-now')]) {
      const box = (await target.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(43.5);
      expect(box.width).toBeGreaterThanOrEqual(43.5);
    }
  });
}
