import { expect, test } from '@playwright/test';
import { registerAndLogin } from '../fixtures/auth.fixture.js';

test.describe('Auth and user preferences persistence', () => {
  test('registers, persists session across reload, persists theme & locale in Postgres, and logs out', async ({
    page,
  }) => {
    await registerAndLogin(page);

    // Reload and verify session persists via HttpOnly refresh cookie
    await page.reload();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('kpi-opportunities')).toBeVisible();

    // Toggle theme dark -> light and wait for preference persistence
    const themeToggle = page.getByTestId('theme-toggle');
    const html = page.locator('html');
    const initialTheme = await html.getAttribute('data-theme');
    const expectedTheme = initialTheme === 'light' ? 'dark' : 'light';

    const themePrefsPromise = page.waitForResponse(
      (res) => res.url().includes('/preferences') && res.request().method() !== 'GET' && res.ok(),
    );
    await themeToggle.click();
    await expect(html).toHaveAttribute('data-theme', expectedTheme);
    await themePrefsPromise;

    // Toggle locale pt-BR -> en and wait for preference persistence
    const localeToggle = page.getByTestId('locale-toggle');
    const localePrefsPromise = page.waitForResponse(
      (res) => res.url().includes('/preferences') && res.request().method() !== 'GET' && res.ok(),
    );
    await localeToggle.selectOption('en');
    await expect(page.getByTestId('logout-button')).toContainText('Sign out');
    await expect(page.getByTestId('kpi-active-routes')).toContainText('ACTIVE ROUTES');
    await localePrefsPromise;

    // Reload and verify both theme and locale persisted from Postgres
    await page.reload();
    await expect(page).toHaveURL(/\/$/);
    await expect(html).toHaveAttribute('data-theme', expectedTheme);
    await expect(page.getByTestId('logout-button')).toContainText('Sign out');
    await expect(page.getByTestId('kpi-active-routes')).toContainText('ACTIVE ROUTES');

    // Logout -> redirected to /login, reload stays on /login
    await page.getByTestId('logout-button').click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByTestId('login-submit')).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByTestId('login-submit')).toBeVisible();
  });
});
