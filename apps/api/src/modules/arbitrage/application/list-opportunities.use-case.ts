import { Inject, Injectable } from '@nestjs/common';
import {
  OPPORTUNITY_CACHE_PORT,
  type OpportunityCachePort,
} from '../domain/ports/arbitrage-ports.js';
import {
  type ArbitrageKpiSummary,
  type OpportunityFilterInput,
  OpportunityFilterService,
} from '../domain/services/opportunity-filter.service.js';
import { type OpportunityEvent } from '@arb/contracts';

@Injectable()
export class ListOpportunitiesUseCase {
  private readonly filterService = new OpportunityFilterService();

  constructor(
    @Inject(OPPORTUNITY_CACHE_PORT)
    private readonly cache: OpportunityCachePort,
  ) {}

  async execute(
    filter: OpportunityFilterInput,
  ): Promise<{ items: OpportunityEvent[]; kpis: ArbitrageKpiSummary }> {
    const all = await this.cache.listOpportunities();
    return this.filterService.filterAndSummarize(all, filter);
  }
}
