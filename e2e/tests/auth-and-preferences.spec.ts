import { expect, test } from '@playwright/test';
import { registerAndLogin } from '../fixtures/auth.fixture.js';

const isPreferencesPatchOk = (res: {
  url: () => string;
  request: () => { method: () => string };
  status: () => number;
}) =>
  res.url().includes('/v1/users/me/preferences') &&
  res.request().method() === 'PATCH' &&
  res.status() === 200;

test.describe('Auth and user preferences persistence', () => {
  test('registers, persists session across reload, persists theme & locale in Postgres without localStorage, logs out, and logs back in', async ({
    page,
  }) => {
    const user = await registerAndLogin(page);

    // Reload and verify session persists via HttpOnly refresh cookie
    await page.reload();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('kpi-opportunities')).toBeVisible();

    const html = page.locator('html');
    const themeToggle = page.getByTestId('theme-toggle');
    const localeToggle = page.getByTestId('locale-toggle');

    // Toggle dark -> light and await PATCH /v1/users/me/preferences (200)
    await expect(html).toHaveAttribute('data-theme', 'dark');
    const [themeLightRes] = await Promise.all([
      page.waitForResponse(isPreferencesPatchOk),
      themeToggle.click(),
    ]);
    expect(themeLightRes.status()).toBe(200);
    await expect(html).toHaveAttribute('data-theme', 'light');

    // Toggle pt-BR -> en and await PATCH /v1/users/me/preferences (200)
    const [localeEnRes] = await Promise.all([
      page.waitForResponse(isPreferencesPatchOk),
      localeToggle.selectOption('en'),
    ]);
    expect(localeEnRes.status()).toBe(200);
    await expect(page.getByTestId('logout-button')).toContainText('Sign out');
    await expect(page.getByTestId('kpi-active-routes')).toContainText('ACTIVE ROUTES');

    // Clear localStorage before reload to prove preferences restore from Postgres
    await page.evaluate(() => window.localStorage.clear());

    const prefsGetPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/v1/users/me/preferences') &&
        res.request().method() === 'GET' &&
        res.status() === 200,
    );
    await page.reload();
    const prefsGetRes = await prefsGetPromise;
    expect(prefsGetRes.status()).toBe(200);

    await expect(page).toHaveURL(/\/$/);
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/Spot × Spot Arbitrage/i);
    await expect(page.getByTestId('logout-button')).toContainText('Sign out');
    await expect(page.getByTestId('kpi-active-routes')).toContainText('ACTIVE ROUTES');

    // Toggle back light -> dark and en -> pt-BR
    const [themeDarkRes] = await Promise.all([
      page.waitForResponse(isPreferencesPatchOk),
      themeToggle.click(),
    ]);
    expect(themeDarkRes.status()).toBe(200);
    await expect(html).toHaveAttribute('data-theme', 'dark');

    const [localePtRes] = await Promise.all([
      page.waitForResponse(isPreferencesPatchOk),
      localeToggle.selectOption('pt-BR'),
    ]);
    expect(localePtRes.status()).toBe(200);
    await expect(page.getByTestId('logout-button')).toContainText('Sair');
    await expect(page.getByTestId('kpi-active-routes')).toContainText('ROTAS ATIVAS');

    // Logout -> redirected to /login, navigating to / redirects back to /login
    await page.getByTestId('logout-button').click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByTestId('login-submit')).toBeVisible();

    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByTestId('login-submit')).toBeVisible();

    // Log back in via /login form and await POST /v1/auth/login (200)
    await page.getByTestId('login-email').fill(user.email);
    await page.getByTestId('login-password').fill(user.password);
    const [loginRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes('/v1/auth/login') &&
          res.request().method() === 'POST' &&
          res.status() === 200,
      ),
      page.getByTestId('login-submit').click(),
    ]);
    expect(loginRes.status()).toBe(200);

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('kpi-opportunities')).toBeVisible();
  });
});
