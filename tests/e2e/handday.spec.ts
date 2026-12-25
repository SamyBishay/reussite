// A day typed on Home is a day to do the card: it goes in that day's hand and not under a deadline (DECISIONS 2026-12-25). The line says so and corrects it in
// a tap; Plan the day stays until the hand is dealt; Undo takes back the card and its place in the hand. The clock is Saturday 14 November 2026, 10:00.
import { test, expect, type Page } from '@playwright/test';
import { PHONES, LANGS, goTab, newInstall, noSideways, setLanguage, undoLast } from './helpers';

const NEW_DEVICE = { cookies: [], origins: [] };
const TODAY = '2026-11-14', TOMORROW = '2026-11-15';
const start = async (page: Page) => {
  await page.clock.setFixedTime(new Date(2026, 10, 14, 10));
  await page.goto('/');
  await expect(page.getByTestId('home-input')).toBeVisible();
};
const say = async (page: Page, line: string) => {
  await page.getByTestId('home-input').fill(line);
  await page.getByTestId('home-input').press('Enter');
};
const rows = (page: Page, table: string) => page.evaluate(name => new Promise<Record<string, any>[]>((resolve, reject) => {
  const open = indexedDB.open('reussite');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const all = open.result.transaction(name).objectStore(name).getAll();
    all.onsuccess = () => { resolve(all.result.filter(x => !x._del)); open.result.close(); };
  };
}), table);
/** The titles of a day's hand. */
const hand = async (page: Page, day: string) => {
  const tasks = await rows(page, 'tasks'), plan: string[] = (await rows(page, 'days')).find(d => d.id === day)?.plan ?? [];
  return plan.flatMap(id => tasks.filter(t => t.id === id).map(t => t.title));
};

const W = {
  en: { bread: 'buy bread tomorrow', title: 'Buy bread', hand: 'In hand tomorrow', due: 'Deadline tomorrow', dueOn: 'Due on…', planOn: 'Plan it on…', both: 'write the report about the archives tuesday, due friday', sheet: 'tomorrow' },
  fr: { bread: 'acheter du pain demain', title: 'Acheter du pain', hand: 'Dans la main demain', due: 'Échéance demain', dueOn: 'Échéance le…', planOn: 'La prévoir le…', both: 'préparer le dossier des archives mardi, à rendre vendredi', sheet: 'demain' },
} as const;

for (const [w, h] of PHONES) for (const lang of LANGS) {
  test(`the line says whose hand a card is in, and one tap corrects it (${w}×${h}, ${lang})`, async ({ page }) => {
    const L = W[lang];
    await page.setViewportSize({ width: w, height: h });
    await start(page);
    if (lang === 'fr') { await setLanguage(page, 'fr'); await goTab(page, 'home'); }
    await say(page, L.bread);
    const part = page.getByTestId('time-hand');
    await expect(part).toHaveText(L.hand);
    await expect(page.getByTestId('time-deadline')).toHaveCount(0);
    expect(await hand(page, TOMORROW)).toEqual([L.title]);
    expect((await rows(page, 'tasks'))[0]!.due).toBeNull();
    await noSideways(page, 'the line with the hand');
    // It was a deadline after all: the day is already picked, and the card leaves that hand.
    await part.click();
    const move = page.getByTestId('move');
    await expect(move.getByRole('button', { name: L.planOn })).toBeVisible();
    await noSideways(page, 'the correction');
    await move.getByRole('button', { name: L.dueOn }).click();
    await page.getByTestId('sheet').getByRole('button', { pressed: true }).click();
    await expect(page.getByTestId('time-deadline')).toHaveText(L.due);
    await expect(part).toHaveCount(0);
    await expect.poll(() => hand(page, TOMORROW)).toEqual([]);
    expect((await rows(page, 'tasks'))[0]!.due).toBe(TOMORROW);
    // A day to do it and a deadline, side by side.
    await say(page, L.both);
    await expect(part).toBeVisible();
    await expect(page.getByTestId('time-deadline')).toBeVisible();
    await noSideways(page, 'the line with a hand and a deadline');
    // No part breaks inside its words: each is one line high.
    for (const id of ['time-hand', 'time-deadline']) expect((await page.getByTestId(id).boundingBox())!.height, id).toBeLessThan(44);
    // Only a day: the new card's sheet says whose hand it goes in, and Save puts it there.
    await say(page, L.sheet);
    await expect(page.getByTestId('into-hand')).toHaveText(L.hand);
    await noSideways(page, 'a new card with a hand');
    await page.getByTestId('sheet').locator('input[name=title]').fill('Tea');
    await page.getByTestId('sheet').getByRole('button', { name: lang === 'fr' ? 'Enregistrer' : 'Save', exact: true }).click();
    await expect.poll(() => hand(page, TOMORROW)).toEqual(['Tea']);
  });
}

