import { z } from 'zod';
import { EXCHANGE_IDS } from '@arb/domain';

export const NormalizedTickEventSchema = z.object({
  exchange: z.enum(EXCHANGE_IDS),
  pair: z.string().regex(/^[A-Z0-9]+-[A-Z0-9]+$/),
  bid: z.number().positive(),
  ask: z.number().positive(),
  bidQty: z.number().nonnegative(),
  askQty: z.number().nonnegative(),
  volume24hUsd: z.number().nonnegative().nullable(),
  source: z.enum(['ws_direct', 'ccxt_rest_fallback', 'direct_rest_fallback']),
  timestampMs: z.number().int().positive(),
});

export type NormalizedTickEvent = z.infer<typeof NormalizedTickEventSchema>;
