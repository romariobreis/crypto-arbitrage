import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { type OpportunityEvent } from '@arb/contracts';
import { SimulateProfitUseCase } from '../application/simulate-profit.use-case.js';
import { type OpportunityCachePort } from '../domain/ports/arbitrage-ports.js';

function makeOpp(overrides: Partial<OpportunityEvent> = {}): OpportunityEvent {
  return {
    id: 'ENS-USDT:okx:gateio',
    pair: 'ENS-USDT',
    buyExchange: 'okx',
    sellExchange: 'gateio',
    buyAsk: 10.0,
    sellBid: 10.5,
    grossSpreadPct: 5.0,
    netSpreadPct: 4.7,
    netProfitUsd: 47.0,
    referenceNotionalUsd: 1000,
    liquidityBuyUsd: 500_000,
    liquiditySellUsd: 900_000,
    executable: true,
    infeasibleReason: null,
    recommendedNetwork: 'ARBITRUM',
    compatibleNetworks: ['ARBITRUM', 'ERC20'],
    estimatedFees: false,
    updatedAtMs: 1_700_000_000_000,
    ...overrides,
  };
}

describe('SimulateProfitUseCase', () => {
  it('simulates exact profit breakdown using exchange metadata', async () => {
    const cache: OpportunityCachePort = {
      listOpportunities: vi.fn(),
      getOpportunityById: vi.fn().mockResolvedValue(makeOpp()),
      getCoinMetadata: vi.fn().mockResolvedValue({
        exchange: 'okx',
        coin: 'ENS',
        takerFeeRate: 0.001,
        estimated: false,
        networks: [
          {
            network: 'ARBITRUM',
            rawNetwork: 'ARB1',
            depositEnabled: true,
            withdrawEnabled: true,
            withdrawFee: 0.1, // 0.1 ENS * $10 = $1.00
            minWithdraw: 0.01,
            confirmations: 2,
          },
        ],
        updatedAtMs: 1_700_000_000_000,
      }),
    };

    const useCase = new SimulateProfitUseCase(cache);
    const result = await useCase.execute({
      opportunityId: 'ENS-USDT:okx:gateio',
      investmentUsd: 5000,
    });

    // buyQty = 5000 / 10 = 500 ENS
    // buyFee = 5000 * 0.001 = $5.00
    // sellTotal = 500 * 10.5 = $5250
    // sellFee = 5250 * 0.001 = $5.25
    // withdrawFee = 0.1 * 10 = $1.00
    // gross = 250, net = 250 - 5 - 5.25 - 1 = 238.75 (4.775%)
    expect(result.buyQty).toBeCloseTo(500, 4);
    expect(result.buyFeeUsd).toBeCloseTo(5.0, 4);
    expect(result.sellTotalUsd).toBeCloseTo(5250, 4);
    expect(result.sellFeeUsd).toBeCloseTo(5.25, 4);
    expect(result.withdrawFeeUsd).toBeCloseTo(1.0, 4);
    expect(result.grossProfitUsd).toBeCloseTo(250, 4);
    expect(result.netProfitUsd).toBeCloseTo(238.75, 4);
    expect(result.netProfitPct).toBeCloseTo(4.775, 4);
    expect(result.executable).toBe(true);
  });

  it('throws NotFoundException when opportunity is absent', async () => {
    const cache: OpportunityCachePort = {
      listOpportunities: vi.fn(),
      getOpportunityById: vi.fn().mockResolvedValue(null),
      getCoinMetadata: vi.fn(),
    };

    const useCase = new SimulateProfitUseCase(cache);
    await expect(
      useCase.execute({ opportunityId: 'MISSING', investmentUsd: 1000 }),
    ).rejects.toThrow(NotFoundException);
  });

  it('falls back to default fees when metadata is absent', async () => {
    const cache: OpportunityCachePort = {
      listOpportunities: vi.fn(),
      getOpportunityById: vi
        .fn()
        .mockResolvedValue(makeOpp({ recommendedNetwork: null, estimatedFees: true })),
      getCoinMetadata: vi.fn().mockResolvedValue(null),
    };

    const useCase = new SimulateProfitUseCase(cache);
    const result = await useCase.execute({
      opportunityId: 'ENS-USDT:okx:gateio',
      investmentUsd: 1000,
    });

    expect(result.withdrawFeeUsd).toBe(5.0);
    expect(result.estimatedFees).toBe(true);
  });
});
