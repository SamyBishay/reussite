// What the owner asked of the quieter interface on 22 Dec: the old outlined buttons, Drop always on the card's face, a tap on the card in place of Note and ⋯, Played and Take off today
// at the top of the card's sheet, no Earlier or Later, the Matrix's small cards at their old height, and Home's input as one field with one ring.
import { expect, test, type Page } from '@playwright/test';
import { expandSettings, noSideways, setLanguage, goTab, LANGS } from './helpers';

const TODAY = '2026-11-10', NOW = new Date(2026, 10, 10, 9, 0, 0);
const step = (title: string, o: Record<string, unknown> = {}) => ({
  title, project: 'inbox', suit: 'S', kind: 'task', urgent: true, important: true, due: null, est: 20, estBy: 'me', spent: 0, sessions: [], status: 'open',
  doneDay: null, doneAt: null, started: null, resume: null, carried: 0, where: 'any', template: false, note: '', order: 1, created: '2026-11-01T09:00:00Z', src: 'page', ...o,
});
const slot = (day: string, at: string) => ({ day, at, dur: 45 });
const world = () => ({
  exported: '2026-11-09T00:00:00Z', source: 'reussite-v1',
  tasks: {
    a: step('Go to the leather worker and ask for the belt', { suit: 'C', due: '2026-11-12', slot: slot(TODAY, '15:00') }),
    b: step('Walk into a mother-of-pearl workshop and ask the price', { suit: 'H', due: '2026-11-13', dueAt: '17:00', slot: slot('2026-11-11', '11:00'), order: 2 }),
    c: step('Open Mail and answer the landlord about the boiler', { due: '2026-11-11', order: 3 }), d: step('Open the family group and propose a date', { order: 4 }),
  },
  projects: { inbox: { name: 'Inbox', suit: 'S', where: 'any', goal: null, goalBy: null, due: null, order: 99, status: 'active' } },
  days: { [TODAY]: { date: TODAY, plan: ['a', 'c', 'd'], launches: [], first: null, checkin: null, closed: null, summary: null } }, decisions: {}, meta: { settings: {} },
});
async function load(page: Page, width: number, lang: 'en' | 'fr' = 'en') {
  await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
  await page.clock.setFixedTime(NOW);
  await page.goto('/#settings');
  await expandSettings(page);
  await page.getByTestId('open-import').click();
  await page.getByTestId('import-file').setInputFiles({ name: 'export.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(world())) });
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByTestId('sheet')).toBeHidden();
  if (lang === 'fr') await setLanguage(page, lang);
  await goTab(page, 'today');
  await expect(page.getByTestId('first')).toContainText('leather worker');
}

for (const width of [320, 375, 390, 430]) {
  test(`Home's input is one field with one ring, and the plus is the round one above it (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await page.goto('/');
    const bar = page.getByTestId('home-input-bar'), input = bar.getByTestId('home-input');
    await expect(page.getByTestId('add-card')).toHaveCount(1);
    await expect(bar.getByTestId('add-card')).toHaveCount(0);
    const plus = (await page.getByTestId('add-card').boundingBox())!, box = (await bar.boundingBox())!;
    expect(plus.y + plus.height).toBeLessThanOrEqual(box.y);
    await input.fill('Call the bank');
    const s = await input.evaluate(el => {
      const field = getComputedStyle(el), row = getComputedStyle(el.parentElement!), r = el.getBoundingClientRect();
      const others = [...el.parentElement!.children].filter(x => x !== el).map(x => x.getBoundingClientRect());
      return { outline: field.outlineStyle, offset: parseFloat(field.outlineOffset), width: parseFloat(field.outlineWidth), row: parseFloat(row.borderTopWidth), share: r.width / el.parentElement!.clientWidth,
        overlap: others.some(o => o.right > r.left && o.left < r.right), middles: others.map(o => Math.abs(o.top + o.height / 2 - (r.top + r.height / 2))) };
    });
    // The ring is drawn on the field's own border, there is no second box around the row, and the field has most of the width.
    expect(s.outline).not.toBe('none');
    expect(s.offset).toBeLessThan(0);
    expect(s.offset + s.width).toBeLessThanOrEqual(1);
    expect(s.row).toBe(0);
    expect(s.share).toBeGreaterThan(0.55);
    expect(s.overlap).toBe(false);
    for (const m of s.middles) expect(m).toBeLessThanOrEqual(1);
    await noSideways(page, 'input bar');
    // On a phone the plus hides with the tab bar while the keyboard is open, and is back when it closes.
    await input.blur();
    await page.getByTestId('add-card').click();
    await expect(page.getByTestId('task-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('Call the bank');
  });
}

for (const width of [320, 390]) for (const lang of LANGS) {
  test(`Matrix: a card with a slot and a deadline is as tall as any other, its title keeps the width (${width}px, ${lang})`, async ({ page }) => {
    await load(page, width, lang);
    await goTab(page, 'matrix');
    const minis = page.getByTestId('quad1').locator('.item.mini');
    await expect(minis).toHaveCount(3);
    for (const m of await minis.all()) {
      const r = await m.evaluate(el => ({ h: el.getBoundingClientRect().height, w: el.clientWidth, title: el.querySelector('.clamp')!.getBoundingClientRect().width }));
      expect(r.h).toBeLessThanOrEqual(52);
      expect(r.title / r.w).toBeGreaterThan(0.5);
    }
    await noSideways(page, 'matrix with slots');
  });

  test(`Drop is on every card's face, and the sheet's top row has Played, Take off today and Drop (${width}px, ${lang})`, async ({ page }) => {
    await load(page, width, lang);
    const first = page.getByTestId('first'), rows = page.getByTestId('plan-list').locator('.row');
    await expect(page.getByTestId('first-note')).toHaveCount(0);
    await expect(page.getByTestId('first-more')).toHaveCount(0);
    await expect(first.getByTestId('drop')).toBeVisible();
    await expect(rows).toHaveCount(2);
    for (const r of await rows.all()) { await expect(r.getByTestId('row-drop')).toBeVisible(); await expect(r).not.toContainText('⋯'); }
    await noSideways(page, 'today');
    // Drop stays while the card runs.
    await first.getByTestId('go-timer').click();
    await expect(first.getByTestId('pause-timer')).toBeVisible();
    await expect(first.getByTestId('drop')).toBeVisible();
    await first.getByTestId('pause-timer').click();
    if (await page.getByTestId('sheet').isVisible()) await page.keyboard.press('Escape');
    // A tap on a row, beside its words, opens the card: its note is there, and what is done with a card is at the top, in view with no scrolling.
    await rows.last().locator('.num').click();
    const s = page.getByTestId('task-sheet');
    await expect(s.getByTestId('note')).toBeVisible();
    for (const id of ['task-played', 'task-off-today', 'drop']) await expect(s.getByTestId('task-actions').getByTestId(id)).toBeInViewport({ ratio: 1 });
    await expect(s.getByRole('button', { name: /Earlier|Later|Plus tôt|Plus tard/ })).toHaveCount(0);
    expect(await s.evaluate(el => el.closest('[data-testid=sheet]')!.scrollTop)).toBe(0);
    await noSideways(page, 'card sheet');
    await s.getByTestId('task-off-today').click();
    await expect(rows).toHaveCount(1);
    // In the Matrix's lists too.
    await goTab(page, 'matrix');
    await page.getByTestId('quad-all1').click();
    const items = page.getByTestId('quad-sheet').locator('.item');
    for (const i of await items.all()) await expect(i.getByTestId('item-drop')).toBeVisible();
    await noSideways(page, 'view all');
    const n = await items.count();
    await items.last().getByTestId('item-drop').click();
    await items.last().getByTestId('item-drop').click();
    await expect(items).toHaveCount(n - 1);
  });
}

test('the buttons have their outline back', async ({ page }) => {
  await load(page, 390);
  const drawn = (sel: string) => page.locator(sel).first().evaluate(el => { const c = getComputedStyle(el); return parseFloat(c.borderTopWidth) > 0 && !/rgba\(.*, 0\)|transparent/.test(c.borderTopColor); });
  for (const sel of ['.first .go.quiet .btn', '.row .ctrls .icon-btn:not(.kbd-only)', '.pnav .pnav-arrow']) expect(await drawn(sel), sel).toBe(true);
  await page.getByTestId('details').first().click();
  expect(await drawn('.task-tools .btn'), 'the sheet').toBe(true);
  await page.keyboard.press('Escape');
  await goTab(page, 'home');
  for (const sel of ['.homebtns .icon-btn', '.homein-in > .icon-btn']) expect(await drawn(sel), sel).toBe(true);
});

test('closing a group keeps its edits and summary, even after saving and reopening', async ({ page }) => {
  await page.goto('/#today');
  await page.getByTestId('add-card').click();
  const form = page.getByTestId('task-sheet');
  const group = (name: string) => form.getByTestId('task-' + name).locator('summary');
  await form.locator('input[name=title]').fill('Check the proofs');
  await group('priority').click();
  await form.locator('input[name=urgent]').check();
  await form.locator('input[name=important]').uncheck();
  await group('priority').click();
  await expect(group('priority')).toContainText('Urgent');
  await group('schedule').click();
  await form.locator('input[name=due]').fill('2027-03-15');
  await form.getByTestId('due-at').fill('16:35');
  await group('schedule').click();
  await expect(group('schedule')).toContainText('16:35');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByTestId('first').locator('p.t').click();
  await expect(group('schedule')).toContainText('16:35');
  await expect(group('priority')).toContainText('Urgent');
  await group('priority').click();
  await expect(form.locator('input[name=urgent]')).toBeChecked();
  await expect(form.locator('input[name=important]')).not.toBeChecked();
  await group('schedule').click();
  await expect(form.locator('input[name=due]')).toHaveValue('2027-03-15');
});
