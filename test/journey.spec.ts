import { expect, test, type Page } from '@playwright/test';

async function contacts(page: Page, phone: string) {
  await page.getByLabel('Имя', { exact: true }).fill('Саша');
  await page.getByLabel('Фамилия').fill('Мирная');
  await page.getByLabel('Телефон').fill(phone);
  await page.getByLabel('Код подтверждения').fill('0000');
}
async function createCalendar(owner: Page, phone: string, title: string) {
  await owner.goto('/admin');
  await owner.getByText('Первый раз здесь', { exact: false }).click();
  await contacts(owner, phone);
  await owner.getByText('Зарегистрироваться').click();
  await owner.getByLabel('Название бизнеса').fill(title);
  await owner.getByRole('button', { name: 'Групповой' }).click();
  await owner.getByRole('button', { name: 'Сохранить расписание' }).click();
  const link = owner.getByRole('textbox', { name: 'Ссылка для записи' });
  await expect(link).toBeVisible();
  return link.inputValue();
}

test('owner setup, mobile booking, overlapping visit, download, cancellation and webhook receipt', async ({
  browser,
  page,
}) => {
  const first = await createCalendar(page, '+12025550112', 'Студия Май');
  const secondOwner = await browser.newPage({ timezoneId: 'Europe/Moscow' });
  const second = await createCalendar(secondOwner, '+12025550113', 'Студия Июнь');
  const client = await browser.newPage({
    viewport: { width: 375, height: 800 },
    timezoneId: 'Europe/Moscow',
  });
  await client.goto(first);
  // Advance to next week to guarantee availability past the cancellation boundary.
  await client.getByLabel('Следующая неделя').click();
  await client.locator('.times button').first().click();
  await contacts(client, '+12025550114');
  await client.getByText('Подтвердить запись').click();
  await expect(client.getByText('Вы записаны')).toBeVisible();
  const download = client.waitForEvent('download');
  await client.getByText('В календарь').click();
  expect((await download).suggestedFilename()).toBe('booking.ics');
  await client.goto(second);
  await client.getByLabel('Следующая неделя').click();
  await client.locator('.times button').first().click();
  await client.getByLabel('Код подтверждения').fill('0000');
  await client.getByText('Подтвердить запись').click();
  await expect(client.getByRole('alert')).toContainText('Студия Май');
  await client.getByText('Всё равно записаться').click();
  await expect(client.getByText('Вы записаны')).toBeVisible();
  await client.goto('/visits');
  await expect(client.getByText('Подтверждено')).toHaveCount(2);
  await client.locator('article').filter({ hasText: 'Студия Май' }).getByText('Отменить').click();
  await client.getByText('Да, отменить').click();
  await expect(client.getByText('Отменено')).toBeVisible();
  expect(await client.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await page.reload();
  await page.locator('summary').click();
  await expect(page.getByText('Отменена')).toBeVisible();
  await expect(page.getByText('+12025550114')).toBeVisible();
  await expect(page.getByText(/Webhook.*(Доставлен|Отправлен)/)).toBeVisible({ timeout: 9500 });
  await secondOwner.close();
  await client.close();
});

test('demo offers nearest time and rejects wrong code', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Ближайшее время').click();
  await contacts(page, '+12025550119');
  await page.getByLabel('Код подтверждения').fill('0001');
  await page.getByText('Подтвердить запись').click();
  await expect(page.getByRole('alert')).toContainText('Неверный код');
});
