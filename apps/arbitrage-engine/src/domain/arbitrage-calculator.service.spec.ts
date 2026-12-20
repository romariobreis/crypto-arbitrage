import { describe, expect, it } from 'vitest';
import { type ExchangeMetadataSnapshot, type NormalizedTickEvent } from '@arb/contracts';
import { ArbitrageCalculatorService } from './arbitrage-calculator.service.js';
import { RouteEvaluatorService } from './route-evaluator.service.js';

function makeTick(
  exchange: NormalizedTickEvent['exchange'],
  bid: number,
  ask: number,
  timestampMs = 1_700_000_000_000,
): NormalizedTickEvent {
  return {
    exchange,
    pair: 'ENS-USDT',
    bid,
    ask,
    bidQty: 100,
    askQty: 100,
    volume24hUsd: 500_000,
    source: 'ws_direct',
    timestampMs,
  };
}

function makeMeta(
  exchange: ExchangeMetadataSnapshot['exchange'],
  networks: ExchangeMetadataSnapshot['networks'],
  takerFeeRate = 0.001,
  estimated = false,
): ExchangeMetadataSnapshot {
  return {
    exchange,
    coin: 'ENS',
    takerFeeRate,
    estimated,
    networks,
    updatedAtMs: 1_700_000_000_000,
  };
}

