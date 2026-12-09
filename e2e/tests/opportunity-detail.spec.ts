import { expect, test } from '@playwright/test';
import { registerAndLogin } from '../fixtures/auth.fixture.js';

test.describe('Opportunity detail page', () => {
  test('navigates to detail, verifies exchange links, sections, and recalculates net profit', async ({
    page,
  }) => {
    await registerAndLogin(page);

    const firstRow = page.locator('tr[data-testid^="opportunity-row-"]').first();
    await expect(firstRow).toBeVisible();
    await firstRow.click();

    await expect(page).toHaveURL(/\/opportunities\/.+/);

    // Verify exchange action links have safe external attributes
    const buyLink = page.getByTestId('open-buy-exchange');
    const sellLink = page.getByTestId('open-sell-exchange');
    await expect(buyLink).toBeVisible();
    await expect(sellLink).toBeVisible();
    await expect(buyLink).toHaveAttribute('target', '_blank');
    await expect(buyLink).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(buyLink).toHaveAttribute('href', /^https:\/\//);
    await expect(sellLink).toHaveAttribute('target', '_blank');
    await expect(sellLink).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(sellLink).toHaveAttribute('href', /^https:\/\//);

    // Verify Compatible Networks, Depth/VWAP, and Order Book sections are rendered
    await expect(
      page.locator(
        'section[aria-label*="REDES COMPATÍVEIS" i], section[aria-label*="COMPATIBLE NETWORKS" i]',
      ),
    ).toBeVisible();
    await expect(
      page.locator('section[aria-label*="PROFUNDIDADE" i], section[aria-label*="DEPTH" i]'),
    ).toBeVisible();
    await expect(
      page.locator('section[aria-label*="BOOK DE ORDENS" i], section[aria-label*="ORDER BOOK" i]'),
    ).toBeVisible();

    // Verify Net Profit Calculator recalculates for 5000 and 10000 presets
    const calcInput = page.getByTestId('calculator-input');
    const calcNetUsd = page.getByTestId('calculator-net-usd');
    await expect(calcInput).toHaveValue('1000');
    const initialNetText = (await calcNetUsd.textContent()) ?? '';

    await page.getByTestId('calculator-preset-5000').click();
    await expect(calcInput).toHaveValue('5000');
    await expect(calcNetUsd).not.toHaveText(initialNetText);
    const net5kText = (await calcNetUsd.textContent()) ?? '';

    await page.getByTestId('calculator-preset-10000').click();
    await expect(calcInput).toHaveValue('10000');
    await expect(calcNetUsd).not.toHaveText(net5kText);
  });
});
