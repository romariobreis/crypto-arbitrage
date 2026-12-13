import { expect, test } from '@playwright/test';
import { registerAndLogin } from '../fixtures/auth.fixture.js';

const ALLOWED_EXCHANGE_DOMAINS = [
  'binance.com',
  'okx.com',
  'bybit.com',
  'gate.io',
  'coinbase.com',
  'bitget.com',
  'kraken.com',
  'kucoin.com',
  'mexc.com',
  'crypto.com',
];

interface SimulateResponseBody {
  investmentUsd: number;
  executable: boolean;
  netProfitUsd: number;
}

const isSimulateWithAmountOk =
  (investmentUsd: number) =>
  (res: {
    url: () => string;
    request: () => { method: () => string; postDataJSON: () => unknown };
    status: () => number;
  }) => {
    if (!res.url().includes('/v1/calculator/simulate') || res.request().method() !== 'POST') {
      return false;
    }
    const body = res.request().postDataJSON() as { investmentUsd?: number } | null;
    return body?.investmentUsd === investmentUsd;
  };

test.describe('Opportunity detail page', () => {
  test('navigates to detail, verifies exchange links, sections, and server VWAP simulation', async ({
    page,
  }) => {
    await registerAndLogin(page);

    const ensRow = page.locator('tr[data-pair="ENS-USDT"]').first();
    await expect(ensRow).toBeVisible();

    const [initialSimRes] = await Promise.all([
      page.waitForResponse(isSimulateWithAmountOk(1000)),
      ensRow.click(),
    ]);

    await expect(page).toHaveURL(/\/opportunities\/.+/);
    expect(initialSimRes.status()).toBe(200);

    // Verify exchange action links have safe external attributes and distinct valid domains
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

    const buyHref = await buyLink.getAttribute('href');
    const sellHref = await sellLink.getAttribute('href');
    expect(buyHref).toBeTruthy();
    expect(sellHref).toBeTruthy();
    expect(buyHref).not.toBe(sellHref);

    const buyHostname = new URL(buyHref!).hostname.toLowerCase();
    const sellHostname = new URL(sellHref!).hostname.toLowerCase();
    expect(
      ALLOWED_EXCHANGE_DOMAINS.some(
        (domain) => buyHostname === domain || buyHostname.endsWith(`.${domain}`),
      ),
    ).toBe(true);
    expect(
      ALLOWED_EXCHANGE_DOMAINS.some(
        (domain) => sellHostname === domain || sellHostname.endsWith(`.${domain}`),
      ),
    ).toBe(true);

    // Verify Compatible Networks card shows recommended network
    const networksCard = page.getByTestId('compatible-networks-card');
    await expect(networksCard).toBeVisible();
    await expect(networksCard).toContainText(/RECOMENDADA|RECOMMENDED/);
    await expect(networksCard).not.toContainText(
      /Nenhuma rede comum ativa|No active common network/i,
    );

    // Verify Depth/VWAP table displays $1k, $5k, and $10k rows with sufficient liquidity
    const depthTable = page.getByTestId('depth-spread-table');
    await expect(depthTable).toBeVisible();
    await expect(depthTable).toContainText('$1k');
    await expect(depthTable).toContainText('$5k');
    await expect(depthTable).toContainText('$10k');
    const liquidityRows = depthTable.locator('text=/Liquidez suficiente|Sufficient liquidity/i');
    await expect(liquidityRows).toHaveCount(3);

    // Verify Order Book panel displays both buy asks and sell bids legs with $ prices
    const orderbookPanel = page.getByTestId('orderbook-panel');
    await expect(orderbookPanel).toBeVisible();
    const buyAsksLeg = orderbookPanel
      .locator(':scope > div > div')
      .filter({ hasText: /PERNA COMPRA.*ASKS|BUY LEG.*ASKS/i });
    const sellBidsLeg = orderbookPanel
      .locator(':scope > div > div')
      .filter({ hasText: /PERNA VENDA.*BIDS|SELL LEG.*BIDS/i });
    await expect(buyAsksLeg).toHaveCount(1);
    await expect(sellBidsLeg).toHaveCount(1);
    await expect(buyAsksLeg).toContainText('$');
    await expect(sellBidsLeg).toContainText('$');

    // Verify Net Profit Calculator uses Server VWAP and updates between 5k and 10k
    const calcInput = page.getByTestId('calculator-input');
    const calcNetUsd = page.getByTestId('calculator-net-usd');
    const calcModeBadge = page.getByTestId('calculator-mode-badge');

    await expect(calcInput).toHaveValue('1000');
    await expect(calcModeBadge).toContainText(/VWAP Servidor|Server VWAP/);

    const [sim5kRes] = await Promise.all([
      page.waitForResponse(isSimulateWithAmountOk(5000)),
      page.getByTestId('calculator-preset-5000').click(),
    ]);
    expect(sim5kRes.status()).toBe(200);
    const sim5k = (await sim5kRes.json()) as SimulateResponseBody;
    expect(sim5k.investmentUsd).toBe(5000);
    expect(sim5k.executable).toBe(true);
    expect(sim5k.netProfitUsd).toBeGreaterThan(0);

    await expect(calcInput).toHaveValue('5000');
    await expect(calcModeBadge).toContainText(/VWAP Servidor|Server VWAP/);
    const net5kText = (await calcNetUsd.textContent()) ?? '';

    const [sim10kRes] = await Promise.all([
      page.waitForResponse(isSimulateWithAmountOk(10000)),
      page.getByTestId('calculator-preset-10000').click(),
    ]);
    expect(sim10kRes.status()).toBe(200);
    const sim10k = (await sim10kRes.json()) as SimulateResponseBody;
    expect(sim10k.investmentUsd).toBe(10000);
    expect(sim10k.executable).toBe(true);
    expect(sim10k.netProfitUsd).toBeGreaterThan(0);
    expect(sim10k.netProfitUsd).toBeGreaterThan(sim5k.netProfitUsd);

    await expect(calcInput).toHaveValue('10000');
    await expect(calcModeBadge).toContainText(/VWAP Servidor|Server VWAP/);
    await expect(calcNetUsd).not.toHaveText(net5kText);
  });
});