describe('RouteEvaluatorService & ArbitrageCalculatorService', () => {
  const nowMs = 1_700_000_010_000;
  const evaluator = new RouteEvaluatorService();
  const calculator = new ArbitrageCalculatorService({
    referenceNotionalUsd: 1000,
    defaultTakerRate: 0.001,
    defaultWithdrawalUsd: 5.0,
  });

  it('discards stale (>30s), invalid (<=0), and corrupted (bid >= ask) ticks at exact boundaries', () => {
    const ticks: NormalizedTickEvent[] = [
      makeTick('binance', 10.0, 10.05, nowMs - 30_001), // stale (>30s)
      makeTick('okx', 10.0, 10.05, nowMs - 30_000), // exact 30s boundary -> valid
      makeTick('bybit', 10.6, 10.5, nowMs - 1_000), // corrupted bid > ask
      makeTick('kraken', 10.5, 10.5, nowMs - 1_000), // corrupted bid === ask
      makeTick('gateio', 10.5, 10.6, nowMs - 1_000), // valid
    ];

    const candidates = evaluator.evaluate('ENS-USDT', ticks, nowMs);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.buyTick.exchange).toBe('okx');
    expect(candidates[0]?.sellTick.exchange).toBe('gateio');
  });

  it('filters out routes below 0.1% gross spread and outliers > 50%', () => {
    const ticks: NormalizedTickEvent[] = [
      makeTick('okx', 10.0, 10.01, nowMs - 500),
      makeTick('bybit', 10.015, 10.02, nowMs - 500), // ~0.05% < 0.1%
      makeTick('gateio', 16.0, 16.1, nowMs - 500), // ~59.8% > 50% outlier
    ];

    const candidates = evaluator.evaluate('ENS-USDT', ticks, nowMs);
    expect(candidates).toHaveLength(0);
  });

  it('calculates exact net profit and selects cheapest active common network', () => {
    const buyTick = makeTick('okx', 9.95, 10.0, nowMs);
    const sellTick = makeTick('gateio', 10.5, 10.55, nowMs);

    const buyMeta = makeMeta('okx', [
      {
        network: 'ERC20',
        rawNetwork: 'ETH',
        depositEnabled: true,
        withdrawEnabled: true,
        withdrawFee: 1.0, // $10.00
        minWithdraw: 0.1,
        confirmations: 12,
      },
      {
        network: 'ARBITRUM',
        rawNetwork: 'ARB1',
        depositEnabled: true,
        withdrawEnabled: true,
        withdrawFee: 0.1, // $1.00 (cheapest)
        minWithdraw: 0.05,
        confirmations: 2,
      },
    ]);

    const sellMeta = makeMeta('gateio', [
      {
        network: 'ERC20',
        rawNetwork: 'ETH',
        depositEnabled: true,
        withdrawEnabled: true,
        withdrawFee: 1.5,
        minWithdraw: 0.1,
        confirmations: 12,
      },
      {
        network: 'ARBITRUM',
        rawNetwork: 'ARBITRUM',
        depositEnabled: true,
        withdrawEnabled: true,
        withdrawFee: 0.2,
        minWithdraw: 0.05,
        confirmations: 2,
      },
    ]);

    const opp = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick,
      sellTick,
      buyMeta,
      sellMeta,
      updatedAtMs: nowMs,
    });

    // gross = (10.5 - 10.0) / 10.0 * 100 = 5% -> $50.00 on $1000
    // takerBuy = 1000 * 0.001 = $1.00
    // takerSell = (1000 * 1.05) * 0.001 = $1.05
    // withdraw = 0.1 * 10.0 = $1.00
    // netProfit = 50 - 1.0 - 1.05 - 1.0 = 46.95 -> 4.695%
    expect(opp.executable).toBe(true);
    expect(opp.infeasibleReason).toBeNull();
    expect(opp.recommendedNetwork).toBe('ARBITRUM');
    expect(opp.compatibleNetworks).toEqual(['ARBITRUM', 'ERC20']);
    expect(opp.grossSpreadPct).toBeCloseTo(5.0, 4);
    expect(opp.netProfitUsd).toBeCloseTo(46.95, 4);
    expect(opp.netSpreadPct).toBeCloseTo(4.695, 4);
    expect(opp.estimatedFees).toBe(false);
  });

  it('classifies NO_COMMON_NETWORK, WITHDRAW_SUSPENDED, and DEPOSIT_SUSPENDED', () => {
    const buyTick = makeTick('okx', 9.95, 10.0, nowMs);
    const sellTick = makeTick('gateio', 10.5, 10.55, nowMs);

    const noCommon = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick,
      sellTick,
      buyMeta: makeMeta('okx', [
        {
          network: 'SOL',
          rawNetwork: 'SOL',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.01,
          minWithdraw: 0.01,
          confirmations: 1,
        },
      ]),
      sellMeta: makeMeta('gateio', [
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.5,
          minWithdraw: 0.1,
          confirmations: 12,
        },
      ]),
      updatedAtMs: nowMs,
    });
    expect(noCommon.executable).toBe(false);
    expect(noCommon.infeasibleReason).toBe('NO_COMMON_NETWORK');

    const withdrawSuspended = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick,
      sellTick,
      buyMeta: makeMeta('okx', [
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: true,
          withdrawEnabled: false,
          withdrawFee: 0.5,
          minWithdraw: 0.1,
          confirmations: 12,
        },
      ]),
      sellMeta: makeMeta('gateio', [
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.5,
          minWithdraw: 0.1,
          confirmations: 12,
        },
      ]),
      updatedAtMs: nowMs,
    });
    expect(withdrawSuspended.executable).toBe(false);
    expect(withdrawSuspended.infeasibleReason).toBe('WITHDRAW_SUSPENDED');

    const depositSuspended = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick,
      sellTick,
      buyMeta: makeMeta('okx', [
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.5,
          minWithdraw: 0.1,
          confirmations: 12,
        },
      ]),
      sellMeta: makeMeta('gateio', [
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: false,
          withdrawEnabled: true,
          withdrawFee: 0.5,
          minWithdraw: 0.1,
          confirmations: 12,
        },
      ]),
      updatedAtMs: nowMs,
    });
    expect(depositSuspended.executable).toBe(false);
    expect(depositSuspended.infeasibleReason).toBe('DEPOSIT_SUSPENDED');
  });

  it('marks estimatedFees=true and uses fallback withdrawal cost when metadata is missing', () => {
    const opp = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta: null,
      sellMeta: null,
      updatedAtMs: nowMs,
    });

    expect(opp.estimatedFees).toBe(true);
    expect(opp.executable).toBe(false);
    expect(opp.infeasibleReason).toBe('NO_COMMON_NETWORK');
    // gross $50 - buyFee $1.00 - sellFee $1.05 - defaultWithdraw $5.00 = $42.95
    expect(opp.netProfitUsd).toBeCloseTo(42.95, 4);
  });

  it('does not set estimatedFees when only sell exchange has a missing withdraw fee', () => {
    const buyMeta: ExchangeMetadataSnapshot = {
      ...makeMeta('okx', [
        {
          network: 'ARBITRUM',
          rawNetwork: 'ARB1',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.1,
          minWithdraw: 0.05,
          confirmations: 2,
          withdrawFeeEstimated: false,
        },
      ]),
      takerFeeEstimated: false,
      estimated: false,
    };
    const sellMeta: ExchangeMetadataSnapshot = {
      ...makeMeta(
        'gateio',
        [
          {
            network: 'ARBITRUM',
            rawNetwork: 'ARBITRUM',
            depositEnabled: true,
            withdrawEnabled: true,
            withdrawFee: 0,
            minWithdraw: 0.05,
            confirmations: 2,
            withdrawFeeEstimated: true,
          },
        ],
        0.001,
        true,
      ),
      takerFeeEstimated: false,
    };

    const opp = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta,
      sellMeta,
      updatedAtMs: nowMs,
    });

    expect(opp.executable).toBe(true);
    expect(opp.recommendedNetwork).toBe('ARBITRUM');
    expect(opp.estimatedFees).toBe(false);
  });

  it('does not set estimatedFees when buy exchange has missing withdraw fee only on an unused network', () => {
    const buyMeta: ExchangeMetadataSnapshot = {
      ...makeMeta(
        'okx',
        [
          {
            network: 'ARBITRUM',
            rawNetwork: 'ARB1',
            depositEnabled: true,
            withdrawEnabled: true,
            withdrawFee: 0.1,
            minWithdraw: 0.05,
            confirmations: 2,
            withdrawFeeEstimated: false,
          },
          {
            network: 'ERC20',
            rawNetwork: 'ETH',
            depositEnabled: true,
            withdrawEnabled: true,
            withdrawFee: 0,
            minWithdraw: 0.1,
            confirmations: 12,
            withdrawFeeEstimated: true,
          },
        ],
        0.001,
        true,
      ),
      takerFeeEstimated: false,
    };
    const sellMeta: ExchangeMetadataSnapshot = {
      ...makeMeta('gateio', [
        {
          network: 'ARBITRUM',
          rawNetwork: 'ARBITRUM',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.2,
          minWithdraw: 0.05,
          confirmations: 2,
          withdrawFeeEstimated: false,
        },
      ]),
      takerFeeEstimated: false,
      estimated: false,
    };

    const opp = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta,
      sellMeta,
      updatedAtMs: nowMs,
    });

    expect(opp.executable).toBe(true);
    expect(opp.recommendedNetwork).toBe('ARBITRUM');
    expect(opp.estimatedFees).toBe(false);
  });

  it('sets estimatedFees when buy exchange has withdrawFeeEstimated: true on the recommended network', () => {
    const buyMeta: ExchangeMetadataSnapshot = {
      ...makeMeta(
        'okx',
        [
          {
            network: 'ARBITRUM',
            rawNetwork: 'ARB1',
            depositEnabled: true,
            withdrawEnabled: true,
            withdrawFee: 0,
            minWithdraw: 0.05,
            confirmations: 2,
            withdrawFeeEstimated: true,
          },
        ],
        0.001,
        true,
      ),
      takerFeeEstimated: false,
    };
    const sellMeta: ExchangeMetadataSnapshot = {
      ...makeMeta('gateio', [
        {
          network: 'ARBITRUM',
          rawNetwork: 'ARBITRUM',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.2,
          minWithdraw: 0.05,
          confirmations: 2,
          withdrawFeeEstimated: false,
        },
      ]),
      takerFeeEstimated: false,
      estimated: false,
    };

    const opp = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta,
      sellMeta,
      updatedAtMs: nowMs,
    });

    expect(opp.executable).toBe(true);
    expect(opp.recommendedNetwork).toBe('ARBITRUM');
    expect(opp.estimatedFees).toBe(true);
  });

  it('sets estimatedFees when takerFeeEstimated is true on buy leg only', () => {
    const net = {
      network: 'ARBITRUM',
      rawNetwork: 'ARBITRUM',
      depositEnabled: true,
      withdrawEnabled: true,
      withdrawFee: 0.1,
      minWithdraw: 0.05,
      confirmations: 2,
      withdrawFeeEstimated: false,
    };
    const opp = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta: { ...makeMeta('okx', [net], 0.001, true), takerFeeEstimated: true },
      sellMeta: { ...makeMeta('gateio', [net], 0.001, false), takerFeeEstimated: false },
      updatedAtMs: nowMs,
    });

    expect(opp.estimatedFees).toBe(true);
  });

  it('sets estimatedFees when takerFeeEstimated is true on sell leg only', () => {
    const net = {
      network: 'ARBITRUM',
      rawNetwork: 'ARBITRUM',
      depositEnabled: true,
      withdrawEnabled: true,
      withdrawFee: 0.1,
      minWithdraw: 0.05,
      confirmations: 2,
      withdrawFeeEstimated: false,
    };
    const opp = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta: { ...makeMeta('okx', [net], 0.001, false), takerFeeEstimated: false },
      sellMeta: { ...makeMeta('gateio', [net], 0.001, true), takerFeeEstimated: true },
      updatedAtMs: nowMs,
    });

    expect(opp.estimatedFees).toBe(true);
  });

  it('falls back to legacy estimated flag when granular fields are undefined', () => {
    const net = {
      network: 'ARBITRUM',
      rawNetwork: 'ARBITRUM',
      depositEnabled: true,
      withdrawEnabled: true,
      withdrawFee: 0.1,
      minWithdraw: 0.05,
      confirmations: 2,
    };
    const oppTrue = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta: makeMeta('okx', [net], 0.001, true),
      sellMeta: makeMeta('gateio', [net], 0.001, false),
      updatedAtMs: nowMs,
    });
    const oppFalse = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta: makeMeta('okx', [net], 0.001, false),
      sellMeta: makeMeta('gateio', [net], 0.001, false),
      updatedAtMs: nowMs,
    });

    expect(oppTrue.estimatedFees).toBe(true);
    expect(oppFalse.estimatedFees).toBe(false);
  });

  it('marks estimatedFees=true when only buyMeta or only sellMeta is null', () => {
    const net = {
      network: 'ARBITRUM',
      rawNetwork: 'ARBITRUM',
      depositEnabled: true,
      withdrawEnabled: true,
      withdrawFee: 0.1,
      minWithdraw: 0.05,
      confirmations: 2,
      withdrawFeeEstimated: false,
    };
    const meta = { ...makeMeta('okx', [net], 0.001, false), takerFeeEstimated: false };

    const nullBuy = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta: null,
      sellMeta: { ...meta, exchange: 'gateio' },
      updatedAtMs: nowMs,
    });
    const nullSell = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta: meta,
      sellMeta: null,
      updatedAtMs: nowMs,
    });

    expect(nullBuy.estimatedFees).toBe(true);
    expect(nullSell.estimatedFees).toBe(true);
  });

  it('keeps netProfitUsd unchanged regardless of withdrawFeeEstimated flag', () => {
    const baseNet = {
      network: 'ARBITRUM',
      rawNetwork: 'ARBITRUM',
      depositEnabled: true,
      withdrawEnabled: true,
      withdrawFee: 0.2,
      minWithdraw: 0.05,
      confirmations: 2,
    };
    const oppConfirmed = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta: {
        ...makeMeta('okx', [{ ...baseNet, withdrawFeeEstimated: false }], 0.001, false),
        takerFeeEstimated: false,
      },
      sellMeta: {
        ...makeMeta('gateio', [{ ...baseNet, withdrawFeeEstimated: false }], 0.001, false),
        takerFeeEstimated: false,
      },
      updatedAtMs: nowMs,
    });
    const oppEstimated = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta: {
        ...makeMeta('okx', [{ ...baseNet, withdrawFeeEstimated: true }], 0.001, true),
        takerFeeEstimated: false,
      },
      sellMeta: {
        ...makeMeta('gateio', [{ ...baseNet, withdrawFeeEstimated: false }], 0.001, false),
        takerFeeEstimated: false,
      },
      updatedAtMs: nowMs,
    });

    expect(oppConfirmed.estimatedFees).toBe(false);
    expect(oppEstimated.estimatedFees).toBe(true);
    expect(oppEstimated.netProfitUsd).toBeCloseTo(oppConfirmed.netProfitUsd, 6);
  });

  it('does not flag estimatedFees when an estimated common network is not the recommended one', () => {
    const buyMeta: ExchangeMetadataSnapshot = {
      ...makeMeta(
        'okx',
        [
          {
            network: 'ARBITRUM',
            rawNetwork: 'ARB1',
            depositEnabled: true,
            withdrawEnabled: true,
            withdrawFee: 0.1,
            minWithdraw: 0.05,
            confirmations: 2,
            withdrawFeeEstimated: false,
          },
          {
            network: 'ERC20',
            rawNetwork: 'ETH',
            depositEnabled: true,
            withdrawEnabled: true,
            withdrawFee: 1.0,
            minWithdraw: 0.1,
            confirmations: 12,
            withdrawFeeEstimated: true,
          },
        ],
        0.001,
        true,
      ),
      takerFeeEstimated: false,
    };
    const sellMeta: ExchangeMetadataSnapshot = {
      ...makeMeta('gateio', [
        {
          network: 'ARBITRUM',
          rawNetwork: 'ARBITRUM',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.2,
          minWithdraw: 0.05,
          confirmations: 2,
          withdrawFeeEstimated: false,
        },
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 1.0,
          minWithdraw: 0.1,
          confirmations: 12,
          withdrawFeeEstimated: false,
        },
      ]),
      takerFeeEstimated: false,
      estimated: false,
    };

    const opp = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta,
      sellMeta,
      updatedAtMs: nowMs,
    });

    expect(opp.executable).toBe(true);
    expect(opp.recommendedNetwork).toBe('ARBITRUM');
    expect(opp.compatibleNetworks).toEqual(['ARBITRUM', 'ERC20']);
    expect(opp.estimatedFees).toBe(false);
  });

  it('deprioritizes estimated-zero fee networks when a non-estimated common network exists', () => {
    const buyMeta: ExchangeMetadataSnapshot = {
      ...makeMeta(
        'okx',
        [
          {
            network: 'ERC20',
            rawNetwork: 'ETH',
            depositEnabled: true,
            withdrawEnabled: true,
            withdrawFee: 0,
            minWithdraw: 0.1,
            confirmations: 12,
            withdrawFeeEstimated: true,
          },
          {
            network: 'ARBITRUM',
            rawNetwork: 'ARB1',
            depositEnabled: true,
            withdrawEnabled: true,
            withdrawFee: 0.1,
            minWithdraw: 0.05,
            confirmations: 2,
            withdrawFeeEstimated: false,
          },
        ],
        0.001,
        true,
      ),
      takerFeeEstimated: false,
    };
    const sellMeta: ExchangeMetadataSnapshot = {
      ...makeMeta('gateio', [
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 1.0,
          minWithdraw: 0.1,
          confirmations: 12,
          withdrawFeeEstimated: false,
        },
        {
          network: 'ARBITRUM',
          rawNetwork: 'ARBITRUM',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.2,
          minWithdraw: 0.05,
          confirmations: 2,
          withdrawFeeEstimated: false,
        },
      ]),
      takerFeeEstimated: false,
      estimated: false,
    };

    const opp = calculator.calculate({
      pair: 'ENS-USDT',
      buyTick: makeTick('okx', 9.95, 10.0, nowMs),
      sellTick: makeTick('gateio', 10.5, 10.55, nowMs),
      buyMeta,
      sellMeta,
      updatedAtMs: nowMs,
    });

    expect(opp.executable).toBe(true);
    expect(opp.recommendedNetwork).toBe('ARBITRUM');
    expect(opp.compatibleNetworks).toEqual(['ARBITRUM', 'ERC20']);
    expect(opp.estimatedFees).toBe(false);
  });
});
