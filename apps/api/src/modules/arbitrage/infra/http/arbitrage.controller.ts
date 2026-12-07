import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodValidationPipe } from '../../../../common/pipes/zod-validation.pipe.js';
import {
  type AuthenticatedUser,
  CurrentUser,
  JwtAuthGuard,
} from '../../../identity/infra/http/jwt-auth.guard.js';
import { GetOpportunityDetailUseCase } from '../../application/get-opportunity-detail.use-case.js';
import { ListOpportunitiesUseCase } from '../../application/list-opportunities.use-case.js';
import {
  OPPORTUNITY_STREAM_HUB_PORT,
  type OpportunityStreamHubPort,
} from '../../domain/ports/arbitrage-ports.js';
import { type ListArbitrageQueryDto, ListArbitrageQuerySchema } from './dto/arbitrage.dto.js';

const MAX_SSE_STREAMS_PER_USER = 5;
const SSE_HEARTBEAT_INTERVAL_MS = 15_000;

@Controller('v1/arbitrage')
@UseGuards(JwtAuthGuard)
export class ArbitrageController {
  private readonly activeStreamsByUser = new Map<string, number>();

  constructor(
    @Inject(ListOpportunitiesUseCase)
    private readonly listOpportunitiesUseCase: ListOpportunitiesUseCase,
    @Inject(GetOpportunityDetailUseCase)
    private readonly getOpportunityDetailUseCase: GetOpportunityDetailUseCase,
    @Inject(OPPORTUNITY_STREAM_HUB_PORT)
    private readonly streamHub: OpportunityStreamHubPort,
  ) {}

  @Get()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async list(@Query(new ZodValidationPipe(ListArbitrageQuerySchema)) query: ListArbitrageQueryDto) {
    return this.listOpportunitiesUseCase.execute(query);
  }

  @Get('stream')
  @SkipThrottle()
  async stream(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const currentCount = this.activeStreamsByUser.get(user.id) ?? 0;
    if (currentCount >= MAX_SSE_STREAMS_PER_USER) {
      throw new HttpException('Too many concurrent SSE streams', HttpStatus.TOO_MANY_REQUESTS);
    }

    this.activeStreamsByUser.set(user.id, currentCount + 1);

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const initial = await this.listOpportunitiesUseCase.execute({});
    reply.raw.write(`event: snapshot\ndata: ${JSON.stringify(initial.items)}\n\n`);

    let closed = false;
    const unsubscribe = this.streamHub.subscribe((msg) => {
      if (!closed && !reply.raw.writableEnded) {
        reply.raw.write(`event: update\ndata: ${JSON.stringify(msg)}\n\n`);
      }
    });

    const heartbeatTimer = setInterval(() => {
      if (!closed && !reply.raw.writableEnded) {
        reply.raw.write(': heartbeat\n\n');
      }
    }, SSE_HEARTBEAT_INTERVAL_MS);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeatTimer);
      unsubscribe();
      const count = this.activeStreamsByUser.get(user.id) ?? 1;
      if (count <= 1) {
        this.activeStreamsByUser.delete(user.id);
      } else {
        this.activeStreamsByUser.set(user.id, count - 1);
      }
    };

    req.raw.on('close', cleanup);
    reply.raw.on('close', cleanup);
  }

  @Get(':id')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async detail(@Param('id') id: string) {
    return this.getOpportunityDetailUseCase.execute(decodeURIComponent(id));
  }
}
