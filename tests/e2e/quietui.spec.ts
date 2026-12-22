import { expect, test } from '@playwright/test';
import { noSideways } from './helpers';

for (const width of [320, 375, 390, 430]) {
  test(`Home's only plus is in the input bar and preserves the draft at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await page.goto('/');
    const bar = page.getByTestId('home-input-bar'), input = bar.getByTestId('home-input');
    await input.fill('Call the bank');
    await expect(page.getByTestId('add-card')).toHaveCount(1);
    const add = bar.getByTestId('add-card');
    const rect = (await add.boundingBox())!;
    expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44);
    expect(rect.x + rect.width).toBeLessThanOrEqual((await input.boundingBox())!.x);
    await noSideways(page, 'input bar');
    await add.click();
    await expect(page.getByTestId('task-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('Call the bank');
  });
}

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
