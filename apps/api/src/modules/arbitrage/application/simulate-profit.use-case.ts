import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type InfeasibleReason } from '@arb/contracts';
import { parseNormalizedPair } from '@arb/domain';
import {
  OPPORTUNITY_CACHE_PORT,
  type OpportunityCachePort,
} from '../domain/ports/arbitrage-ports.js';

export interface SimulateProfitInput {
  opportunityId: string;
  investmentUsd: number;
}

export interface SimulateProfitResult {
  opportunityId: string;
  investmentUsd: number;
  buyQty: number;
  buyFeeUsd: number;
  sellTotalUsd: number;
  sellFeeUsd: number;
  withdrawFeeUsd: number;
  grossProfitUsd: number;
  netProfitUsd: number;
  netProfitPct: number;
  executable: boolean;
  infeasibleReason: InfeasibleReason | null;
  estimatedFees: boolean;
}

export interface SimulateProfitConfig {
  defaultTakerRate?: number;
  defaultWithdrawalUsd?: number;
}

const DEFAULT_TAKER_RATE = 0.001;
const DEFAULT_WITHDRAWAL_USD = 5.0;

@Injectable()
export class SimulateProfitUseCase {
  private readonly defaultTakerRate: number;
  private readonly defaultWithdrawalUsd: number;

  constructor(
    @Inject(OPPORTUNITY_CACHE_PORT)
    private readonly cache: OpportunityCachePort,
    config?: SimulateProfitConfig,
  ) {
    this.defaultTakerRate = config?.defaultTakerRate ?? DEFAULT_TAKER_RATE;
    this.defaultWithdrawalUsd = config?.defaultWithdrawalUsd ?? DEFAULT_WITHDRAWAL_USD;
  }

  async execute(input: SimulateProfitInput): Promise<SimulateProfitResult> {
    const opp = await this.cache.getOpportunityById(input.opportunityId);
    if (!opp) {
      throw new NotFoundException(`Opportunity "${input.opportunityId}" not found`);
    }

    const { base } = parseNormalizedPair(opp.pair);
    const [buyMeta, sellMeta] = await Promise.all([
      this.cache.getCoinMetadata(opp.buyExchange, base),
      this.cache.getCoinMetadata(opp.sellExchange, base),
    ]);

    const buyTakerRate = buyMeta?.takerFeeRate ?? this.defaultTakerRate;
    const sellTakerRate = sellMeta?.takerFeeRate ?? this.defaultTakerRate;

    const buyQty = input.investmentUsd / opp.buyAsk;
    const buyFeeUsd = input.investmentUsd * buyTakerRate;
    const sellTotalUsd = buyQty * opp.sellBid;
    const sellFeeUsd = sellTotalUsd * sellTakerRate;
    const grossProfitUsd = sellTotalUsd - input.investmentUsd;

    let withdrawFeeUsd = this.defaultWithdrawalUsd;
    if (opp.recommendedNetwork && buyMeta) {
      const recNet = buyMeta.networks.find((n) => n.network === opp.recommendedNetwork);
      if (recNet) {
        withdrawFeeUsd = recNet.withdrawFee * opp.buyAsk;
      }
    }

    const netProfitUsd = grossProfitUsd - buyFeeUsd - sellFeeUsd - withdrawFeeUsd;
    const netProfitPct = (netProfitUsd / input.investmentUsd) * 100;

    return {
      opportunityId: opp.id,
      investmentUsd: input.investmentUsd,
      buyQty,
      buyFeeUsd,
      sellTotalUsd,
      sellFeeUsd,
      withdrawFeeUsd,
      grossProfitUsd,
      netProfitUsd,
      netProfitPct,
      executable: opp.executable,
      infeasibleReason: opp.infeasibleReason,
      estimatedFees: opp.estimatedFees,
    };
  }
}
