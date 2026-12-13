import { loadEnv } from '@arb/config';
import { z } from 'zod';

const FORBIDDEN_SECRET_PREFIXES = ['change-me-', 'e2e-test-', 'ci-test-', 'dev-local-'] as const;

function isPlaceholderSecret(value: string): boolean {
  const lower = value.toLowerCase();
  return FORBIDDEN_SECRET_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function isAllowedProductionOrigin(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '*') {
    return false;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:') {
      return false;
    }
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export const ApiEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    JWT_SECRET: z.string().min(32),
    JWT_REFRESH_SECRET: z.string().min(32).optional(),
    GOOGLE_CLIENT_ID: z.string().default(''),
    GOOGLE_CLIENT_SECRET: z.string().default(''),
    GOOGLE_CALLBACK_URL: z.string().default('http://localhost:3000/v1/auth/google/callback'),
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    FRONTEND_URL: z.string().default('http://localhost:5173'),
    DEFAULT_TAKER_RATE: z.coerce.number().min(0).max(0.1).default(0.001),
    DEFAULT_WITHDRAWAL_USD: z.coerce.number().nonnegative().default(5.0),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV !== 'production') {
      return;
    }
    if (isPlaceholderSecret(data.JWT_SECRET)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET must not use a placeholder or test prefix in production',
      });
    }
    if (data.JWT_REFRESH_SECRET && isPlaceholderSecret(data.JWT_REFRESH_SECRET)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must not use a placeholder or test prefix in production',
      });
    }
    if (data.GOOGLE_CLIENT_ID && data.GOOGLE_CLIENT_SECRET) {
      try {
        const callbackUrl = new URL(data.GOOGLE_CALLBACK_URL);
        if (callbackUrl.protocol !== 'https:') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['GOOGLE_CALLBACK_URL'],
            message: 'GOOGLE_CALLBACK_URL must use HTTPS in production when OAuth is configured',
          });
        }
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['GOOGLE_CALLBACK_URL'],
          message: 'GOOGLE_CALLBACK_URL must be a valid URL in production when OAuth is configured',
        });
      }
    }
    const corsOrigins = data.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0);
    if (
      corsOrigins.length === 0 ||
      corsOrigins.some((origin) => !isAllowedProductionOrigin(origin))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGINS'],
        message: 'CORS_ORIGINS must contain only non-localhost HTTPS origins in production',
      });
    }
    if (!isAllowedProductionOrigin(data.FRONTEND_URL)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['FRONTEND_URL'],
        message: 'FRONTEND_URL must be a non-localhost HTTPS URL in production',
      });
    }
  });

export type ApiEnv = z.infer<typeof ApiEnvSchema>;

export function loadApiEnv(rawEnv: Record<string, string | undefined> = process.env): ApiEnv {
  return loadEnv(ApiEnvSchema, rawEnv);
}
