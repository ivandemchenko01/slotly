import { expect, test, type Page } from '@playwright/test';

async function checkView(page: Page, screen: string) {
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  if (process.env.STUDIO_PREVIEWS) {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: process.env.STUDIO_PREVIEWS + '/' + screen + width + '.png',
      animations: 'disabled',
      fullPage: true,
    });
  }
}

test('studio navigation, gallery and calendar return keep the chosen day', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 880 });
  await page.goto('/');
  const cover = page.getByRole('heading', { name: /Студия пилатеса/ });
  await expect(cover).toBeVisible();
  await page
    .locator('.gallery img')
    .evaluateAll((images) => Promise.all(images.map((img) => (img as HTMLImageElement).decode())));
  await checkView(page, 'studio');
  await page.getByLabel('Сменить фотографию').click();
  await expect(page.getByRole('img', { name: /Боковая растяжка/ })).toBeVisible();
  await checkView(page, 'stretch');
  await page.getByLabel('Сменить фотографию').click();
  const menu = page.getByRole('button', { name: 'Меню' });
  await menu.click();
  await expect(page.getByRole('link', { name: 'Для бизнеса' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Расписание' }).click();
  await page.getByLabel('Следующая неделя').click();
  await expect(page.locator('.week button')).toHaveCount(7);
  await expect(page.locator('.week [aria-pressed=true]')).toHaveCount(1);
  const chosen = page.locator('.week button:enabled').nth(2);
  await chosen.click();
  const date = await chosen.getAttribute('aria-label');
  await checkView(page, 'schedule');
  await page.locator('.times button:enabled').first().click();
  await checkView(page, 'details');
  await page.getByText('Выбрать другое время').click();
  await expect(page.locator('.week [aria-pressed=true]')).toHaveAttribute('aria-label', date!);
  await page.getByText('К студии').click();
  await expect(cover).toBeVisible();
});

test('reduced motion, narrow screens and direct schedule link', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/c/studio');
    await page.getByRole('button', { name: 'Расписание' }).waitFor();
    await checkView(page, 'studio');
    await page.getByRole('button', { name: 'Расписание' }).click();
    await page.getByLabel('Следующая неделя').click();
    await checkView(page, 'schedule');
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    await page.reload();
    await page.locator('.times button:enabled').first().click();
    await checkView(page, 'details');
  }
});
