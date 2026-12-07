import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type ExchangeMetadataSnapshot, type OpportunityEvent } from '@arb/contracts';
import { parseNormalizedPair } from '@arb/domain';
import {
  DEPTH_CALCULATOR_PORT,
  type DepthCalculatorPort,
  OPPORTUNITY_CACHE_PORT,
  type OpportunityCachePort,
  ORDERBOOK_READER_PORT,
  type OrderBookReaderPort,
} from '../domain/ports/arbitrage-ports.js';
import { ExchangeUrlBuilderService } from '../domain/services/exchange-url-builder.service.js';

export interface OpportunityDetailResult extends OpportunityEvent {
  buyExchangeUrl: string;
  sellExchangeUrl: string;
  buyExchangeMeta: ExchangeMetadataSnapshot | null;
  sellExchangeMeta: ExchangeMetadataSnapshot | null;
}

@Injectable()
export class GetOpportunityDetailUseCase {
  private readonly urlBuilder = new ExchangeUrlBuilderService();

  constructor(
    @Inject(OPPORTUNITY_CACHE_PORT)
    private readonly cache: OpportunityCachePort,
    @Inject(ORDERBOOK_READER_PORT)
    private readonly orderBookReader: OrderBookReaderPort,
    @Inject(DEPTH_CALCULATOR_PORT)
    private readonly depthCalculator: DepthCalculatorPort,
  ) {}

  async execute(id: string): Promise<OpportunityDetailResult> {
    const opp = await this.cache.getOpportunityById(id);
    if (!opp) {
      throw new NotFoundException(`Opportunity "${id}" not found`);
    }

    const { base } = parseNormalizedPair(opp.pair);
    const [buyExchangeMeta, sellExchangeMeta] = await Promise.all([
      this.cache.getCoinMetadata(opp.buyExchange, base),
      this.cache.getCoinMetadata(opp.sellExchange, base),
    ]);

    let depth = opp.depth;
    if (!depth || depth.length === 0) {
      const [buyBook, sellBook] = await Promise.all([
        this.orderBookReader.getOrderBook(opp.buyExchange, opp.pair),
        this.orderBookReader.getOrderBook(opp.sellExchange, opp.pair),
      ]);
      if (buyBook && sellBook) {
        depth = this.depthCalculator.computeDepth(opp, buyBook, sellBook);
      }
    }

    return {
      ...opp,
      ...(depth ? { depth } : {}),
      buyExchangeUrl: this.urlBuilder.buildSpotTradeUrl(opp.buyExchange, opp.pair),
      sellExchangeUrl: this.urlBuilder.buildSpotTradeUrl(opp.sellExchange, opp.pair),
      buyExchangeMeta,
      sellExchangeMeta,
    };
  }
}
