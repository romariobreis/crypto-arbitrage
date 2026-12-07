import { type OpportunityEvent } from '@arb/contracts';
import { type PrismaClient } from '@arb/database';
import { type SnapshotRepositoryPort } from '../../domain/ports/snapshot-repository.port.js';

export class PrismaSnapshotRepository implements SnapshotRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  async saveSnapshots(opportunities: OpportunityEvent[]): Promise<void> {
    if (opportunities.length === 0) return;

    await this.prisma.opportunitySnapshot.createMany({
      data: opportunities.map((opp) => ({
        pair: opp.pair,
        buyExchange: opp.buyExchange,
        sellExchange: opp.sellExchange,
        buyAsk: opp.buyAsk,
        sellBid: opp.sellBid,
        grossSpreadPct: opp.grossSpreadPct,
        netSpreadPct: opp.netSpreadPct,
        netProfit1kUsd: opp.netProfitUsd,
        executable: opp.executable,
        infeasibleReason: opp.infeasibleReason,
        commonNetworks: opp.compatibleNetworks,
        volumeBuy24h: opp.liquidityBuyUsd,
        volumeSell24h: opp.liquiditySellUsd,
      })),
    });
  }
}
