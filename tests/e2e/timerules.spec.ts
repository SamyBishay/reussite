// The three rules of 11 Dec 2026 (DECISIONS): a deadline needs a slot before it; a passed appointment is asked about on its own day and
// never carried; a slot that passes unplayed asks nothing (14 Dec). The clock is fixed to
// Tuesday 10 November 2026, 15:00.
import { test, expect, type Page } from '@playwright/test';
import { expandSettings } from './helpers';

const NOW = new Date(2026, 10, 10, 15, 0, 0);
const TODAY = '2026-11-10', TOMORROW = '2026-11-11', FRIDAY = '2026-11-13', THREE_AGO = '2026-11-07';
const step = (title: string, o: Record<string, unknown> = {}) => ({
  title, project: 'inbox', suit: 'S', kind: 'task', urgent: false, important: true, due: null, est: 20, estBy: 'samy', spent: 0, sessions: [], status: 'open',
  doneDay: null, doneAt: null, started: null, resume: null, carried: 0, where: 'any', template: false, note: '', order: 1, created: '2026-11-01T09:00:00Z', src: 'page',
  starter: 'Open the file', ...o,
});
const day = (date: string, plan: string[]) => ({ date, plan, launches: [], first: null, checkin: null, closed: null, summary: null });
const world = () => ({
  exported: '2026-11-09T00:00:00Z', source: 'reussite-v1',
  tasks: {
    rep: step('Write the report', { slot: { day: TODAY, at: '09:00', dur: 45 }, order: 1 }),
    desk: step('Tidy the desk', { order: 2 }),
    form: step('Send the form', { due: TOMORROW, dueAt: '12:00', order: 3 }),
    far: step('Renew the passport', { due: '2027-06-01', order: 4 }),
    vet: step('Take the cat to the vet', { at: '10:00', dur: 30, due: THREE_AGO, order: 5 }),
  },
  projects: { inbox: { name: 'Inbox', suit: 'S', where: 'any', goal: null, goalBy: null, due: null, order: 99, status: 'active' } },
  days: { [THREE_AGO]: day(THREE_AGO, ['vet']), [TODAY]: day(TODAY, ['rep', 'desk', 'form', 'far']) },
  decisions: {}, meta: { settings: { here: 'home' } },
});
const store = (page: Page, name: string) => page.evaluate(n => new Promise<Record<string, unknown>[]>((res, rej) => {
  const open = indexedDB.open('reussite');
  open.onerror = () => rej(open.error);
  open.onsuccess = () => { const all = open.result.transaction(n).objectStore(n).getAll(); all.onsuccess = () => res(all.result); };
}), name);
const doc = async (page: Page, id: string) => (await store(page, 'tasks')).find(d => d.id === id) as Record<string, any>;

async function load(page: Page) {
  await page.clock.setFixedTime(NOW);
  await page.goto('/#settings');
  await expandSettings(page);
  await page.getByTestId('open-import').click();
  await page.getByTestId('import-file').setInputFiles({ name: 'export.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(world())) });
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByTestId('sheet')).toBeHidden();
  await page.getByTestId('tab-today').click();
}
const row = (page: Page, title: string) => page.locator('main li, main section').filter({ hasText: title }).first();

test('rule 1: a deadline with no slot shows its date once and offers a slot, and the slot sheet warns when the slot ends after it', async ({ page }) => {
  await load(page);
  const pair = row(page, 'Send the form').locator('.deadline-pair');
  await expect(pair.locator('.duechip')).toHaveText('due tomorrow 12:00');
  await expect(pair.getByTestId('slot-before')).toHaveText('Find a slot');
  await expect(row(page, 'Renew the passport').getByTestId('slot-before')).toHaveCount(0); // outside the urgency window
  await row(page, 'Send the form').getByTestId('slot-before').click();
  await expect(page.getByTestId('slot-before-hint')).toContainText('Due tomorrow 12:00');
  await page.getByTestId('slot-day').fill(FRIDAY);
  await page.getByTestId('slot-at').fill('10:00');
  await page.getByTestId('slot-dur').fill('30');
  await expect(page.getByTestId('slot-late')).toContainText('ends after the deadline');
  await page.getByTestId('slot-save').click(); // allowed, and said on the card
  await expect.poll(async () => (await doc(page, 'form')).slot).toEqual({ day: FRIDAY, at: '10:00', dur: 30 });
  // A slot moves the card to that day's hand. Check the warning there after the write.
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next day' }).click();
  await expect(page.locator('[data-task="form"]').getByTestId('slot-before')).toHaveAttribute('data-gap', 'late');
});

test('rule 2: an appointment from three days ago is still asked about, never carried, and Happened plays it on its day', async ({ page }) => {
  await load(page);
  await expect(page.getByTestId('carry-card')).toHaveCount(0);
  await page.getByTestId('attention-toggle').click();
  const card = page.getByTestId('missed-card');
  await expect(card).toContainText('“Take the cat to the vet” was on Sat 7 at 10:00.');
  await card.getByTestId('missed-done').click();
  await expect(card).toHaveCount(0);
  expect(await doc(page, 'vet')).toMatchObject({ status: 'done', doneDay: THREE_AGO, at: '10:00', due: THREE_AGO });
  expect((await store(page, 'days')).find(d => d.id === TODAY)!.plan).not.toContain('vet');
});

test('a slot that passed unplayed takes nothing out of the day: the card is Start here, and nothing asks to re-slot it', async ({ page }) => {
  await load(page); // 15:00; the report's slot ended at 09:45
  await expect(page.getByTestId('first')).toHaveAttribute('data-task', 'rep');
  await expect(page.getByTestId('first').getByTestId('slot-passed')).toHaveText('slot passed 09:00–09:45');
  await expect(page.locator('main')).not.toContainText(/re-slot/i);
  expect((await doc(page, 'rep')).slot).toEqual({ day: TODAY, at: '09:00', dur: 45 }); // nothing moved
});
