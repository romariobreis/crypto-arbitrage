import { loadEnv } from '@arb/config';
import { z } from 'zod';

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
    const forbiddenPrefixes = ['change-me-', 'e2e-test-'];
    if (forbiddenPrefixes.some((prefix) => data.JWT_SECRET.startsWith(prefix))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET must not use a placeholder or test prefix in production',
      });
    }
    if (
      data.JWT_REFRESH_SECRET &&
      forbiddenPrefixes.some((prefix) => data.JWT_REFRESH_SECRET!.startsWith(prefix))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must not use a placeholder or test prefix in production',
      });
    }
  });

export type ApiEnv = z.infer<typeof ApiEnvSchema>;

export function loadApiEnv(rawEnv: Record<string, string | undefined> = process.env): ApiEnv {
  return loadEnv(ApiEnvSchema, rawEnv);
}
