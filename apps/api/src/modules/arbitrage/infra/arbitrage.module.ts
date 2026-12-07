import { Module } from '@nestjs/common';
import { loadApiEnv } from '../../../config/env.js';
import { IdentityModule } from '../../identity/infra/identity.module.js';
import { GetOpportunityDetailUseCase } from '../application/get-opportunity-detail.use-case.js';
import { GetOrderBookUseCase } from '../application/get-orderbook.use-case.js';
import { ListOpportunitiesUseCase } from '../application/list-opportunities.use-case.js';
import { SimulateProfitUseCase } from '../application/simulate-profit.use-case.js';
import {
  DEPTH_CALCULATOR_PORT,
  EXCHANGE_HEALTH_PORT,
  FX_RATE_PORT,
  OPPORTUNITY_CACHE_PORT,
  type OpportunityCachePort,
  OPPORTUNITY_STREAM_HUB_PORT,
  ORDERBOOK_READER_PORT,
} from '../domain/ports/arbitrage-ports.js';
import { VwapDepthService } from '../domain/services/vwap-depth.service.js';
import { ArbitrageController } from './http/arbitrage.controller.js';
import { BookController } from './http/book.controller.js';
import { CalculatorController } from './http/calculator.controller.js';
import { MarketInfoController } from './http/market-info.controller.js';
import { RedisArbitrageAdapter } from './redis/redis-arbitrage.adapter.js';

@Module({
  imports: [IdentityModule],
  controllers: [ArbitrageController, BookController, CalculatorController, MarketInfoController],
  providers: [
    RedisArbitrageAdapter,
    VwapDepthService,
    ListOpportunitiesUseCase,
    GetOpportunityDetailUseCase,
    GetOrderBookUseCase,
    {
      provide: SimulateProfitUseCase,
      useFactory: (cache: OpportunityCachePort) => {
        const env = loadApiEnv();
        return new SimulateProfitUseCase(cache, {
          defaultTakerRate: env.DEFAULT_TAKER_RATE,
          defaultWithdrawalUsd: env.DEFAULT_WITHDRAWAL_USD,
        });
      },
      inject: [OPPORTUNITY_CACHE_PORT],
    },
    { provide: OPPORTUNITY_CACHE_PORT, useExisting: RedisArbitrageAdapter },
    { provide: ORDERBOOK_READER_PORT, useExisting: RedisArbitrageAdapter },
    { provide: EXCHANGE_HEALTH_PORT, useExisting: RedisArbitrageAdapter },
    { provide: FX_RATE_PORT, useExisting: RedisArbitrageAdapter },
    { provide: OPPORTUNITY_STREAM_HUB_PORT, useExisting: RedisArbitrageAdapter },
    { provide: DEPTH_CALCULATOR_PORT, useExisting: VwapDepthService },
  ],
})
export class ArbitrageModule {}
