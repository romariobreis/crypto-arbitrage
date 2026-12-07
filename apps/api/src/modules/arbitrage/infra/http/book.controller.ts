import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ZodValidationPipe } from '../../../../common/pipes/zod-validation.pipe.js';
import { JwtAuthGuard } from '../../../identity/infra/http/jwt-auth.guard.js';
import { GetOrderBookUseCase } from '../../application/get-orderbook.use-case.js';
import { type GetOrderBookQueryDto, GetOrderBookQuerySchema } from './dto/arbitrage.dto.js';

@Controller('v1/book')
@UseGuards(JwtAuthGuard)
export class BookController {
  constructor(
    @Inject(GetOrderBookUseCase)
    private readonly getOrderBookUseCase: GetOrderBookUseCase,
  ) {}

  @Get()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async getBook(
    @Query(new ZodValidationPipe(GetOrderBookQuerySchema, 'query')) query: GetOrderBookQueryDto,
  ) {
    return this.getOrderBookUseCase.execute(query.exchange, query.pair.toUpperCase());
  }
}
