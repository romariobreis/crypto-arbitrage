import { type Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import { assertIngestionModeAllowed, seedMockRedisState } from './main.js';

function createMockRedis(execResult: Array<[Error | null, unknown]> | null) {
  const pipeline = {
    set: vi.fn().mockReturnThis(),
    hset: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(execResult),
  };
  const redis = {
    pipeline: vi.fn().mockReturnValue(pipeline),
  };
  return { redis, pipeline };
}

describe('assertIngestionModeAllowed', () => {
  it('throws when mode is mock in production (exact or padded/uppercase)', () => {
    expect(() => assertIngestionModeAllowed('mock', 'production')).toThrow(
      'INGESTION_MODE=mock is not allowed when NODE_ENV=production',
    );
    expect(() => assertIngestionModeAllowed('mock', ' PRODUCTION ')).toThrow(
      'INGESTION_MODE=mock is not allowed when NODE_ENV=production',
    );
  });

  it('does not throw when mode is mock in test or live in production', () => {
    expect(() => assertIngestionModeAllowed('mock', 'test')).not.toThrow();
    expect(() => assertIngestionModeAllowed('live', 'production')).not.toThrow();
  });
});

describe('seedMockRedisState', () => {
  it('throws when pipeline.exec() returns null', async () => {
    const { redis } = createMockRedis(null);

    await expect(seedMockRedisState(redis as unknown as Redis)).rejects.toThrow(
      'Mock seed pipeline.exec() returned null (connection lost)',
    );
  });

  it('throws when pipeline.exec() returns an entry with an error', async () => {
    const boom = new Error('OOM command not allowed');
    const { redis } = createMockRedis([
      [null, 'OK'],
      [boom, null],
    ]);

    await expect(seedMockRedisState(redis as unknown as Redis)).rejects.toThrow(boom.message);
  });
});
