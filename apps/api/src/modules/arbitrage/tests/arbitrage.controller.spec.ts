import { EventEmitter } from 'node:events';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { type AuthenticatedUser } from '../../identity/infra/http/jwt-auth.guard.js';
import { type GetOpportunityDetailUseCase } from '../application/get-opportunity-detail.use-case.js';
import { type ListOpportunitiesUseCase } from '../application/list-opportunities.use-case.js';
import {
  type OpportunityStreamHubPort,
  type OpportunityUpdateMessage,
} from '../domain/ports/arbitrage-ports.js';
import { ArbitrageController } from '../infra/http/arbitrage.controller.js';

class MockRawReply extends EventEmitter {
  headersSent = false;
  writableEnded = false;
  destroyed = false;
  writableLength = 0;
  chunks: string[] = [];
  statusCode: number | null = null;
  writtenHeaders: Record<string, unknown> = {};

  writeHead = vi.fn((status: number, headers: Record<string, unknown>) => {
    this.statusCode = status;
    this.writtenHeaders = headers;
    this.headersSent = true;
  });

  write = vi.fn((chunk: string) => {
    this.chunks.push(chunk);
    return true;
  });

  end = vi.fn(() => {
    this.writableEnded = true;
    this.emit('close');
  });

  destroy = vi.fn(() => {
    this.destroyed = true;
    this.emit('close');
  });
}

function createMockReply(extraHeaders: Record<string, string> = {}) {
  const raw = new MockRawReply();
  const reply = {
    raw,
    hijack: vi.fn(),
    getHeaders: vi.fn(() => extraHeaders),
  } as unknown as FastifyReply;
  return { reply, raw };
}

describe('ArbitrageController (SSE & Detail)', () => {
  const user: AuthenticatedUser = { id: 'u1', email: 'u1@test.com', role: 'USER' };

  const makeController = (opts?: {
    listImpl?: () => Promise<unknown>;
    detailImpl?: (id: string) => Promise<unknown>;
  }) => {
    let listener: ((msg: OpportunityUpdateMessage) => void) | null = null;
    let reconnectCb: (() => void) | undefined;
    const unsubscribe = vi.fn();

    const streamHub: OpportunityStreamHubPort = {
      subscribe: vi.fn((cb, onReconnect) => {
        listener = cb;
        reconnectCb = onReconnect;
        return unsubscribe;
      }),
    };

    const listUseCase = {
      execute: vi.fn(opts?.listImpl ?? (async () => ({ items: [{ id: 'opp-1' }], kpis: {} }))),
    } as unknown as ListOpportunitiesUseCase;

    const detailUseCase = {
      execute: vi.fn(opts?.detailImpl ?? (async (id: string) => ({ id }))),
    } as unknown as GetOpportunityDetailUseCase;

    const controller = new ArbitrageController(listUseCase, detailUseCase, streamHub);
    return {
      controller,
      listUseCase,
      detailUseCase,
      streamHub,
      unsubscribe,
      emitUpdate: (msg: OpportunityUpdateMessage) => listener?.(msg),
      emitReconnect: () => reconnectCb?.(),
    };
  };

  it('cleans up counter and subscription if client aborts during initial list await', async () => {
    let resolveList!: (val: unknown) => void;
    const { controller, unsubscribe } = makeController({
      listImpl: () =>
        new Promise((resolve) => {
          resolveList = resolve;
        }),
    });

    const { reply, raw } = createMockReply();
    const streamPromise = controller.stream(user, reply);

    raw.emit('close');
    resolveList({ items: [], kpis: {} });
    await streamPromise;

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(raw.writeHead).not.toHaveBeenCalled();

    // User can still open up to 5 streams cleanly because counter did not leak
    const streams = Array.from({ length: 5 }, () => createMockReply());
    for (const s of streams) {
      const p = controller.stream(user, s.reply);
      s.raw.emit('close');
      resolveList({ items: [], kpis: {} });
      await p;
    }
  });

  it('decrements counter and rethrows when initial list fails before headers are sent', async () => {
    const { controller, unsubscribe } = makeController({
      listImpl: async () => {
        throw new Error('redis down');
      },
    });

    const { reply } = createMockReply();
    await expect(controller.stream(user, reply)).rejects.toThrow('redis down');
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    // Next call is not blocked by leaked counter
    await expect(controller.stream(user, createMockReply().reply)).rejects.toThrow('redis down');
  });

  it('enforces 5 concurrent SSE streams per user and returns 429 on 6th', async () => {
    const { controller } = makeController();
    const replies = Array.from({ length: 5 }, () => createMockReply());
    for (const r of replies) {
      await controller.stream(user, r.reply);
    }

    await expect(controller.stream(user, createMockReply().reply)).rejects.toThrow(
      new HttpException('Too many concurrent SSE streams', HttpStatus.TOO_MANY_REQUESTS),
    );

    replies[0]!.raw.emit('close');
    await expect(controller.stream(user, createMockReply().reply)).resolves.toBeUndefined();
    controller.onModuleDestroy();
  });

  it('hijacks reply, merges Fastify CORS headers into writeHead, and buffers pre-snapshot updates', async () => {
    let resolveList!: (val: unknown) => void;
    const { controller, emitUpdate, emitReconnect, listUseCase } = makeController({
      listImpl: () =>
        new Promise((resolve) => {
          resolveList = resolve;
        }),
    });

    const { reply, raw } = createMockReply({
      'access-control-allow-origin': 'http://localhost:5173',
      'access-control-allow-credentials': 'true',
    });

    const streamPromise = controller.stream(user, reply);

    // Update arrives before snapshot finishes
    emitUpdate({
      pair: 'BTC-USDT',
      opportunities: [],
      removedIds: ['old-1'],
      updatedAtMs: 123,
    });

    resolveList({ items: [{ id: 'snap-1' }], kpis: {} });
    await streamPromise;

    expect(reply.hijack).toHaveBeenCalledTimes(1);
    expect(raw.writtenHeaders['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(raw.writtenHeaders['content-type']).toBeUndefined();
    expect(raw.writtenHeaders['Content-Type']).toBe('text/event-stream');
    expect(raw.chunks[0]).toContain('event: snapshot');
    expect(raw.chunks[1]).toContain('event: update');
    expect(raw.chunks[1]).toContain('old-1');

    // Reconnect triggers a fresh snapshot
    (listUseCase.execute as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      items: [{ id: 'resynced' }],
      kpis: {},
    });
    emitReconnect();
    await new Promise((r) => setTimeout(r, 10));
    expect(raw.chunks.some((c) => c.includes('resynced'))).toBe(true);

    controller.onModuleDestroy();
    expect(raw.end).toHaveBeenCalled();
  });

  it('closes stream with auth-expired event when JWT expires', async () => {
    const { controller } = makeController();
    const { reply, raw } = createMockReply();
    const expiredUser: AuthenticatedUser = {
      ...user,
      exp: Math.floor(Date.now() / 1000) - 1,
    };

    await controller.stream(expiredUser, reply);
    await new Promise((r) => setTimeout(r, 20));

    expect(raw.chunks.some((c) => c.includes('event: auth-expired'))).toBe(true);
    expect(raw.end).toHaveBeenCalled();
  });

  it('passes raw route param id to detail without double-decoding %', async () => {
    const { controller, detailUseCase } = makeController();
    await controller.detail('ENS%20%invalid');
    expect(detailUseCase.execute).toHaveBeenCalledWith('ENS%20%invalid');
  });
});
