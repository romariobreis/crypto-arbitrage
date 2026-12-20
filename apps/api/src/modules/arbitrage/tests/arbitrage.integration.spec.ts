import fastifyCookie from '@fastify/cookie';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  type ExchangeHealth,
  type ExchangeMetadataSnapshot,
  type OpportunityEvent,
  REDIS_KEYS,
} from '@arb/contracts';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../../app.module.js';
import { PrismaService } from '../../../common/database/prisma.service.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';

const hasInfra = Boolean(process.env['DATABASE_URL'] && process.env['REDIS_URL']);

describe.skipIf(!hasInfra)('Arbitrage API Gateway Integration', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let accessToken: string;

  const sampleOpp: OpportunityEvent = {
    id: 'ENS-USDT:okx:gateio',
    pair: 'ENS-USDT',
    buyExchange: 'okx',
    sellExchange: 'gateio',
    buyAsk: 10.0,
    sellBid: 10.5,
    grossSpreadPct: 5.0,
    netSpreadPct: 4.7,
    netProfitUsd: 47.0,
    referenceNotionalUsd: 1000,
    liquidityBuyUsd: 600_000,
    liquiditySellUsd: 1_900_000,
    executable: true,
    infeasibleReason: null,
    recommendedNetwork: 'ERC20',
    compatibleNetworks: ['ERC20'],
    estimatedFees: false,
    updatedAtMs: Date.now(),
  };

  beforeAll(async () => {
    process.env['JWT_SECRET'] =
      process.env['JWT_SECRET'] ?? 'test-jwt-secret-must-be-at-least-32-chars';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.enableCors({
      origin: ['http://localhost:5173'],
      credentials: true,
    });
    await app.register(fastifyCookie);
    app.useGlobalPipes(new ZodValidationPipe());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    prisma = app.get(PrismaService);

    redis = new Redis(process.env['REDIS_URL']!, { lazyConnect: true });
    redis.on('error', () => {});
    await redis.connect();

    const email = `arb-gw-${Date.now()}@example.com`;
    await prisma.user.deleteMany({ where: { email } });
    const regRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email, name: 'Gateway Tester', password: 'StrongPassword123!' },
    });
    const body = JSON.parse(regRes.body) as { accessToken: string };
    accessToken = body.accessToken;

    const meta: ExchangeMetadataSnapshot = {
      exchange: 'okx',
      coin: 'ENS',
      takerFeeRate: 0.001,
      estimated: false,
      networks: [
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.1,
          minWithdraw: 0.01,
          confirmations: 12,
        },
      ],
      updatedAtMs: Date.now(),
    };

    const health: ExchangeHealth = {
      exchange: 'okx',
      status: 'healthy',
      activeSource: 'ws_direct',
      wsState: 'connected',
      reconnectCount: 0,
      stalenessSeconds: 1.5,
      symbolCount: 300,
      staleSymbolCount: 0,
      restLatencyP50Ms: null,
      restLatencyP95Ms: null,
      updatedAtMs: Date.now(),
    };

    await redis.hset(REDIS_KEYS.OPPORTUNITIES_HASH, sampleOpp.id, JSON.stringify(sampleOpp));
    await redis.hset(REDIS_KEYS.METADATA_HASH('okx'), 'ENS', JSON.stringify(meta));
    await redis.hset(
      REDIS_KEYS.METADATA_HASH('gateio'),
      'ENS',
      JSON.stringify({ ...meta, exchange: 'gateio' }),
    );
    await redis.set(
      REDIS_KEYS.ORDERBOOK('okx', 'ENS-USDT'),
      JSON.stringify({
        exchange: 'okx',
        pair: 'ENS-USDT',
        asks: [[10.0, 500]],
        bids: [[9.95, 500]],
        rawAsksCount: 1,
        rawBidsCount: 1,
        fetchedAtMs: Date.now(),
      }),
    );
    await redis.set(
      REDIS_KEYS.ORDERBOOK('gateio', 'ENS-USDT'),
      JSON.stringify({
        exchange: 'gateio',
        pair: 'ENS-USDT',
        asks: [[10.55, 500]],
        bids: [[10.5, 500]],
        rawAsksCount: 1,
        rawBidsCount: 1,
        fetchedAtMs: Date.now(),
      }),
    );
    await redis.set(REDIS_KEYS.EXCHANGE_HEALTH('okx'), JSON.stringify(health));
    await redis.set(
      REDIS_KEYS.FX_USDT_BRL,
      JSON.stringify({ rate: 5.75, source: 'awesomeapi', updatedAtMs: Date.now() }),
    );
  });

  afterAll(async () => {
    await redis.quit();
    await app.close();
  });

  it('requires JWT authentication on arbitrage endpoints', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/arbitrage' });
    expect(res.statusCode).toBe(401);
  });

  it('lists opportunities with filters & KPIs and returns detail with on-demand VWAP depth', async () => {
    const listRes = await app.inject({
      method: 'GET',
      url: '/v1/arbitrage?search=ens&networkMatch=true&disabledRoutes=binance:bybit&spreadMin=1&volumeMin=1000&onlyFavorites=true&favoritePairs=ENS-USDT:okx:gateio&sortBy=grossSpreadPct&sortDir=asc',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = JSON.parse(listRes.body) as {
      items: OpportunityEvent[];
      kpis: { totalOpportunities: number; totalRoutes: number };
    };
    expect(listBody.items).toHaveLength(1);
    expect(listBody.kpis.totalOpportunities).toBe(1);
    expect(listBody.kpis.totalRoutes).toBe(90);

    const legacyFavRes = await app.inject({
      method: 'GET',
      url: '/v1/arbitrage?onlyFavorites=true&favoritePairs=ENS-USDT',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(legacyFavRes.statusCode).toBe(200);
    const legacyFavBody = JSON.parse(legacyFavRes.body) as { items: OpportunityEvent[] };
    expect(legacyFavBody.items).toHaveLength(0);

    const detailRes = await app.inject({
      method: 'GET',
      url: `/v1/arbitrage/${encodeURIComponent(sampleOpp.id)}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = JSON.parse(detailRes.body) as {
      buyExchangeUrl: string;
      sellExchangeUrl: string;
      depth: Array<{ notional: number }>;
    };
    expect(detail.buyExchangeUrl).toContain('okx.com');
    expect(detail.sellExchangeUrl).toContain('gate.io');
    expect(detail.depth).toHaveLength(3);

    const notFoundRes = await app.inject({
      method: 'GET',
      url: '/v1/arbitrage/NON-EXISTENT',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(notFoundRes.statusCode).toBe(404);
  });

  it('serves orderbook, profit simulator, exchange health, and USDT/BRL fx rate', async () => {
    const bookRes = await app.inject({
      method: 'GET',
      url: '/v1/book?pair=ENS-USDT&exchange=okx',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(bookRes.statusCode).toBe(200);
    const bookBody = JSON.parse(bookRes.body) as { availableBuy: number; availableSell: number };
    expect(bookBody.availableBuy).toBe(500);

    const missingBookRes = await app.inject({
      method: 'GET',
      url: '/v1/book?pair=MISSING-USDT&exchange=okx',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(missingBookRes.statusCode).toBe(404);

    const simRes = await app.inject({
      method: 'POST',
      url: '/v1/calculator/simulate',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { opportunityId: sampleOpp.id, investmentUsd: 2000 },
    });
    expect(simRes.statusCode).toBe(200);
    const simBody = JSON.parse(simRes.body) as { netProfitUsd: number; buyQty: number };
    expect(simBody.buyQty).toBeCloseTo(200, 4);
    expect(simBody.netProfitUsd).toBeGreaterThan(0);

    const healthRes = await app.inject({
      method: 'GET',
      url: '/v1/health/exchanges',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(healthRes.statusCode).toBe(200);
    const healthBody = JSON.parse(healthRes.body) as { exchanges: ExchangeHealth[] };
    expect(healthBody.exchanges.some((e) => e.exchange === 'okx')).toBe(true);

    const fxRes = await app.inject({
      method: 'GET',
      url: '/v1/fx/usdt-brl',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(fxRes.statusCode).toBe(200);
    const fxBody = JSON.parse(fxRes.body) as { rate: number };
    expect(fxBody.rate).toBe(5.75);

    await redis.del(REDIS_KEYS.FX_USDT_BRL);
    const missingFxRes = await app.inject({
      method: 'GET',
      url: '/v1/fx/usdt-brl',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(missingFxRes.statusCode).toBe(200);
    expect((JSON.parse(missingFxRes.body) as { rate: number | null }).rate).toBeNull();
  });

  it('rejects query token on non-stream route (/v1/arbitrage/stream-foo)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/v1/arbitrage/stream-foo?token=${encodeURIComponent(accessToken)}`,
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects query token on /v1/arbitrage/stream without Authorization header (401)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/v1/arbitrage/stream?token=${encodeURIComponent(accessToken)}`,
    });
    expect(res.statusCode).toBe(401);
  });

  it('opens SSE stream via Authorization Bearer header with CORS & SSE headers, initial snapshot, and live update', async () => {
    await app.listen(0, '127.0.0.1');
    const baseUrl = await app.getUrl();
    const controller = new AbortController();

    const response = await fetch(`${baseUrl}/v1/arbitrage/stream`, {
      signal: controller.signal,
      headers: {
        Origin: 'http://localhost:5173',
        Authorization: `Bearer ${accessToken}`,
      },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.headers.get('x-accel-buffering')).toBe('no');

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const readUntil = async (needle: string): Promise<string> => {
      while (!buffer.includes(needle)) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
      }
      return buffer;
    };

    const snapshotText = await readUntil('ENS-USDT:okx:gateio');
    expect(snapshotText).toContain('event: snapshot');
    expect(snapshotText).toContain('ENS-USDT:okx:gateio');

    // Allow shared Redis subscriber to finish connecting, then publish an update
    await new Promise((r) => setTimeout(r, 80));
    await redis.publish(
      'arb:opportunities',
      JSON.stringify({
        pair: 'ENS-USDT',
        opportunities: [sampleOpp],
        removedIds: [],
        updatedAtMs: Date.now(),
      }),
    );

    const updateText = await readUntil('event: update');
    expect(updateText).toContain('event: update');

    controller.abort();
  });
});
