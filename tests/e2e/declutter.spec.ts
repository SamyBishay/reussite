import { test, expect, type Page } from '@playwright/test';
import { importSample, noSideways, newCardSheet, openAllProjects } from './helpers';

// Optional fields sit under named groups, after the essentials; Settings sections are folded disclosures.
const sheet = (page: Page) => page.getByTestId('sheet');

test('a task sheet shows only the essentials until the relevant group is opened', async ({ page }) => {
  await importSample(page);
  await page.goto('/#task/t3'); // the thesis step: no link, no app, no note
  const s = sheet(page);
  await expect(s.locator('input[name=title]')).toBeVisible();
  for (const group of ['task-schedule', 'task-priority', 'task-project', 'task-links', 'task-more']) {
    await expect(s.getByTestId(group)).toHaveJSProperty('open', false);
  }
  for (const name of ['due', 'at', 'end', 'urgent', 'important']) await expect(s.locator('input[name=' + name + ']')).toBeHidden();
  await s.getByTestId('task-schedule').locator('summary').click();
  await s.getByTestId('task-priority').locator('summary').click();
  await expect(s.locator('input[name=at]')).toBeVisible();
  await expect(s.locator('input[name=end]')).toBeVisible();
  await expect(s.locator('input[name=urgent]')).toBeVisible();
  await expect(s.locator('input[name=est]')).toBeVisible();
  await expect(s.locator('input[name=due]')).toBeVisible();
  // The first move and the suit come first (15 Nov), with the title, the note, the due date and the estimate.
  await expect(s.locator('input[name=starter]')).toBeVisible();
  await expect(s.locator('select[name=suit]')).toBeVisible();
  for (const hidden of [s.getByTestId('label'), s.locator('select[name=project]'), s.locator('input[name=link]'), s.locator('input[name=app]')]) await expect(hidden).toBeHidden();
  await expect(s.locator('textarea[name=note]')).toBeVisible(); // the note is never folded (30 Oct)
  await expect(s.getByTestId('task-more')).not.toHaveAttribute('open', '');
  await s.getByTestId('task-links').locator('summary').click();
  await s.getByTestId('task-project').locator('summary').click();
  for (const shown of [s.getByTestId('label'), s.locator('select[name=project]'), s.locator('input[name=link]')]) await expect(shown).toBeVisible();
});

test('folded groups summarize populated fields', async ({ page }) => {
  await importSample(page);
  // A new step with an app and a link set under Links, then opened again.
  await newCardSheet(page, 'Call the plumber');
  const more = sheet(page).getByTestId('task-links');
  await expect(more.locator('summary')).toHaveText('Place and links');
  await more.locator('summary').click();
  await sheet(page).locator('input[name=app]').fill('Phone');
  await sheet(page).locator('input[name=link]').fill('https://example.org/plumber');
  await sheet(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet(page)).toBeHidden();
  // Added by hand with nothing running, it is the first card.
  await expect(page.getByTestId('first')).toContainText('plumber');
  await page.getByTestId('first').locator('p.t').click();
  await expect(sheet(page).getByTestId('task-links').locator('summary')).toContainText('Phone · Link');
  // The fold stays closed and opens with a tap.
  await expect(sheet(page).getByTestId('task-more')).not.toHaveAttribute('open', '');
  await sheet(page).getByTestId('task-links').locator('summary').click();
  await expect(sheet(page).locator('input[name=link]')).toHaveValue('https://example.org/plumber');
  // The Doctolib step in the sample has more set (link, app, its project).
  await page.keyboard.press('Escape');
  await page.goto('/#task/t1');
  await expect(sheet(page).getByTestId('task-links').locator('summary')).toContainText('Doctolib · Link');
  await expect(sheet(page).getByTestId('task-project').locator('.group-preview')).toBeVisible();
});

test('the add sheet and the project sheet fold their optional fields too', async ({ page }) => {
  await importSample(page);
  await page.getByTestId('tab-projects').click();
  await openAllProjects(page);
  await page.getByTestId('edit-project').first().click();
  const p = sheet(page).getByTestId('project-sheet');
  await expect(p.locator('input[type=text]').first()).toBeVisible();
  // The goal (outcome, measure, dates) is on the sheet; the five old SMART questions are folded under it, and status is under More.
  await expect(p.getByTestId('smart')).toBeVisible();
  await expect(p.getByTestId('smart-five')).not.toHaveAttribute('open', '');
  await expect(p.getByTestId('project-more')).not.toHaveAttribute('open', '');
  await p.getByTestId('smart-five').locator('summary').click();
  await expect(p.getByTestId('smart-five').locator('input[type=text]').first()).toBeVisible();
});

test('Settings sections are folded; only the first is open, and one tap opens another', async ({ page }) => {
  await importSample(page);
  await page.goto('/#settings');
  const root = page.getByTestId('settings');
  await expect(root.getByTestId('appearance')).toHaveAttribute('open', '');
  for (const id of ['method', 'notify', 'calendar-settings', 'ai-settings', 'sync', 'connector', 'data', 'language', 'about']) {
    const d = root.getByTestId(id);
    if (await d.count()) await expect(d, id).not.toHaveAttribute('open', '');
  }
  await expect(root.getByTestId('feed-switch')).toBeHidden();
  await root.getByTestId('calendar-settings').locator('summary').first().click();
  await expect(root.getByTestId('feed-switch')).toBeVisible();
  // The method's essentials are visible once it opens; the rest sits under More.
  await root.getByTestId('method').locator('summary').first().click();
  await expect(root.getByTestId('method').getByTestId('start-review-now')).toBeVisible();
  await expect(root.getByTestId('method-more')).not.toHaveAttribute('open', '');
});

for (const width of [320, 375, 430]) {
test(`folded Settings and an opened More do not scroll sideways at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await importSample(page);
  await page.goto('/#settings');
  await noSideways(page, 'settings folded');
  await page.getByTestId('settings').locator('details').evaluateAll(ds => ds.forEach(d => { (d as HTMLDetailsElement).open = true; }));
  await noSideways(page, 'settings open');
  await page.goto('/#task/t1');
  for (const group of await sheet(page).locator('details.task-group > summary').all()) await group.click();
  await noSideways(page, 'task sheet with More open');
});
}

test('the suit and project selects show the step’s own values, and saving the sheet keeps them', async ({ page }) => {
  await importSample(page);
  await page.goto('/#task/t1'); // project p1, suit D
  const s = sheet(page);
  await expect(s.locator('select[name=project]')).toHaveValue('p1');
  await expect(s.locator('select[name=suit]')).toHaveValue('D');
  await s.locator('input[name=est]').fill('12');
  await s.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(s).toBeHidden();
  await page.goto('/#task/t1');
  await expect(sheet(page).locator('select[name=project]')).toHaveValue('p1');
  await expect(sheet(page).locator('select[name=suit]')).toHaveValue('D');
});
