import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpportunityDetailResponse } from '../../shared/api/types.js';
import i18n from '../../shared/i18n/index.js';
import { AuthProvider } from '../auth/AuthContext.js';
import { CompatibleNetworksCard } from './components/CompatibleNetworksCard.js';
import { DepthSpreadTable } from './components/DepthSpreadTable.js';
import { ExchangeActionCards } from './components/ExchangeActionCards.js';
import { NetProfitCalculator } from './components/NetProfitCalculator.js';
import { OrderBookPanel } from './components/OrderBookPanel.js';
import { OpportunityDetailPage } from './OpportunityDetailPage.js';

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
    estimatedFees: true,
    updatedAtMs: Date.now(),
    buyExchangeUrl: 'https://www.okx.com/trade-spot/ens-usdt',
    sellExchangeUrl: 'https://www.gate.io/trade/ENS_USDT',
    buyExchangeMeta: {
      exchange: 'okx',
      coin: 'ENS',
      takerFeeRate: 0.001,
      estimated: true,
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
    depth: [
      {
        notional: 1000,
        vwapBuy: 10,
        vwapSell: 10.5,
        effectiveSpread: 5,
        insufficientLiquidity: false,
        filledNotionalBuy: 1000,
        filledNotionalSell: 1000,
        bookExhaustedBuy: false,
        bookExhaustedSell: false,
      },
      {
        notional: 5000,
        vwapBuy: 10.1,
        vwapSell: 10.2,
        effectiveSpread: 0.99,
        insufficientLiquidity: true,
        filledNotionalBuy: 4000,
        filledNotionalSell: 5000,
        bookExhaustedBuy: true,
        bookExhaustedSell: false,
      },
    ],
    ...overrides,
  };
}

