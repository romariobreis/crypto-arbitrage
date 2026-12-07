import { z } from 'zod';
import { EXCHANGE_IDS } from '@arb/domain';

export const ExchangeHealthSchema = z.object({
  exchange: z.enum(EXCHANGE_IDS),
  status: z.enum(['healthy', 'degraded', 'down']),
  activeSource: z.enum(['ws_direct', 'ccxt_rest_fallback', 'direct_rest_fallback']),
  wsState: z.enum(['connected', 'connecting', 'disconnected']),
  reconnectCount: z.number().int().nonnegative(),
  stalenessSeconds: z.number().nonnegative(),
  symbolCount: z.number().int().nonnegative(),
  staleSymbolCount: z.number().int().nonnegative(),
  restLatencyP50Ms: z.number().nonnegative().nullable(),
  restLatencyP95Ms: z.number().nonnegative().nullable(),
  updatedAtMs: z.number().int().positive(),
});

export type ExchangeHealth = z.infer<typeof ExchangeHealthSchema>;
