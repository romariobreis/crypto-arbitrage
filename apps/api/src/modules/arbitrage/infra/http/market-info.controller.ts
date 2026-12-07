import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../../identity/infra/http/jwt-auth.guard.js';
import {
  EXCHANGE_HEALTH_PORT,
  type ExchangeHealthPort,
  FX_RATE_PORT,
  type FxRatePort,
} from '../../domain/ports/arbitrage-ports.js';

@Controller('v1')
@UseGuards(JwtAuthGuard)
export class MarketInfoController {
  constructor(
    @Inject(EXCHANGE_HEALTH_PORT)
    private readonly healthPort: ExchangeHealthPort,
    @Inject(FX_RATE_PORT)
    private readonly fxPort: FxRatePort,
  ) {}

  @Get('health/exchanges')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async getExchangesHealth() {
    const exchanges = await this.healthPort.listExchangeHealth();
    return {
      generatedAtMs: Date.now(),
      exchanges,
    };
  }

  @Get('fx/usdt-brl')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async getUsdtBrlRate() {
    const fx = await this.fxPort.getUsdtBrlRate();
    return (
      fx ?? {
        rate: null,
        source: 'unavailable',
        updatedAtMs: Date.now(),
      }
    );
  }
}
