import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpportunityDetailResponse } from '../../../shared/api/types.js';
import i18n, { setAppLocale } from '../../../shared/i18n/index.js';
import en from '../../../shared/i18n/locales/en.json';
import ptBR from '../../../shared/i18n/locales/pt-BR.json';
import { NetProfitCalculator } from './NetProfitCalculator.js';

function makeDetail(overrides: Partial<OpportunityDetailResponse> = {}): OpportunityDetailResponse {
  return {
    id: 'ENS-USDT:okx:gateio',
    pair: 'ENS-USDT',
    buyExchange: 'okx',
    sellExchange: 'gateio',
    buyAsk: 10,
    sellBid: 10.5,
    grossSpreadPct: 5.0,
    netSpreadPct: 4.7,
    netProfitUsd: 47.0,
    referenceNotionalUsd: 1000,
    liquidityBuyUsd: 600_000,
    liquiditySellUsd: 1_900_000,
    executable: true,
    infeasibleReason: null,
    recommendedNetwork: 'ERC20',
    compatibleNetworks: ['ERC20', 'ARBITRUM'],
    estimatedFees: false,
    updatedAtMs: Date.now(),
    buyExchangeUrl: 'https://www.okx.com/trade-spot/ens-usdt',
    sellExchangeUrl: 'https://www.gate.io/trade/ENS_USDT',
    buyExchangeMeta: {
      exchange: 'okx',
      coin: 'ENS',
      takerFeeRate: 0.001,
      estimated: false,
      networks: [
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.1,
          minWithdraw: 0.01,
          confirmations: 12,
        },
      ],
      updatedAtMs: Date.now(),
    },
    sellExchangeMeta: {
      exchange: 'gateio',
      coin: 'ENS',
      takerFeeRate: 0.001,
      estimated: false,
      networks: [
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.1,
          minWithdraw: 0.01,
          confirmations: 12,
        },
      ],
      updatedAtMs: Date.now(),
    },
    depth: [],
    ...overrides,
  };
}

function makeSimResponse(opportunityId: string, investmentUsd: number) {
  return {
    opportunityId,
    investmentUsd,
    buyQty: investmentUsd / 10,
    buyFeeUsd: investmentUsd * 0.001,
    sellTotalUsd: (investmentUsd / 10) * 10.5,
    sellFeeUsd: (investmentUsd / 10) * 10.5 * 0.001,
    withdrawFeeUsd: 1,
    grossProfitUsd: investmentUsd * 0.05,
    netProfitUsd: investmentUsd * 0.047 - 1,
    netProfitPct: ((investmentUsd * 0.047 - 1) / investmentUsd) * 100,
    executable: true,
    infeasibleReason: null,
    estimatedFees: false,
  };
}

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe('NetProfitCalculator expired state & i18n', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    setAppLocale('pt-BR');
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('clears viable card, renders — for net pct and final net profit, and shows Link to / on 404 after prior 200', async () => {
    const detail = makeDetail({ updatedAtMs: 1_000 });
    let callCount = 0;

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('/simulate')) {
        callCount += 1;
        if (callCount === 1) {
          return new Response(JSON.stringify(makeSimResponse(detail.id, 1000)), { status: 200 });
        }
        return new Response(null, { status: 404 });
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    const { rerender } = render(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <NetProfitCalculator detail={detail} />
        </I18nextProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-status-card')).toHaveTextContent('OPERAÇÃO VIÁVEL');
    });

    rerender(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <NetProfitCalculator detail={{ ...detail, updatedAtMs: 6_000 }} />
        </I18nextProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent(
        'Oportunidade encerrada',
      );
    });
    expect(screen.getByTestId('calculator-status-card')).not.toHaveTextContent('OPERAÇÃO VIÁVEL');
    expect(screen.getByTestId('calculator-net-pct')).toHaveTextContent('—');
    expect(screen.getByTestId('calculator-net-usd')).toHaveTextContent('—');
    // Breakdown rows must also mask stale cached numbers when expired.
    expect(screen.getByText(i18n.t('detail.calculator.grossProfit')).nextSibling).toHaveTextContent(
      '—',
    );
    expect(screen.getByText(i18n.t('detail.calculator.tradeFees')).nextSibling).toHaveTextContent(
      '—',
    );
    expect(screen.getByText(i18n.t('detail.calculator.totalCost')).nextSibling).toHaveTextContent(
      '—',
    );
    expect(screen.getByRole('link', { name: i18n.t('detail.back') })).toHaveAttribute('href', '/');

    // Only one live region (sr-only status announcement) with ". " join
    const liveRegions = screen.getAllByRole('status');
    expect(liveRegions).toHaveLength(1);
    expect(liveRegions[0]).toHaveClass('sr-only');
    expect(liveRegions[0]).toHaveTextContent(
      `${i18n.t('detail.calculator.expired')}. ${i18n.t('detail.calculator.expiredWarning')}`,
    );
  });

  it('shows calculating state when changing amount after 404, and clears expired state on subsequent 200', async () => {
    const detail = makeDetail();
    const user = userEvent.setup();
    let resolveSecond!: (resp: Response) => void;
    let callCount = 0;

    globalThis.fetch = vi.fn((url: string | URL | Request) => {
      if (String(url).includes('/simulate')) {
        callCount += 1;
        if (callCount === 1) {
          return Promise.resolve(new Response(null, { status: 404 }));
        }
        return new Promise<Response>((resolve) => {
          resolveSecond = resolve;
        });
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    }) as unknown as typeof fetch;

    render(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <NetProfitCalculator detail={detail} />
        </I18nextProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent(
        'Oportunidade encerrada',
      );
    });

    await user.click(screen.getByTestId('calculator-preset-5000'));
    expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('Calculando...');

    await waitFor(() => expect(callCount).toBe(2));
    resolveSecond(new Response(JSON.stringify(makeSimResponse(detail.id, 5000)), { status: 200 }));

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('VWAP Servidor');
    });
    expect(screen.getByTestId('calculator-status-card')).toHaveTextContent('OPERAÇÃO VIÁVEL');
    expect(screen.queryByRole('link', { name: i18n.t('detail.back') })).not.toBeInTheDocument();
  });

  it('shows offline estimate (not expired) on network TypeError', async () => {
    const detail = makeDetail();
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    render(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <NetProfitCalculator detail={detail} />
        </I18nextProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent(
        'Estimativa top-of-book (offline)',
      );
    });
    expect(screen.getByTestId('calculator-mode-badge')).not.toHaveTextContent(
      'Oportunidade encerrada',
    );
  });

  it('renders English expired and back strings when locale is en', async () => {
    setAppLocale('en');
    const detail = makeDetail();
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 404 }),
    ) as unknown as typeof fetch;

    render(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <NetProfitCalculator detail={detail} />
        </I18nextProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('Opportunity expired');
    });
    expect(screen.getByTestId('calculator-status-card')).toHaveTextContent(
      'This opportunity has expired in the market. Return to the dashboard for active opportunities.',
    );
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/');
  });

  it('keeps identical nested key sets between en.json and pt-BR.json', () => {
    const enKeys = collectKeys(en as Record<string, unknown>);
    const ptKeys = collectKeys(ptBR as Record<string, unknown>);
    expect(enKeys).toEqual(ptKeys);
  });
});
