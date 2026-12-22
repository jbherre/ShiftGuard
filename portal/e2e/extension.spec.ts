import { expect, expectAccessible, test } from './fixtures.js';

const HARNESS = 'http://localhost:5173/';

for (const view of ['build', 'hub']) {
  for (const theme of ['light', 'dark']) {
    for (const width of [390, 1280]) {
      test(`${view} is accessible, ${theme}, ${String(width)} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(`${HARNESS}?view=${view}&theme=${theme}&lang=es`);
        await expect(page.getByRole('heading', { level: 1 })).toContainText(/detien|detenid/);
        if (view === 'build') {
          await page.getByRole('button', { name: /SQL injection possibility/ }).click();
          await expect(page.getByRole('dialog')).toContainText('Solicitar una excepción');
        }
        await expectAccessible(page);
      });
    }
  }
}