test.describe('a new install, which deals on one screen', () => {
  test.use({ storageState: NEW_DEVICE });
  test('Plan the day stays after a card typed for today, until the hand is dealt', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 10, 14, 10));
    await newInstall(page);
    await say(page, 'buy bread today');
    await expect(page.getByTestId('time-hand')).toHaveText('In hand today');
    await say(page, 'call the dentist today at 14:00');
    await expect(page.getByTestId('time-appointment')).toBeVisible();
    await page.getByTestId('home-bell').click();
    await expect(page.getByTestId('home-plan')).toBeVisible();
    // Today shows the card all the same.
    await goTab(page, 'today');
    await expect(page.getByTestId('todayview')).toContainText('Buy bread');
    await goTab(page, 'home');
    await page.getByTestId('home-bell').click();
    await page.getByTestId('home-plan').click();
    await expect(page.getByTestId('quick-deal')).toContainText('Buy bread');
    await page.getByTestId('qd-deal').click();
    await expect.poll(async () => (await rows(page, 'days')).find(d => d.id === TODAY)?.checkin ?? null).not.toBeNull();
    expect(await hand(page, TODAY)).toContain('Buy bread');
    await page.keyboard.press('Escape');
    await goTab(page, 'home');
    await page.getByTestId('home-bell').click();
    await expect(page.getByTestId('home-plan')).toHaveCount(0);
  });
});

test('a card typed for a day that was skipped is asked about when the person is back, with its day (320×568, the longer French)', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await start(page);
  await setLanguage(page, 'fr');
  await goTab(page, 'home');
  await say(page, W.fr.bread); // for Sunday 15 November
  await expect(page.getByTestId('time-hand')).toBeVisible();
  await page.clock.setFixedTime(new Date(2026, 10, 18, 10)); // Wednesday: Sunday was not yesterday
  await page.reload();
  await goTab(page, 'today');
  await page.getByTestId('attention-toggle').click();
  await expect(page.getByTestId('carry-card')).toContainText('Des cartes des jours passés sont encore ouvertes');
  await noSideways(page, 'the line on Today');
  await page.getByTestId('carry-open').click();
  await expect(page.getByTestId('carried-sheet')).toContainText('Restées ouvertes les jours passés');
  await expect(page.getByTestId('carried-card')).toContainText(W.fr.title);
  await expect(page.getByTestId('carried-from')).toHaveText(/^Dans la main dim\. 15 nov\.$/);
  await noSideways(page, 'the card to decide');
  await page.getByTestId('carried-today').click();
  await expect.poll(() => hand(page, '2026-11-18')).toEqual([W.fr.title]);
  expect(await hand(page, TOMORROW)).toEqual([]);
  await expect(page.getByTestId('carry-card')).toHaveCount(0);
});

test('Undo takes back the card and its place in the hand', async ({ page }) => {
  await start(page);
  await say(page, 'buy bread tomorrow');
  await expect(page.getByTestId('time-hand')).toBeVisible();
  await undoLast(page);
  await expect.poll(() => rows(page, 'tasks')).toEqual([]);
  expect((await rows(page, 'days')).find(d => d.id === TOMORROW)!.plan).toEqual([]);
});
