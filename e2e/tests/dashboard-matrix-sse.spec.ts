import { expect, test } from '@playwright/test';
import { registerAndLogin } from '../fixtures/auth.fixture.js';

const SHORT_TO_EXCHANGE_ID: Record<string, string> = {
  BNB: 'binance',
  OKX: 'okx',
  BYB: 'bybit',
  GAT: 'gateio',
  CBP: 'coinbase',
  BGT: 'bitget',
  KRK: 'kraken',
  KCS: 'kucoin',
  MXC: 'mexc',
  CDC: 'cryptocom',
};

test.describe('Dashboard matrix, SSE stream, and filters', () => {
  test('receives live SSE opportunities, toggles routes with Postgres persistence, and filters table', async ({
    page,
  }) => {
    await registerAndLogin(page);

    // Wait for live SSE opportunities in OpportunitiesTable
    const rows = page.locator('tr[data-testid^="opportunity-row-"]');
    const firstRow = rows.first();
    await expect(firstRow).toBeVisible();

    // Extract active route (buy/sell exchange IDs) and pair from the first row
    const firstTestId = await firstRow.getAttribute('data-testid');
    const firstPair = firstTestId?.replace('opportunity-row-', '') ?? '';
    expect(firstPair.length).toBeGreaterThan(0);

    const routeSrText =
      (await firstRow.locator('td').nth(2).locator('.sr-only').textContent()) ?? '';
    const [buyShort = '', sellShort = ''] = routeSrText.trim().split(/\s+/);
    const buyId = SHORT_TO_EXCHANGE_ID[buyShort];
    const sellId = SHORT_TO_EXCHANGE_ID[sellShort];
    expect(buyId).toBeTruthy();
    expect(sellId).toBeTruthy();

    // Expand RouteMatrix10x10 and disable that active route
    await page.getByTestId('matrix-collapse-toggle').click();
    const cell = page.getByTestId(`matrix-cell-${buyId}-${sellId}`);
    await expect(cell).toBeVisible();

    const disablePrefsPromise = page.waitForResponse(
      (res) => res.url().includes('/preferences') && res.request().method() !== 'GET' && res.ok(),
    );
    await cell.click();
    await expect(page.getByTestId('kpi-active-routes')).toContainText('89 / 90');
    await expect(
      page.locator('tbody tr td:nth-child(3) .sr-only', { hasText: `${buyShort} ${sellShort}` }),
    ).toHaveCount(0);
    await disablePrefsPromise;

    // Reload and verify 89 / 90 persisted in Postgres
    await page.reload();
    await expect(page.getByTestId('kpi-active-routes')).toContainText('89 / 90');

    // Expand matrix again and test Clear (0 / 90) and Select All (90 / 90)
    await page.getByTestId('matrix-collapse-toggle').click();

    const clearPrefsPromise = page.waitForResponse(
      (res) => res.url().includes('/preferences') && res.request().method() !== 'GET' && res.ok(),
    );
    await page.getByTestId('matrix-clear').click();
    await expect(page.getByTestId('kpi-active-routes')).toContainText('0 / 90');
    await clearPrefsPromise;

    const selectAllPrefsPromise = page.waitForResponse(
      (res) => res.url().includes('/preferences') && res.request().method() !== 'GET' && res.ok(),
    );
    await page.getByTestId('matrix-select-all').click();
    await expect(page.getByTestId('kpi-active-routes')).toContainText('90 / 90');
    await selectAllPrefsPromise;

    // Wait for rows to reappear after re-enabling all routes
    await expect(firstRow).toBeVisible();

    // Test search filter
    const baseAsset = firstPair.split('-')[0] ?? firstPair;
    await page.getByTestId('filter-search').fill(baseAsset);
    await expect(rows.first()).toContainText(baseAsset);

    // Test Rede comum (network match) toggle
    const networkMatchBtn = page.getByTestId('filter-network-match');
    await networkMatchBtn.click();
    await expect(networkMatchBtn).toHaveAttribute('aria-pressed', 'true');
    await networkMatchBtn.click();
    await expect(networkMatchBtn).toHaveAttribute('aria-pressed', 'false');

    // Reset search before testing Favorites
    await page.getByTestId('filter-reset-all').click();
    await expect(firstRow).toBeVisible();

    // Favorite the first row's pair and filter by Favoritos
    const favPairTestId = await rows.first().getAttribute('data-testid');
    const favPair = favPairTestId?.replace('opportunity-row-', '') ?? '';
    const favPrefsPromise = page.waitForResponse(
      (res) => res.url().includes('/preferences') && res.request().method() !== 'GET' && res.ok(),
    );
    await rows.first().locator('td').first().locator('button').click();
    await favPrefsPromise;

    const onlyFavsBtn = page.getByTestId('filter-only-favorites');
    await onlyFavsBtn.click();
    await expect(onlyFavsBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId(`opportunity-row-${favPair}`).first()).toBeVisible();

    // Test Spread mín. preset 2% + Reset all
    const spreadPreset2 = page.getByTestId('filter-spread-preset-2');
    await spreadPreset2.click();
    await expect(spreadPreset2).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('filter-reset-all').click();
    await expect(page.getByTestId('filter-search')).toHaveValue('');
    await expect(onlyFavsBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(spreadPreset2).toHaveAttribute('aria-pressed', 'false');
  });
});