describe('OpportunityDetail components & page', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('updates NetProfitCalculator via input and presets and displays viable vs infeasible states', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 404 }),
    ) as unknown as typeof fetch;
    const detail = makeDetail();
    const user = userEvent.setup();

    const { rerender } = render(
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
    expect(screen.getByTestId('calculator-status-card')).toHaveTextContent(
      'Esta oportunidade já expirou no mercado. Volte ao painel para oportunidades ativas.',
    );
    expect(screen.getByTestId('calculator-status-card')).not.toHaveTextContent('OPERAÇÃO VIÁVEL');
    expect(screen.getByTestId('calculator-mode-badge')).not.toHaveTextContent(
      'Estimativa top-of-book (offline)',
    );

    await user.click(screen.getByTestId('calculator-preset-5000'));
    expect(screen.getByTestId('calculator-input')).toHaveValue(5000);
    expect(screen.getByTestId('calculator-net-usd')).toHaveTextContent('+$238.75');

    await user.clear(screen.getByTestId('calculator-input'));
    expect(screen.getByTestId('calculator-validation-hint')).toHaveTextContent(
      'Investimento mínimo: $10 USDT',
    );
    await user.type(screen.getByTestId('calculator-input'), '5');
    expect(screen.getByTestId('calculator-validation-hint')).toHaveTextContent(
      'Investimento mínimo: $10 USDT',
    );

    await user.clear(screen.getByTestId('calculator-input'));
    await user.type(screen.getByTestId('calculator-input'), '100');
    expect(screen.getByTestId('calculator-input')).toHaveValue(100);
    expect(screen.queryByTestId('calculator-validation-hint')).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <NetProfitCalculator
            detail={makeDetail({
              executable: false,
              infeasibleReason: 'NO_COMMON_NETWORK',
              sellBid: 9.8,
            })}
          />
        </I18nextProvider>
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('calculator-status-card')).toHaveTextContent(
        'Esta oportunidade já expirou no mercado. Volte ao painel para oportunidades ativas.',
      );
    });
    expect(screen.getByTestId('calculator-status-card')).not.toHaveTextContent('OPERAÇÃO VIÁVEL');
  });

  it('falls back to offline estimate on non-404 errors (e.g. 500) on initial amount', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 500 }),
    ) as unknown as typeof fetch;
    const detail = makeDetail();

    render(
      <I18nextProvider i18n={i18n}>
        <NetProfitCalculator detail={detail} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent(
        'Estimativa top-of-book (offline)',
      );
    });
    expect(screen.getByTestId('calculator-status-card')).toHaveTextContent(
      'Estimativa offline — confirme no livro de ofertas antes de executar.',
    );
    expect(screen.getByTestId('calculator-mode-badge')).not.toHaveTextContent(
      'Oportunidade encerrada',
    );
  });

  it('shows Calculando... without amber offline flash when changing preset while simulation is pending', async () => {
    const detail = makeDetail();
    const user = userEvent.setup();
    let resolveSecondSim!: (resp: Response) => void;
    let simCallCount = 0;

    globalThis.fetch = vi.fn((url: string | URL | Request) => {
      if (String(url).includes('/simulate')) {
        simCallCount += 1;
        if (simCallCount === 1) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                opportunityId: detail.id,
                investmentUsd: 1000,
                buyQty: 100,
                buyFeeUsd: 1,
                sellTotalUsd: 1050,
                sellFeeUsd: 1.05,
                withdrawFeeUsd: 1,
                grossProfitUsd: 50,
                netProfitUsd: 46.95,
                netProfitPct: 4.695,
                executable: true,
                infeasibleReason: null,
                estimatedFees: false,
              }),
              { status: 200 },
            ),
          );
        }
        return new Promise<Response>((resolve) => {
          resolveSecondSim = resolve;
        });
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    }) as unknown as typeof fetch;

    render(
      <I18nextProvider i18n={i18n}>
        <NetProfitCalculator detail={detail} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('VWAP Servidor');
    });

    await user.click(screen.getByTestId('calculator-preset-5000'));

    expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('Calculando...');
    expect(screen.getByTestId('calculator-mode-badge')).not.toHaveTextContent(
      'Estimativa top-of-book (offline)',
    );
    expect(screen.getByTestId('calculator-status-card')).toHaveTextContent('Calculando...');
    expect(screen.getByTestId('calculator-status-card')).not.toHaveTextContent(
      'Estimativa offline — confirme no livro de ofertas antes de executar.',
    );

    await waitFor(() => expect(simCallCount).toBe(2));
    expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('Calculando...');

    resolveSecondSim(
      new Response(
        JSON.stringify({
          opportunityId: detail.id,
          investmentUsd: 5000,
          buyQty: 500,
          buyFeeUsd: 5,
          sellTotalUsd: 5250,
          sellFeeUsd: 5.25,
          withdrawFeeUsd: 1,
          grossProfitUsd: 250,
          netProfitUsd: 238.75,
          netProfitPct: 4.775,
          executable: true,
          infeasibleReason: null,
          estimatedFees: false,
        }),
        { status: 200 },
      ),
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('VWAP Servidor');
    });
    expect(screen.getByTestId('calculator-status-card')).toHaveTextContent('OPERAÇÃO VIÁVEL');
  });

  it('switches NetProfitCalculator badge to server VWAP when simulateProfit resolves', async () => {
    const detail = makeDetail();
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('/simulate')) {
        return new Response(
          JSON.stringify({
            opportunityId: detail.id,
            investmentUsd: 1000,
            buyQty: 100,
            buyFeeUsd: 1,
            sellTotalUsd: 1050,
            sellFeeUsd: 1.05,
            withdrawFeeUsd: 1,
            grossProfitUsd: 50,
            netProfitUsd: 46.95,
            netProfitPct: 4.695,
            executable: true,
            infeasibleReason: null,
            estimatedFees: false,
          }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    render(
      <I18nextProvider i18n={i18n}>
        <NetProfitCalculator detail={detail} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('VWAP Servidor');
    });
    expect(screen.getByTestId('calculator-status-card')).toHaveTextContent('OPERAÇÃO VIÁVEL');
  });

  it('enforces && for viable status and rejects stale/mismatched server simulation responses', async () => {
    const detailA = makeDetail({ id: 'PAIR-A:okx:gateio' });
    const detailB = makeDetail({ id: 'PAIR-B:okx:gateio' });
    let resolveSim!: (resp: Response) => void;
    let simCallCount = 0;

    globalThis.fetch = vi.fn((url: string | URL | Request) => {
      if (String(url).includes('/simulate')) {
        simCallCount += 1;
        if (simCallCount === 1) {
          // Return executable: false with positive netProfitUsd -> must be INVIÁVEL (tests && not ||)
          return Promise.resolve(
            new Response(
              JSON.stringify({
                opportunityId: detailA.id,
                investmentUsd: 1000,
                buyQty: 100,
                buyFeeUsd: 1,
                sellTotalUsd: 1050,
                sellFeeUsd: 1.05,
                withdrawFeeUsd: 1,
                grossProfitUsd: 50,
                netProfitUsd: 46.95,
                netProfitPct: 4.695,
                executable: false,
                infeasibleReason: 'NO_COMMON_NETWORK',
                estimatedFees: false,
              }),
              { status: 200 },
            ),
          );
        }
        return new Promise<Response>((resolve) => {
          resolveSim = resolve;
        });
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    }) as unknown as typeof fetch;

    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <NetProfitCalculator key={detailA.id} detail={detailA} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('VWAP Servidor');
    });
    expect(screen.getByTestId('calculator-status-card')).toHaveTextContent('OPERAÇÃO INVIÁVEL');

    // Switch to detailB and resolve a response belonging to detailA -> must stay offline
    rerender(
      <I18nextProvider i18n={i18n}>
        <NetProfitCalculator key={detailB.id} detail={detailB} />
      </I18nextProvider>,
    );

    await waitFor(() => expect(simCallCount).toBe(2));
    resolveSim(
      new Response(
        JSON.stringify({
          opportunityId: detailA.id,
          investmentUsd: 1000,
          buyQty: 100,
          buyFeeUsd: 1,
          sellTotalUsd: 1050,
          sellFeeUsd: 1.05,
          withdrawFeeUsd: 1,
          grossProfitUsd: 50,
          netProfitUsd: 46.95,
          netProfitPct: 4.695,
          executable: true,
          infeasibleReason: null,
          estimatedFees: false,
        }),
        { status: 200 },
      ),
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent(
        'Estimativa top-of-book (offline)',
      );
    });
  });

  it('debounces simulateProfit requests by 250ms and cancels pending timer on rapid changes', async () => {
    vi.useFakeTimers();
    const detail = makeDetail();
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      void init;
      if (String(url).includes('/simulate')) {
        return new Response(
          JSON.stringify({
            opportunityId: detail.id,
            investmentUsd: 5000,
            buyQty: 500,
            buyFeeUsd: 5,
            sellTotalUsd: 5250,
            sellFeeUsd: 5.25,
            withdrawFeeUsd: 1,
            grossProfitUsd: 250,
            netProfitUsd: 238.75,
            netProfitPct: 4.775,
            executable: true,
            infeasibleReason: null,
            estimatedFees: false,
          }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(
      <I18nextProvider i18n={i18n}>
        <NetProfitCalculator detail={detail} />
      </I18nextProvider>,
    );

    // No immediate fetch and no offline flash on first render
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('Calculando...');
    expect(screen.getByTestId('calculator-mode-badge')).not.toHaveTextContent(
      'Estimativa top-of-book (offline)',
    );

    // Change preset before 250ms elapses
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      screen.getByTestId('calculator-preset-5000').click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(249);
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // At 250ms, only the latest request fires
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.body),
    );
    expect(body).toMatchObject({ opportunityId: detail.id, investmentUsd: 5000 });
  });

  it('keeps VWAP Servidor during silent updatedAtMs refresh without flashing Calculando or offline', async () => {
    const detail = makeDetail({ updatedAtMs: 1_000 });
    let resolveRefresh!: (resp: Response) => void;
    let simCallCount = 0;

    globalThis.fetch = vi.fn((url: string | URL | Request) => {
      if (String(url).includes('/simulate')) {
        simCallCount += 1;
        if (simCallCount === 1) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                opportunityId: detail.id,
                investmentUsd: 1000,
                buyQty: 100,
                buyFeeUsd: 1,
                sellTotalUsd: 1050,
                sellFeeUsd: 1.05,
                withdrawFeeUsd: 1,
                grossProfitUsd: 50,
                netProfitUsd: 46.95,
                netProfitPct: 4.695,
                executable: true,
                infeasibleReason: null,
                estimatedFees: false,
              }),
              { status: 200 },
            ),
          );
        }
        return new Promise<Response>((resolve) => {
          resolveRefresh = resolve;
        });
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    }) as unknown as typeof fetch;

    const { rerender } = render(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <NetProfitCalculator detail={detail} />
        </I18nextProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('VWAP Servidor');
    });

    rerender(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <NetProfitCalculator detail={{ ...detail, updatedAtMs: 6_000 }} />
        </I18nextProvider>
      </MemoryRouter>,
    );

    // Must remain VWAP Servidor both before and while refresh fetch is in flight
    expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('VWAP Servidor');
    expect(screen.getByTestId('calculator-mode-badge')).not.toHaveTextContent('Calculando...');
    await waitFor(() => expect(simCallCount).toBe(2));
    expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('VWAP Servidor');
    expect(screen.getByTestId('calculator-status-card')).toHaveTextContent('OPERAÇÃO VIÁVEL');

    resolveRefresh(
      new Response(
        JSON.stringify({
          opportunityId: detail.id,
          investmentUsd: 1000,
          buyQty: 100,
          buyFeeUsd: 1,
          sellTotalUsd: 1055,
          sellFeeUsd: 1.055,
          withdrawFeeUsd: 1,
          grossProfitUsd: 55,
          netProfitUsd: 51.945,
          netProfitPct: 5.1945,
          executable: true,
          infeasibleReason: null,
          estimatedFees: false,
        }),
        { status: 200 },
      ),
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-net-usd')).toHaveTextContent('+$51.95');
    });
    expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('VWAP Servidor');
  });

  it('preserves previous good server result on transient 500 during silent updatedAtMs refresh', async () => {
    const detail = makeDetail({ updatedAtMs: 1_000 });
    let simCallCount = 0;

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('/simulate')) {
        simCallCount += 1;
        if (simCallCount === 1) {
          return new Response(
            JSON.stringify({
              opportunityId: detail.id,
              investmentUsd: 1000,
              buyQty: 100,
              buyFeeUsd: 1,
              sellTotalUsd: 1050,
              sellFeeUsd: 1.05,
              withdrawFeeUsd: 1,
              grossProfitUsd: 50,
              netProfitUsd: 46.95,
              netProfitPct: 4.695,
              executable: true,
              infeasibleReason: null,
              estimatedFees: false,
            }),
            { status: 200 },
          );
        }
        return new Response(null, { status: 500 });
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
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('VWAP Servidor');
    });
    expect(screen.getByTestId('calculator-net-usd')).toHaveTextContent('+$46.95');

    rerender(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <NetProfitCalculator detail={{ ...detail, updatedAtMs: 6_000 }} />
        </I18nextProvider>
      </MemoryRouter>,
    );

    await waitFor(() => expect(simCallCount).toBe(2));
    // Give microtask queue time to process 500 response
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent('VWAP Servidor');
    expect(screen.getByTestId('calculator-net-usd')).toHaveTextContent('+$46.95');
    expect(screen.getByTestId('calculator-status-card')).toHaveTextContent('OPERAÇÃO VIÁVEL');
  });

  it('rejects malformed/NaN simulation responses into offline fallback', async () => {
    const detail = makeDetail();
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('/simulate')) {
        return new Response(
          JSON.stringify({
            opportunityId: detail.id,
            investmentUsd: 1000,
            buyQty: 100,
            buyFeeUsd: 1,
            sellTotalUsd: 1050,
            sellFeeUsd: 1.05,
            withdrawFeeUsd: 1,
            grossProfitUsd: 50,
            netProfitUsd: null, // serialized NaN / malformed
            netProfitPct: 4.695,
            executable: true,
            infeasibleReason: null,
            estimatedFees: false,
          }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    render(
      <I18nextProvider i18n={i18n}>
        <NetProfitCalculator detail={detail} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calculator-mode-badge')).toHaveTextContent(
        'Estimativa top-of-book (offline)',
      );
    });
    expect(screen.getByTestId('calculator-status-card')).toHaveTextContent(
      'Estimativa offline — confirme no livro de ofertas antes de executar.',
    );
  });

  it('renders CompatibleNetworksCard, ExchangeActionCards with external links, OrderBookPanel, and DepthSpreadTable', () => {
    const detail = makeDetail();
    render(
      <I18nextProvider i18n={i18n}>
        <CompatibleNetworksCard
          coin="ENS"
          compatibleNetworks={detail.compatibleNetworks}
          recommendedNetwork={detail.recommendedNetwork}
          infeasibleReason={detail.infeasibleReason}
          buyExchangeMeta={detail.buyExchangeMeta}
        />
        <ExchangeActionCards detail={detail} />
        <OrderBookPanel
          buyAsks={[[10.1, 40]]}
          sellBids={[[10, 50]]}
          buyExchangeLabel="OKX"
          sellExchangeLabel="Gate.io"
        />
        <DepthSpreadTable
          depth={[
            ...detail.depth!,
            {
              notional: 10000,
              vwapBuy: 10.2,
              vwapSell: 10.3,
              effectiveSpread: 0.98,
              insufficientLiquidity: false,
              filledNotionalBuy: 9000,
              filledNotionalSell: 10000,
              bookExhaustedBuy: true,
              bookExhaustedSell: false,
            },
          ]}
        />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('open-buy-exchange')).toHaveAttribute('target', '_blank');
    expect(screen.getByTestId('open-buy-exchange')).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByTestId('open-sell-exchange')).toHaveAttribute(
      'href',
      detail.sellExchangeUrl,
    );
    expect(screen.getByText('RECOMENDADA')).toBeInTheDocument();
    expect(screen.getByText('Liquidez suficiente')).toBeInTheDocument();
    const exhaustedCells = screen.getAllByText('Book truncado pela exchange');
    expect(exhaustedCells.length).toBe(2);
    for (const cell of exhaustedCells) {
      expect(cell).toHaveClass('text-[var(--accent-amber)]');
    }
    const buyLegHeader = screen.getByText(/PERNA COMPRA · ASKS EM OKX/i);
    const sellLegHeader = screen.getByText(/PERNA VENDA · BIDS EM Gate\.io/i);
    expect(buyLegHeader).toBeInTheDocument();
    expect(sellLegHeader).toBeInTheDocument();
    expect(within(buyLegHeader.parentElement!).getByText('$10.1000')).toBeInTheDocument();
    expect(within(sellLegHeader.parentElement!).getByText('$10.0000')).toBeInTheDocument();
  });

  it('renders infeasible hero badge, execution warning, and preserves green/red CTA buttons when executable is false', async () => {
    const detail = makeDetail({
      executable: false,
      infeasibleReason: 'NO_COMMON_NETWORK',
      compatibleNetworks: [],
      recommendedNetwork: null,
      netSpreadPct: -0.5,
      netProfitUsd: -5,
    });
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            accessToken: 'jwt',
            user: { id: 'u1', email: 'a@b.com', name: 'Tester', role: 'USER' },
          }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/users/me/preferences')) {
        return new Response(
          JSON.stringify({ theme: 'dark', locale: 'pt-BR', disabledRoutes: [], favoritePairs: [] }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/arbitrage/')) {
        return new Response(JSON.stringify(detail), { status: 200 });
      }
      if (s.includes('/v1/book')) {
        return new Response(
          JSON.stringify({
            exchange: 'okx',
            pair: 'ENS-USDT',
            bids: [[10, 10]],
            asks: [[10.1, 10]],
            availableBuy: 10,
            availableSell: 10,
            fetchedAtMs: Date.now(),
          }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/health/exchanges')) {
        return new Response(JSON.stringify({ generatedAtMs: Date.now(), exchanges: [] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <MemoryRouter initialEntries={['/opportunities/ENS-USDT%3Aokx%3Agateio']}>
              <Routes>
                <Route path="/opportunities/:id" element={<OpportunityDetailPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('infeasible-badge')).toHaveTextContent('INVIÁVEL');
    });
    expect(screen.getByTestId('execution-warning')).toBeInTheDocument();
    expect(screen.getByTestId('open-buy-exchange')).toHaveClass('bg-emerald-600');
    expect(screen.getByTestId('open-sell-exchange')).toHaveClass('bg-rose-600');
  });

  it('renders OpportunityDetailPage with estimated fees banner from API', async () => {
    const detail = makeDetail();
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            accessToken: 'jwt',
            user: { id: 'u1', email: 'a@b.com', name: 'Tester', role: 'USER' },
          }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/users/me/preferences')) {
        return new Response(
          JSON.stringify({ theme: 'dark', locale: 'pt-BR', disabledRoutes: [], favoritePairs: [] }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/arbitrage/')) {
        return new Response(JSON.stringify(detail), { status: 200 });
      }
      if (s.includes('/v1/book')) {
        return new Response(
          JSON.stringify({
            exchange: 'okx',
            pair: 'ENS-USDT',
            bids: [[10, 10]],
            asks: [[10.1, 10]],
            availableBuy: 10,
            availableSell: 10,
            fetchedAtMs: Date.now(),
          }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/health/exchanges')) {
        return new Response(JSON.stringify({ generatedAtMs: Date.now(), exchanges: [] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <MemoryRouter initialEntries={['/opportunities/ENS-USDT%3Aokx%3Agateio']}>
              <Routes>
                <Route path="/opportunities/:id" element={<OpportunityDetailPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('estimated-fees-banner')).toBeInTheDocument();
    });
    expect(screen.getByTestId('open-buy-exchange')).toBeInTheDocument();
  });
});
