import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  type OnModuleDestroy,
  Param,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { FastifyReply } from 'fastify';
import { ZodValidationPipe } from '../../../../common/pipes/zod-validation.pipe.js';
import {
  AllowQueryToken,
  type AuthenticatedUser,
  CurrentUser,
  JwtAuthGuard,
} from '../../../identity/infra/http/jwt-auth.guard.js';
import { GetOpportunityDetailUseCase } from '../../application/get-opportunity-detail.use-case.js';
import { ListOpportunitiesUseCase } from '../../application/list-opportunities.use-case.js';
import {
  OPPORTUNITY_STREAM_HUB_PORT,
  type OpportunityStreamHubPort,
  type OpportunityUpdateMessage,
} from '../../domain/ports/arbitrage-ports.js';
import { type ListArbitrageQueryDto, ListArbitrageQuerySchema } from './dto/arbitrage.dto.js';

const MAX_SSE_STREAMS_PER_USER = 5;
const SSE_HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_SSE_BUFFER_BYTES = 256 * 1024;
const MAX_PENDING_UPDATES = 500;
const MAX_TIMEOUT_MS = 2_147_483_647;

@Controller('v1/arbitrage')
@UseGuards(JwtAuthGuard)
export class ArbitrageController implements OnModuleDestroy {
  private readonly activeStreamsByUser = new Map<string, number>();
  private readonly activeStreamClosers = new Set<() => void>();

  constructor(
    @Inject(ListOpportunitiesUseCase)
    private readonly listOpportunitiesUseCase: ListOpportunitiesUseCase,
    @Inject(GetOpportunityDetailUseCase)
    private readonly getOpportunityDetailUseCase: GetOpportunityDetailUseCase,
    @Inject(OPPORTUNITY_STREAM_HUB_PORT)
    private readonly streamHub: OpportunityStreamHubPort,
  ) {}

  onModuleDestroy(): void {
    for (const closeStream of [...this.activeStreamClosers]) {
      closeStream();
    }
  }

  @Get()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async list(
    @Query(new ZodValidationPipe(ListArbitrageQuerySchema, 'query')) query: ListArbitrageQueryDto,
  ) {
    return this.listOpportunitiesUseCase.execute(query);
  }

  @Get('stream')
  @AllowQueryToken()
  @SkipThrottle()
  async stream(@CurrentUser() user: AuthenticatedUser, @Res() reply: FastifyReply): Promise<void> {
    const currentCount = this.activeStreamsByUser.get(user.id) ?? 0;
    if (currentCount >= MAX_SSE_STREAMS_PER_USER) {
      throw new HttpException('Too many concurrent SSE streams', HttpStatus.TOO_MANY_REQUESTS);
    }

    this.activeStreamsByUser.set(user.id, currentCount + 1);

    let closed = false;
    let snapshotSent = false;
    const pendingUpdates: OpportunityUpdateMessage[] = [];
    let unsubscribe: (() => void) | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (expiryTimer) {
        clearTimeout(expiryTimer);
        expiryTimer = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      this.activeStreamClosers.delete(closeStream);
      const count = this.activeStreamsByUser.get(user.id) ?? 1;
      if (count <= 1) {
        this.activeStreamsByUser.delete(user.id);
      } else {
        this.activeStreamsByUser.set(user.id, count - 1);
      }
    };

    const closeStream = () => {
      cleanup();
      if (!reply.raw.writableEnded && !reply.raw.destroyed) {
        reply.raw.end();
      }
    };

    this.activeStreamClosers.add(closeStream);
    reply.raw.once('close', cleanup);
    reply.raw.once('error', cleanup);

    const safeWrite = (chunk: string): boolean => {
      if (closed || reply.raw.writableEnded || reply.raw.destroyed) {
        cleanup();
        return false;
      }
      try {
        const ok = reply.raw.write(chunk);
        if (!ok && reply.raw.writableLength > MAX_SSE_BUFFER_BYTES) {
          cleanup();
          reply.raw.destroy();
          return false;
        }
        return true;
      } catch {
        cleanup();
        reply.raw.destroy();
        return false;
      }
    };

    try {
      unsubscribe = this.streamHub.subscribe(
        (msg) => {
          if (closed) return;
          if (!snapshotSent) {
            if (pendingUpdates.length < MAX_PENDING_UPDATES) {
              pendingUpdates.push(msg);
            }
            return;
          }
          safeWrite(`event: update\ndata: ${JSON.stringify(msg)}\n\n`);
        },
        () => {
          if (closed) return;
          void this.listOpportunitiesUseCase
            .execute({})
            .then((res) => {
              if (!closed) {
                safeWrite(`event: snapshot\ndata: ${JSON.stringify(res.items)}\n\n`);
              }
            })
            .catch(() => {
              // Ignore reconnect snapshot errors; next update/heartbeat will keep stream alive
            });
        },
      );

      const initial = await this.listOpportunitiesUseCase.execute({});
      if (closed) {
        return;
      }

      const fastifyHeaders: Record<string, number | string | string[]> = {};
      for (const [key, val] of Object.entries(reply.getHeaders())) {
        if (val !== undefined) {
          fastifyHeaders[key] = val;
        }
      }

      reply.hijack();
      reply.raw.writeHead(200, {
        ...fastifyHeaders,
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      if (!safeWrite(`event: snapshot\ndata: ${JSON.stringify(initial.items)}\n\n`)) {
        return;
      }

      snapshotSent = true;
      while (pendingUpdates.length > 0) {
        const queued = pendingUpdates.shift()!;
        if (!safeWrite(`event: update\ndata: ${JSON.stringify(queued)}\n\n`)) {
          return;
        }
      }

      heartbeatTimer = setInterval(() => {
        safeWrite(': heartbeat\n\n');
      }, SSE_HEARTBEAT_INTERVAL_MS);
      heartbeatTimer.unref?.();

      if (typeof user.exp === 'number') {
        const msUntilExpiry = Math.max(0, user.exp * 1000 - Date.now());
        if (msUntilExpiry <= MAX_TIMEOUT_MS) {
          expiryTimer = setTimeout(() => {
            if (!closed) {
              safeWrite('event: auth-expired\ndata: {"reason":"token_expired"}\n\n');
              closeStream();
            }
          }, msUntilExpiry);
          expiryTimer.unref?.();
        }
      }
    } catch (err) {
      cleanup();
      if (!reply.raw.headersSent) {
        throw err;
      }
      reply.raw.destroy();
    }
  }

  @Get(':id')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async detail(@Param('id') id: string) {
    return this.getOpportunityDetailUseCase.execute(id);
  }
}
