import { test, expect, type Page } from '@playwright/test';
import { goTab, newCardSheet, NO_SERVICE_WORKER, noSideways, setLanguage } from './helpers';

const start = async (page: Page) => {
  await page.clock.setFixedTime(new Date(2026, 10, 14, 10));
  await page.goto('/');
  await expect(page.getByTestId('home-input')).toBeVisible();
};
const say = async (page: Page, line: string) => {
  const input = page.getByTestId('home-input');
  await input.fill(line);
  await input.press('Enter');
};
const rows = (page: Page, table = 'tasks') => page.evaluate(name => new Promise<Record<string, any>[]>((resolve, reject) => {
  const open = indexedDB.open('reussite');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const all = open.result.transaction(name).objectStore(name).getAll();
    all.onsuccess = () => { resolve(all.result.filter(x => !x._del)); open.result.close(); };
  };
}), table);

for (const width of [320, 375, 390, 430]) {
  const fr = width === 320 || width === 390;
  test('slot and deadline on different days at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await start(page);
    if (fr) { await setLanguage(page, 'fr'); await goTab(page, 'home'); }
    await say(page, fr ? 'Écrire le rapport jeudi de 14h à 15h, à rendre vendredi à 17h' : 'Write the report Thursday 14:00–15:00, due Friday at 17:00');
    await expect(page.getByTestId('time-workSlot')).toContainText('14:00–15:00');
    await expect(page.getByTestId('time-deadline')).toContainText('17:00');
    await expect(page.getByTestId('time-appointment')).toHaveCount(0);
    await noSideways(page, 'receipt with two times');
    const [card] = await rows(page);
    expect(card).toMatchObject({ slot: { day: '2026-11-19', at: '14:00', dur: 60 }, due: '2026-11-20', dueAt: '17:00' });
    expect(card!.at ?? null).toBeNull();
    expect((await rows(page, 'days')).find(d => d.id === '2026-11-19')!.plan).toContain(card!.id);
    await page.getByTestId('time-workSlot').click();
    await expect(page.getByTestId('slot-day')).toHaveValue('2026-11-19');
    await page.keyboard.press('Escape');
    await page.getByTestId('time-deadline').click();
    await expect(page.getByTestId('due-time')).toHaveValue('17:00');
    await page.keyboard.press('Escape');
    await say(page, fr ? 'Appeler Alex à 15h' : 'Call Alex at 3');
    await expect(page.getByTestId('time-choice')).toBeVisible();
    await noSideways(page, 'choosing a time');
    await page.getByTestId('choose-workSlot').click();
    await expect(page.getByTestId('time-workSlot')).toContainText('15:00–15:30');
    await expect(page.getByTestId('time-deadline')).toHaveCount(0);
    await page.getByTestId('home-line-open').click();
    await page.getByTestId('task-schedule').locator('summary').click();
    await page.getByTestId('convert-appointment').click();
    await expect(page.getByTestId('at')).toHaveValue('15:00');
    await expect(page.getByTestId('slot-at')).toHaveValue('');
    await noSideways(page, 'converted appointment');
    await page.getByTestId('sheet').getByRole('button', { name: fr ? 'Enregistrer' : 'Save', exact: true }).click();
    await expect(page.getByTestId('time-appointment')).toContainText('15:00');
    await say(page, fr ? 'Appeler Alex demain à 16h' : 'Call Alex tomorrow at 4');
    await expect(page.getByTestId('time-appointment')).toContainText('16:00');
    await expect(page.getByTestId('time-choice')).toHaveCount(0);
  });
}

