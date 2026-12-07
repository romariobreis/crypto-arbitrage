import { Body, Controller, HttpCode, HttpStatus, Inject, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ZodValidationPipe } from '../../../../common/pipes/zod-validation.pipe.js';
import { JwtAuthGuard } from '../../../identity/infra/http/jwt-auth.guard.js';
import { SimulateProfitUseCase } from '../../application/simulate-profit.use-case.js';
import { type SimulateProfitBodyDto, SimulateProfitBodySchema } from './dto/arbitrage.dto.js';

@Controller('v1/calculator')
@UseGuards(JwtAuthGuard)
export class CalculatorController {
  constructor(
    @Inject(SimulateProfitUseCase)
    private readonly simulateProfitUseCase: SimulateProfitUseCase,
  ) {}

  @Post('simulate')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async simulate(
    @Body(new ZodValidationPipe(SimulateProfitBodySchema)) body: SimulateProfitBodyDto,
  ) {
    return this.simulateProfitUseCase.execute(body);
  }
}
