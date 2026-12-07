import { z } from 'zod';
import { EXCHANGE_IDS } from '@arb/domain';

export const DepthBandResultSchema = z.object({
  notional: z.number().positive(),
  vwapBuy: z.number().nonnegative(),
  vwapSell: z.number().nonnegative(),
  effectiveSpread: z.number(),
  insufficientLiquidity: z.boolean(),
  filledNotionalBuy: z.number().nonnegative(),
  filledNotionalSell: z.number().nonnegative(),
  bookExhaustedBuy: z.boolean(),
  bookExhaustedSell: z.boolean(),
});

export const InfeasibleReasonSchema = z.enum([
  'NO_COMMON_NETWORK',
  'WITHDRAW_SUSPENDED',
  'DEPOSIT_SUSPENDED',
]);

export const OpportunityEventSchema = z.object({
  id: z.string().min(1),
  pair: z.string().regex(/^[A-Z0-9]+-[A-Z0-9]+$/),
  buyExchange: z.enum(EXCHANGE_IDS),
  sellExchange: z.enum(EXCHANGE_IDS),
  buyAsk: z.number().positive(),
  sellBid: z.number().positive(),
  grossSpreadPct: z.number(),
  netSpreadPct: z.number(),
  netProfitUsd: z.number(),
  referenceNotionalUsd: z.number().positive(),
  liquidityBuyUsd: z.number().nonnegative().nullable(),
  liquiditySellUsd: z.number().nonnegative().nullable(),
  executable: z.boolean(),
  infeasibleReason: InfeasibleReasonSchema.nullable(),
  recommendedNetwork: z.string().min(1).nullable(),
  compatibleNetworks: z.array(z.string().min(1)),
  estimatedFees: z.boolean(),
  depth: z.array(DepthBandResultSchema).optional(),
  updatedAtMs: z.number().int().positive(),
});

export type DepthBandResult = z.infer<typeof DepthBandResultSchema>;
export type InfeasibleReason = z.infer<typeof InfeasibleReasonSchema>;
export type OpportunityEvent = z.infer<typeof OpportunityEventSchema>;
