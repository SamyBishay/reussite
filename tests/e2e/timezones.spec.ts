// A card on another time zone's clock (docs/dev/time-zones.md). The person is in Cairo for a stay; the dentist is in France.
import { test, expect, type Page } from '@playwright/test';
import { calEvent, expandSettings, goTab, LANGS, newCardSheet, noSideways, PHONES, setLanguage, stubNow } from './helpers';

test.use({ timezoneId: 'Europe/Paris' });

const TODAY = '2027-01-12', NEXT = '2027-01-13';
const HLC = '0000000000001:0000:seed';
const card = (title: string, x: Record<string, unknown>) => ({
  title, project: 'inbox', suit: 'S', kind: 'task', urgent: false, important: true, due: null, est: null, est0: null, estBy: null, status: 'open', doneDay: null, doneAt: null,
  started: null, resume: null, carried: 0, where: 'any', template: false, note: '', order: 1, created: '2027-01-01T08:00:00.000Z', src: 'page', ...x,
});
async function seed(page: Page, inCairo = true) {
  await stubNow(page, new Date('2027-01-12T07:00:00Z')); // 08:00 in France, 09:00 in Cairo
  const docs: Record<string, [string, Record<string, unknown>][]> = {
    places: [['france', { name: 'France', timeZone: 'Europe/Paris', order: 1 }], ['cairo', { name: 'Cairo', timeZone: 'Africa/Cairo', order: 2 }]],
    stays: inCairo ? [['s1', { placeId: 'cairo', from: TODAY, to: '2027-01-20', note: '' }]] : [],
    tasks: [['dentist', card('Dentist check', { where: 'france', due: NEXT, at: '10:00', dur: 60 })], ['pills', card('Take the pills', { due: NEXT, at: '08:00', dur: 30 })]],
  };
  const file = { format: 'reussite-backup', schema: 11, exported: '2027-01-12T07:00:00.000Z', data: Object.fromEntries(Object.entries(docs).map(([c, ds]) => [c, ds.map(([id, f]) => ({ id, _v: 11, _hlc: Object.fromEntries(Object.keys(f).map(k => [k, HLC])), ...f }))])) };
  await page.goto('/#settings'); await expandSettings(page);
  page.once('dialog', d => void d.accept());
  await page.getByTestId('data').locator('input[type=file]').first().setInputFiles({ name: 'zones.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await expect(page.locator('.toast')).toContainText('Backup restored');
}
const stored = (page: Page, title: string) => page.evaluate(name => new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
  const open = indexedDB.open('reussite');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const all = open.result.transaction('tasks').objectStore('tasks').getAll();
    all.onsuccess = () => { resolve(all.result.find(x => x.title === name && !x._del)); open.result.close(); };
  };
}), title);
const sheet = (page: Page) => page.getByTestId('sheet');
const schedule = (page: Page) => sheet(page).getByTestId('task-schedule').locator('summary').click();
const save = (page: Page, name = 'Save') => sheet(page).getByRole('button', { name, exact: true }).click();

test('10:00 in France is 11:00 in Cairo on the calendar, a drag keeps the card on its own clock, and its sheet shows both', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await seed(page);
  await goTab(page, 'calendar');
  await page.getByTestId('cal-week').click();
  await expect(calEvent(page, 'Dentist')).toContainText(/11:00/);
  await expect(calEvent(page, 'pills')).toContainText(/0?8:00/); // no place and no zone: it follows the person
  // Two hours down: 13:00 here, 12:00 there.
  await page.waitForTimeout(1000);
  await page.getByTestId('calendar-grid').dispatchEvent('wheel');
  await page.locator('.sx__view-container').evaluate(v => { v.scrollTop = 700; });
  await page.waitForTimeout(300);
  const b = (await calEvent(page, 'Dentist').boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 6);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) { await page.mouse.move(b.x + b.width / 2, b.y + 6 + (192 * i) / 10); await page.waitForTimeout(25); }
  await page.mouse.up();
  await expect.poll(async () => (await stored(page, 'Dentist check'))?.at).toBe('12:00');
  expect(await stored(page, 'Dentist check')).toMatchObject({ due: NEXT, where: 'france' });
  await expect(calEvent(page, 'Dentist')).toContainText(/13:00|1:00/);
  await page.goto('/#task/dentist');
  await schedule(page);
  await expect(sheet(page).getByTestId('at')).toHaveValue('12:00');
  await expect(sheet(page).getByTestId('zone')).toHaveValue('');
  await expect(sheet(page).getByTestId('zone').locator('option:checked')).toHaveText('The card’s place (France)');
  await expect(sheet(page).getByTestId('zone-here')).toHaveText('That is 13:00 where you are that day.');
});

test('a time given in France stays at that moment in Cairo; "Wherever I am" follows; another zone can be picked', async ({ page }) => {
  await seed(page, false);
  await page.goto('/#settings'); await expandSettings(page);
  const make = async (title: string, zone?: string) => {
    await goTab(page, 'today');
    await newCardSheet(page, title);
    await schedule(page);
    await sheet(page).locator('input[name=due]').fill(NEXT);
    await sheet(page).getByTestId('at').fill('10:00');
    if (zone !== undefined) await sheet(page).getByTestId('zone').selectOption(zone);
    await save(page);
    await expect(sheet(page)).toBeHidden();
  };
  await make('Call the bank');
  await make('Morning walk', '');
  await make('Call New York', 'America/New_York');
  const device = await stored(page, 'Call the bank');
  expect(device).toMatchObject({ at: '10:00', timeZone: 'Europe/Paris' });
  expect((await stored(page, 'Morning walk'))!.timeZone).toBeNull();
  expect(await stored(page, 'Call New York')).toMatchObject({ at: '10:00', timeZone: 'America/New_York' });
  // The person goes to Cairo.
  await seed(page);
  await goTab(page, 'calendar');
  await page.getByTestId('cal-day').click();
  await page.getByTestId('cal-next').click();
  await expect(calEvent(page, 'bank')).toContainText(/11:00/);
  await expect(calEvent(page, 'walk')).toContainText(/10:00/);
  await expect(calEvent(page, 'New York')).toContainText(/17:00|5:00/);
});

for (const [w, h] of PHONES) for (const lang of LANGS) {
  test(`the card says both hours and the zone field fits (${w}×${h}, ${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await seed(page);
    if (lang === 'fr') await setLanguage(page, 'fr');
    await goTab(page, 'today');
    await page.getByRole('button', { name: lang === 'fr' ? /suivant/i : /next/i }).first().click();
    const own = page.getByTestId('own-time').first();
    await expect(own).toHaveText(lang === 'fr' ? /10:00 \(France\)/ : '10:00 in France');
    await noSideways(page, 'a card with two hours');
    await page.goto('/#task/dentist');
    await schedule(page);
    await sheet(page).getByTestId('zone-field').scrollIntoViewIfNeeded();
    await expect(sheet(page).getByTestId('zone-here')).toContainText('11:00');
    await noSideways(page, 'the time zone field');
  });
}
