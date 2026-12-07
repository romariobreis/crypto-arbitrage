import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EnvValidationError, loadEnv } from './index.js';

describe('@arb/config', () => {
  const schema = z.object({
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(16),
    BINANCE_API_KEY: z.string().optional(),
  });

  it('parses and coerces valid environment variables', () => {
    const env = loadEnv(schema, {
      PORT: '8080',
      DATABASE_URL: 'postgresql://arb:arb@localhost:5432/db',
      JWT_SECRET: 'super-secret-value-over-16',
    });

    expect(env).toEqual({
      PORT: 8080,
      DATABASE_URL: 'postgresql://arb:arb@localhost:5432/db',
      JWT_SECRET: 'super-secret-value-over-16',
    });
  });

  it('throws EnvValidationError listing missing or invalid keys', () => {
    expect(() => loadEnv(schema, { PORT: '-1' })).toThrowError(EnvValidationError);

    try {
      loadEnv(schema, { PORT: '-1' });
    } catch (err) {
      expect(err).toBeInstanceOf(EnvValidationError);
      const message = (err as Error).message;
      expect(message).toContain('PORT');
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('JWT_SECRET');
    }
  });

  it('masks secret values in error messages', () => {
    try {
      loadEnv(schema, {
        DATABASE_URL: 'postgresql://arb:arb@localhost:5432/db',
        JWT_SECRET: 'short-secret',
        BINANCE_API_KEY: 'my-raw-api-key',
      });
    } catch (err) {
      const message = (err as Error).message;
      expect(message).toContain('JWT_SECRET');
      expect(message).not.toContain('short-secret');
      expect(message).not.toContain('my-raw-api-key');
    }
  });
});
