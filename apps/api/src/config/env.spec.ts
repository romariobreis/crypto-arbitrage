import { describe, expect, it } from 'vitest';
import { ApiEnvSchema } from './env.js';

const BASE_ENV = {
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/arb',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'a-very-strong-random-production-secret-key-32-chars',
};

describe('ApiEnvSchema', () => {
  it('accepts valid development and test configurations with localhost defaults', () => {
    const devResult = ApiEnvSchema.safeParse({
      ...BASE_ENV,
      NODE_ENV: 'development',
      JWT_SECRET: 'dev-local-secret-that-is-at-least-32-chars-long',
    });
    expect(devResult.success).toBe(true);

    const testResult = ApiEnvSchema.safeParse({
      ...BASE_ENV,
      NODE_ENV: 'test',
      JWT_SECRET: 'ci-test-secret-that-is-at-least-32-chars-long',
    });
    expect(testResult.success).toBe(true);
  });

  it('accepts valid production configuration with non-localhost HTTPS origins', () => {
    const result = ApiEnvSchema.safeParse({
      ...BASE_ENV,
      NODE_ENV: 'production',
      JWT_REFRESH_SECRET: 'another-strong-random-production-refresh-secret-32',
      CORS_ORIGINS: 'https://app.example.com,https://admin.example.com',
      FRONTEND_URL: 'https://app.example.com',
    });

    expect(result.success).toBe(true);
  });

  it.each([
    'change-me-in-production-32-characters-min',
    'CHANGE-ME-uppercase-prefix-32-characters',
    'e2e-test-secret-key-32-characters-minimum',
    'E2E-TEST-mixed-case-32-characters-minimum',
    'ci-test-secret-key-32-characters-minimum',
    'CI-Test-mixed-case-32-characters-minimum',
    'dev-local-secret-key-32-characters-minimum',
    'Dev-Local-mixed-case-32-characters-minimum',
  ])('rejects placeholder JWT_SECRET (%s) in production', (jwtSecret) => {
    const result = ApiEnvSchema.safeParse({
      ...BASE_ENV,
      NODE_ENV: 'production',
      JWT_SECRET: jwtSecret,
      CORS_ORIGINS: 'https://app.example.com',
      FRONTEND_URL: 'https://app.example.com',
    });

    expect(result.success).toBe(false);
  });

  it('rejects placeholder JWT_REFRESH_SECRET in production case-insensitively', () => {
    const result = ApiEnvSchema.safeParse({
      ...BASE_ENV,
      NODE_ENV: 'production',
      JWT_REFRESH_SECRET: 'Dev-Local-refresh-secret-32-characters-min',
      CORS_ORIGINS: 'https://app.example.com',
      FRONTEND_URL: 'https://app.example.com',
    });

    expect(result.success).toBe(false);
  });

  it.each([
    '*',
    'https://app.example.com,*',
    'http://localhost:5173',
    'http://app.example.com',
    'https://localhost:5173',
  ])('rejects insecure or wildcard CORS_ORIGINS (%s) in production', (corsOrigins) => {
    const result = ApiEnvSchema.safeParse({
      ...BASE_ENV,
      NODE_ENV: 'production',
      CORS_ORIGINS: corsOrigins,
      FRONTEND_URL: 'https://app.example.com',
    });

    expect(result.success).toBe(false);
  });

  it.each(['*', 'http://localhost:5173', 'http://app.example.com', 'https://127.0.0.1:5173'])(
    'rejects insecure or localhost FRONTEND_URL (%s) in production',
    (frontendUrl) => {
      const result = ApiEnvSchema.safeParse({
        ...BASE_ENV,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://app.example.com',
        FRONTEND_URL: frontendUrl,
      });

      expect(result.success).toBe(false);
    },
  );
});
