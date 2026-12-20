import { expect, test } from '@playwright/test';
import { registerAndLogin } from '../fixtures/auth.fixture.js';

const isPreferencesPatch = (res: { url: () => string; request: () => { method: () => string } }) =>
  res.url().includes('/v1/users/me/preferences') && res.request().method() === 'PATCH';

test.describe('Dashboard matrix, SSE stream, and filters', () => {
  test('receives live SSE opportunities, toggles routes with Postgres persistence, and filters table', async ({
    page,
  }) => {
    await registerAndLogin(page);

    // Verify SSE status indicator shows live
    const sseStatusDot = page.getByTestId('sse-status-dot');
    await expect(sseStatusDot).toBeVisible();
    await expect(sseStatusDot).toHaveAttribute('title', /^(Ao vivo|Live)$/);
    await expect(page.locator('[aria-live="polite"]')).toHaveText(/^(Ao vivo|Live)$/);

    // Wait for deterministic ENS-USDT row and read its data-route atomically
    const ensRow = page.locator('tr[data-pair="ENS-USDT"]').first();
    await expect(ensRow).toBeVisible();
    const route = await ensRow.getAttribute('data-route');
    expect(route).toMatch(/^[a-z]+:[a-z]+$/);
    const [buyId = '', sellId = ''] = (route ?? '').split(':');
    expect(buyId).toBeTruthy();
    expect(sellId).toBeTruthy();

    // Expand RouteMatrix10x10 and disable that active route
    await page.getByTestId('matrix-collapse-toggle').click();
    const cell = page.getByTestId(`matrix-cell-${buyId}-${sellId}`);
    await expect(cell).toBeVisible();

    const [disablePrefsRes] = await Promise.all([
      page.waitForResponse(isPreferencesPatch),
      cell.click(),
    ]);
    expect(disablePrefsRes.status()).toBe(200);

    await expect(page.getByTestId('kpi-active-routes')).toContainText('89 / 90');
    await expect(page.locator(`tr[data-pair="ENS-USDT"][data-route="${route}"]`)).toHaveCount(0);

    // Reload and verify 89 / 90 and route exclusion persisted in Postgres
    await page.reload();
    await expect(page.getByTestId('kpi-active-routes')).toContainText('89 / 90');
    await expect(page.locator('tr[data-pair="ENS-USDT"]').first()).toBeVisible();
    await expect(page.locator(`tr[data-pair="ENS-USDT"][data-route="${route}"]`)).toHaveCount(0);

    // Expand matrix again and test Clear (0 / 90) and Select All (90 / 90)
    await page.getByTestId('matrix-collapse-toggle').click();

    const [clearPrefsRes] = await Promise.all([
      page.waitForResponse(isPreferencesPatch),
      page.getByTestId('matrix-clear').click(),
    ]);
    expect(clearPrefsRes.status()).toBe(200);
    await expect(page.getByTestId('kpi-active-routes')).toContainText('0 / 90');
    await expect(page.locator('tr[data-testid^="opportunity-row-"]')).toHaveCount(0);

    const [selectAllPrefsRes] = await Promise.all([
      page.waitForResponse(isPreferencesPatch),
      page.getByTestId('matrix-select-all').click(),
    ]);
    expect(selectAllPrefsRes.status()).toBe(200);
    await expect(page.getByTestId('kpi-active-routes')).toContainText('90 / 90');
    await expect(page.locator('tr[data-pair="ENS-USDT"]').first()).toBeVisible();

    // Filter 1: Search ENS-USDT (inclusion + exclusion), then clear search
    const searchInput = page.getByTestId('filter-search');
    await searchInput.fill('ENS-USDT');
    await expect(page.locator('tr[data-pair="ENS-USDT"]').first()).toBeVisible();
    await expect(page.locator('tr[data-pair="BTC-USDT"]')).toHaveCount(0);
    await searchInput.fill('');
    await expect(page.locator('tr[data-pair="BTC-USDT"]').first()).toBeVisible();

    // Filter 2: Rede comum (network match) inclusion + exclusion, then toggle off
    const infeasibleXrp = page.locator('tr[data-pair="XRP-USDT"][data-route^="binance:"]');
    await expect(infeasibleXrp.first()).toBeVisible();

    const networkMatchBtn = page.getByTestId('filter-network-match');
    await networkMatchBtn.click();
    await expect(networkMatchBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('tr[data-pair="ENS-USDT"]').first()).toBeVisible();
    await expect(infeasibleXrp).toHaveCount(0);
    await networkMatchBtn.click();
    await expect(networkMatchBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(infeasibleXrp.first()).toBeVisible();

    // Filter 3: Favoritos (favorite only a single ENS-USDT route, not all routes of the pair)
    const ensFavRows = page.locator('tr[data-pair="ENS-USDT"]');
    expect(await ensFavRows.count()).toBeGreaterThan(1);
    const favEnsRoute = await ensFavRows.first().getAttribute('data-route');
    expect(favEnsRoute).toMatch(/^[a-z0-9_]+:[a-z0-9_]+$/);
    const favEnsRow = page.locator(`tr[data-pair="ENS-USDT"][data-route="${favEnsRoute}"]`);
    const [favPrefsRes] = await Promise.all([
      page.waitForResponse(isPreferencesPatch),
      favEnsRow.getByRole('button', { name: /Favoritar ENS-USDT|Favorite ENS-USDT/i }).click(),
    ]);
    expect(favPrefsRes.status()).toBe(200);
    const favPatchBody = favPrefsRes.request().postDataJSON() as { favoritePairs?: string[] };
    expect(favPatchBody.favoritePairs).toContain(`ENS-USDT:${favEnsRoute}`);
    await expect(
      page.locator(
        'button[aria-pressed="true"][aria-label*="Favoritar"], button[aria-pressed="true"][aria-label*="Favorite"]',
      ),
    ).toHaveCount(1);

    const onlyFavsBtn = page.getByTestId('filter-only-favorites');
    await onlyFavsBtn.click();
    await expect(onlyFavsBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator(`tr[data-pair="ENS-USDT"][data-route="${favEnsRoute}"]`)).toHaveCount(
      1,
    );
    await expect(page.locator('tr[data-pair="ENS-USDT"]')).toHaveCount(1);
    await expect(page.locator('tr[data-pair="BTC-USDT"]')).toHaveCount(0);

    // Reload and verify the single favorite persists in Postgres
    await page.reload();
    await expect(page.getByTestId('filter-only-favorites')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator(`tr[data-pair="ENS-USDT"][data-route="${favEnsRoute}"]`)).toHaveCount(
      1,
    );
    await expect(page.locator('tr[data-pair="ENS-USDT"]')).toHaveCount(1);
    await expect(page.locator('tr[data-pair="BTC-USDT"]')).toHaveCount(0);
    await expect(
      page.locator(
        'button[aria-pressed="true"][aria-label*="Favoritar"], button[aria-pressed="true"][aria-label*="Favorite"]',
      ),
    ).toHaveCount(1);

    await page.getByTestId('filter-only-favorites').click();
    await expect(page.getByTestId('filter-only-favorites')).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    // Filter 4: Spread mín. 2% (inclusion + exclusion), then reset all
    const spreadPreset2 = page.getByTestId('filter-spread-preset-2');
    await spreadPreset2.click();
    await expect(spreadPreset2).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('tr[data-pair="ENS-USDT"]').first()).toBeVisible();
    await expect(page.locator('tr[data-pair="BTC-USDT"]')).toHaveCount(0);

    await page.getByTestId('filter-reset-all').click();
    await expect(searchInput).toHaveValue('');
    await expect(onlyFavsBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(spreadPreset2).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('tr[data-pair="BTC-USDT"]').first()).toBeVisible();

    // Verify live incremental SSE delivery on prices cell (immune to RelativeAge timer)
    const pricesCell = page
      .locator('tr[data-pair="ENS-USDT"]')
      .first()
      .getByTestId('opportunity-prices');
    await expect(pricesCell).toContainText('$');
    const initialPrices = (await pricesCell.textContent()) ?? '';
    await expect(pricesCell).not.toHaveText(initialPrices, { timeout: 15_000 });
  });
});
