import { EXCHANGE_IDS } from '@arb/domain';
import { z } from 'zod';

const booleanQueryParam = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((val) => val === true || val === 'true' || val === '1');

export const ListArbitrageQuerySchema = z.object({
  disabledRoutes: z
    .string()
    .optional()
    .transform((raw) =>
      raw
        ? raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined,
    ),
  search: z.string().max(40).optional(),
  spreadMin: z.coerce.number().min(-100).max(100).optional(),
  volumeMin: z.coerce.number().nonnegative().optional(),
  networkMatch: booleanQueryParam.optional(),
  onlyFavorites: booleanQueryParam.optional(),
  favoritePairs: z
    .string()
    .optional()
    .transform((raw) =>
      raw
        ? raw
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        : undefined,
    ),
  sortBy: z
    .enum(['netSpreadPct', 'grossSpreadPct', 'netProfitUsd', 'liquidity', 'updatedAtMs'])
    .optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
});

export type ListArbitrageQueryDto = z.infer<typeof ListArbitrageQuerySchema>;

export const GetOrderBookQuerySchema = z.object({
  pair: z.string().regex(/^[A-Za-z0-9]+-[A-Za-z0-9]+$/),
  exchange: z.enum(EXCHANGE_IDS),
});

export type GetOrderBookQueryDto = z.infer<typeof GetOrderBookQuerySchema>;

export const SimulateProfitBodySchema = z.object({
  opportunityId: z.string().min(1),
  investmentUsd: z.number().min(10).max(10_000_000),
});

export type SimulateProfitBodyDto = z.infer<typeof SimulateProfitBodySchema>;