test('cancelling uncertainty preserves the line and nothing is written, including the other cards', async ({ page }) => {
  await start(page);
  const line = 'Dentist tomorrow at 9; call Alex at 3';
  await say(page, line);
  await expect(page.getByTestId('time-choice')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home-input')).toHaveValue(line);
  expect(await rows(page)).toHaveLength(0);
  await say(page, line);
  await page.getByTestId('choose-deadline').click();
  await expect(page.getByTestId('review')).toContainText('Deadline');
  await page.getByTestId('apply-changes').click();
  await expect.poll(async () => (await rows(page)).length).toBe(2);
});

test('editor offers the correct role and uses live deadlines for warnings', async ({ page }) => {
  await start(page);
  await goTab(page, 'today');
  const title = await newCardSheet(page, 'Send the form by 17:00');
  await page.getByTestId('task-schedule').locator('summary').click();
  await expect(page.getByTestId('set-time')).toHaveCount(0);
  await page.getByTestId('set-deadline').click();
  await expect(page.getByTestId('due-at')).toHaveValue('17:00');
  await title.fill('Write the form today at 16:45');
  await page.getByTestId('set-slot').click();
  await expect(page.getByTestId('slot-late')).toBeVisible();
  await page.getByTestId('due-at').fill('18:00');
  await expect(page.getByTestId('slot-late')).toHaveCount(0);
  await expect(page.getByTestId('at')).toHaveValue('');
});

test.describe('assisted capture', () => {
  test.use(NO_SERVICE_WORKER);
  test('needs no key, only sends on request, shows the first request, reviews even one, preserves the source and keeps the full AI off', async ({ page }) => {
    const requests: any[] = [];
    await page.route('http://localhost:8787/v1/capture?hands', async route => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Content-Type', 'access-control-allow-methods': 'POST, OPTIONS' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      requests.push(route.request().postDataJSON());
      const json = { cards: [{ title: 'Draft the letter', slot: { day: '2026-11-19', at: '10:00' }, due: '2026-11-20', dueAt: '17:00' }] };
      await route.fulfill(requests.length === 3 ? { status: 429, headers, json: { error: 'used_up' } } : { headers, json });
    });
    await page.setViewportSize({ width: 320, height: 568 });
    await start(page);
    await say(page, 'Private reminder');
    await expect(page.getByTestId('home-line')).toContainText('Private reminder');
    // It is on for everyone, and the choice above it still says On this device.
    await goTab(page, 'settings');
    await expect(page.getByTestId('way-capture').getByRole('checkbox')).toBeChecked();
    await expect(page.getByTestId('ai-none')).toHaveAttribute('aria-pressed', 'true');
    await goTab(page, 'home');
    await expect(page.getByTestId('home-help')).toBeVisible();
    const text = 'I need to draft the letter Thursday at 10, due Friday at 5';
    const input = page.getByTestId('home-input');
    // The button that appears with the first letter leaves the typing alone.
    await input.pressSequentially('I n');
    await expect(page.getByTestId('capture')).toBeVisible();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('I n');
    await input.fill(text);
    await page.getByTestId('capture').click();
    await expect(page.getByTestId('ai-user')).toHaveText(text);
    await noSideways(page, 'assisted preview');
    expect(requests).toHaveLength(0);
    await page.getByTestId('ai-send').click();
    await expect(page.getByTestId('review')).toContainText('Work slot');
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests)).not.toContain('Private reminder');
    expect(requests[0]).toEqual({ text, day: '2026-11-14', now: '10:00' });
    expect(await rows(page)).toHaveLength(1);
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue(text);
    // The request was shown once; the second goes at once.
    await page.getByTestId('capture').click();
    await page.getByTestId('apply-changes').click();
    await expect(input).toHaveValue('');
    await expect(page.getByTestId('time-deadline')).toContainText('17:00');
    // Used up for the day: it says so, and the text stays.
    await input.fill(text);
    await page.getByTestId('capture').click();
    await expect(page.getByText('used up for today')).toBeVisible();
    await expect(input).toHaveValue(text);
    await goTab(page, 'settings');
    await page.getByTestId('ai-none').click();
    await goTab(page, 'home');
    await input.fill(text);
    await expect(page.getByTestId('capture')).toHaveCount(0);
  });
});

test('the relay of these tests has no AI: no run reaches Cloudflare', async ({ request }) => {
  // `--local` (playwright.config.ts) was lost between two npm scripts until 25 December 2026: every run opened a session on the account signed in here, and none could start without one.
  const r = await request.post('http://localhost:8787/v1/capture?hands', { headers: { Origin: 'http://localhost:4174' }, data: { text: 'buy milk', day: '2026-11-14', now: '10:00' } });
  expect(r.status(), 'the real model answers 200').toBe(502);
});
