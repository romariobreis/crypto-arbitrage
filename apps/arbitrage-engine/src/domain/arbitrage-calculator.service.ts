import {
  type ExchangeMetadataSnapshot,
  type InfeasibleReason,
  type NetworkMetadata,
  type NormalizedTickEvent,
  type OpportunityEvent,
} from '@arb/contracts';

export interface ArbitrageCalculatorConfig {
  referenceNotionalUsd: number;
  defaultTakerRate: number;
  defaultWithdrawalUsd: number;
}

export interface ArbitrageCalculationInput {
  pair: string;
  buyTick: NormalizedTickEvent;
  sellTick: NormalizedTickEvent;
  buyMeta: ExchangeMetadataSnapshot | null;
  sellMeta: ExchangeMetadataSnapshot | null;
  updatedAtMs: number;
}

interface NetworkEvaluation {
  executable: boolean;
  infeasibleReason: InfeasibleReason | null;
  recommendedNetwork: string | null;
  recommendedBuyNetwork: NetworkMetadata | null;
  compatibleNetworks: string[];
  withdrawFeeUsd: number | null;
}

function isTakerEstimated(meta: ExchangeMetadataSnapshot | null): boolean {
  return meta === null ? true : (meta.takerFeeEstimated ?? meta.estimated);
}

function isWithdrawEstimated(
  net: NetworkMetadata | null,
  meta: ExchangeMetadataSnapshot | null,
): boolean {
  if (net === null) {
    return true;
  }
  return (
    net.withdrawFeeEstimated ??
    (meta?.takerFeeEstimated === undefined ? (meta?.estimated ?? true) : false)
  );
}

export class ArbitrageCalculatorService {
  constructor(private readonly config: ArbitrageCalculatorConfig) {}

  calculate(input: ArbitrageCalculationInput): OpportunityEvent {
    const { pair, buyTick, sellTick, buyMeta, sellMeta, updatedAtMs } = input;
    const notional = this.config.referenceNotionalUsd;
    const grossSpreadPct = ((sellTick.bid - buyTick.ask) / buyTick.ask) * 100;
    const grossProfitUsd = notional * (grossSpreadPct / 100);

    const buyTakerRate = buyMeta ? buyMeta.takerFeeRate : this.config.defaultTakerRate;
    const sellTakerRate = sellMeta ? sellMeta.takerFeeRate : this.config.defaultTakerRate;

    const takerBuyFeeUsd = notional * buyTakerRate;
    const takerSellFeeUsd = notional * (1 + grossSpreadPct / 100) * sellTakerRate;

    const networkEval = this.evaluateNetworks(buyTick.ask, buyMeta, sellMeta);
    const withdrawFeeUsd = networkEval.withdrawFeeUsd ?? this.config.defaultWithdrawalUsd;

    const netProfitUsd = grossProfitUsd - takerBuyFeeUsd - takerSellFeeUsd - withdrawFeeUsd;
    const netSpreadPct = (netProfitUsd / notional) * 100;

    const estimatedFees =
      isTakerEstimated(buyMeta) ||
      isTakerEstimated(sellMeta) ||
      isWithdrawEstimated(networkEval.recommendedBuyNetwork, buyMeta);

    return {
      id: `${pair}:${buyTick.exchange}:${sellTick.exchange}`,
      pair,
      buyExchange: buyTick.exchange,
      sellExchange: sellTick.exchange,
      buyAsk: buyTick.ask,
      sellBid: sellTick.bid,
      grossSpreadPct,
      netSpreadPct,
      netProfitUsd,
      referenceNotionalUsd: notional,
      liquidityBuyUsd: buyTick.volume24hUsd,
      liquiditySellUsd: sellTick.volume24hUsd,
      executable: networkEval.executable,
      infeasibleReason: networkEval.infeasibleReason,
      recommendedNetwork: networkEval.recommendedNetwork,
      compatibleNetworks: networkEval.compatibleNetworks,
      estimatedFees,
      updatedAtMs,
    };
  }

  private evaluateNetworks(
    buyAsk: number,
    buyMeta: ExchangeMetadataSnapshot | null,
    sellMeta: ExchangeMetadataSnapshot | null,
  ): NetworkEvaluation {
    if (!buyMeta || !sellMeta) {
      return {
        executable: false,
        infeasibleReason: 'NO_COMMON_NETWORK',
        recommendedNetwork: null,
        recommendedBuyNetwork: null,
        compatibleNetworks: [],
        withdrawFeeUsd: null,
      };
    }

    const sellMap = new Map<string, NetworkMetadata>();
    for (const net of sellMeta.networks) {
      sellMap.set(net.network, net);
    }

    const commonPairs: Array<{ buy: NetworkMetadata; sell: NetworkMetadata }> = [];
    for (const buyNet of buyMeta.networks) {
      const sellNet = sellMap.get(buyNet.network);
      if (sellNet) {
        commonPairs.push({ buy: buyNet, sell: sellNet });
      }
    }

    if (commonPairs.length === 0) {
      return {
        executable: false,
        infeasibleReason: 'NO_COMMON_NETWORK',
        recommendedNetwork: null,
        recommendedBuyNetwork: null,
        compatibleNetworks: [],
        withdrawFeeUsd: null,
      };
    }

    const buyWithdrawEnabled = commonPairs.filter((p) => p.buy.withdrawEnabled);
    if (buyWithdrawEnabled.length === 0) {
      return {
        executable: false,
        infeasibleReason: 'WITHDRAW_SUSPENDED',
        recommendedNetwork: null,
        recommendedBuyNetwork: null,
        compatibleNetworks: [],
        withdrawFeeUsd: null,
      };
    }

    const active = buyWithdrawEnabled.filter((p) => p.sell.depositEnabled);
    if (active.length === 0) {
      return {
        executable: false,
        infeasibleReason: 'DEPOSIT_SUSPENDED',
        recommendedNetwork: null,
        recommendedBuyNetwork: null,
        compatibleNetworks: [],
        withdrawFeeUsd: null,
      };
    }

    const ranked = active
      .map((p) => {
        const estimatedZero = isWithdrawEstimated(p.buy, buyMeta) && p.buy.withdrawFee === 0;
        return {
          network: p.buy.network,
          buyNet: p.buy,
          feeUsd: p.buy.withdrawFee * buyAsk,
          estimatedZero,
        };
      })
      .sort((a, b) => {
        if (a.estimatedZero !== b.estimatedZero) {
          return a.estimatedZero ? 1 : -1;
        }
        return a.feeUsd - b.feeUsd;
      });

    const best = ranked[0]!;
    return {
      executable: true,
      infeasibleReason: null,
      recommendedNetwork: best.network,
      recommendedBuyNetwork: best.buyNet,
      compatibleNetworks: ranked.map((r) => r.network),
      withdrawFeeUsd: best.feeUsd,
    };
  }
}
