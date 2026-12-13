import { type Redis } from 'ioredis';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type NormalizedTickEvent } from '@arb/contracts';
import { RedisTickPublisherAdapter } from './redis-tick-publisher.adapter.js';

const { ownedRedisMock } = vi.hoisted(() => ({
  ownedRedisMock: {
    status: 'ready' as string,
    on: vi.fn(),
    pipeline: vi.fn(),
    set: vi.fn(),
    quit: vi.fn(),
    disconnect: vi.fn(),
  },
}));

vi.mock('ioredis', () => ({
  Redis: vi.fn(() => ownedRedisMock),
}));

const sampleTick: NormalizedTickEvent = {
  exchange: 'binance',
  pair: 'BTC-USDT',
  bid: 90000.5,
  ask: 90010.2,
  bidQty: 1.5,
  askQty: 2.1,
  volume24hUsd: 125000000,
  source: 'ws_direct',
  timestampMs: 1733570000000,
};

function createMockRedis(execResult: Array<[Error | null, unknown]> | null) {
  const pipeline = {
    hset: vi.fn().mockReturnThis(),
    publish: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(execResult),
  };
  const redis = {
    status: 'ready',
    on: vi.fn(),
    pipeline: vi.fn().mockReturnValue(pipeline),
    set: vi.fn(),
    quit: vi.fn().mockResolvedValue('OK'),
    disconnect: vi.fn(),
  };
  return { redis, pipeline };
}

describe('RedisTickPublisherAdapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ownedRedisMock.status = 'ready';
    ownedRedisMock.quit.mockResolvedValue('OK');
  });

  it('throws when publishBatch pipeline.exec() returns null', async () => {
    const { redis } = createMockRedis(null);
    const adapter = new RedisTickPublisherAdapter(redis as unknown as Redis);

    await expect(adapter.publishBatch([sampleTick])).rejects.toThrow(
      'Tick batch pipeline.exec() returned null (connection lost)',
    );
  });

  it('throws when publishBatch pipeline.exec() returns an element [err, null]', async () => {
    const boom = new Error('READONLY You cannot write against a read only replica.');
    const { redis } = createMockRedis([[boom, null]]);
    const adapter = new RedisTickPublisherAdapter(redis as unknown as Redis);

    await expect(adapter.publishBatch([sampleTick])).rejects.toThrow(boom.message);
  });

  it('close() calls quit() when owned connection has status ready', async () => {
    ownedRedisMock.status = 'ready';
    const adapter = new RedisTickPublisherAdapter('redis://localhost:6379');

    await adapter.close();

    expect(ownedRedisMock.quit).toHaveBeenCalledTimes(1);
    expect(ownedRedisMock.disconnect).not.toHaveBeenCalled();
  });

  it('close() calls disconnect() when owned connection is not ready', async () => {
    ownedRedisMock.status = 'connecting';
    const adapter = new RedisTickPublisherAdapter('redis://localhost:6379');

    await adapter.close();

    expect(ownedRedisMock.quit).not.toHaveBeenCalled();
    expect(ownedRedisMock.disconnect).toHaveBeenCalledTimes(1);
  });

  it('close() falls back to disconnect() when quit() rejects', async () => {
    ownedRedisMock.status = 'ready';
    ownedRedisMock.quit.mockRejectedValueOnce(new Error('Connection is closed'));
    const adapter = new RedisTickPublisherAdapter('redis://localhost:6379');

    await adapter.close();

    expect(ownedRedisMock.quit).toHaveBeenCalledTimes(1);
    expect(ownedRedisMock.disconnect).toHaveBeenCalledTimes(1);
  });

  it('close() does nothing when connection is injected', async () => {
    const { redis } = createMockRedis([]);
    const adapter = new RedisTickPublisherAdapter(redis as unknown as Redis);

    await adapter.close();

    expect(redis.quit).not.toHaveBeenCalled();
    expect(redis.disconnect).not.toHaveBeenCalled();
  });
});
