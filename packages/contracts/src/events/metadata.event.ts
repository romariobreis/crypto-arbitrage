import { z } from 'zod';
import { EXCHANGE_IDS } from '@arb/domain';

// Precedence for consumers reading fee-estimation flags from legacy snapshots:
//   takerFeeEstimated ?? estimated
//   withdrawFeeEstimated ?? estimated
export const NetworkMetadataSchema = z.object({
  network: z.string().min(1),
  rawNetwork: z.string().min(1),
  depositEnabled: z.boolean(),
  withdrawEnabled: z.boolean(),
  withdrawFee: z.number().nonnegative(),
  minWithdraw: z.number().nonnegative(),
  confirmations: z.number().int().nonnegative().nullable(),
  withdrawFeeEstimated: z.boolean().optional(),
});

export const ExchangeMetadataSnapshotSchema = z.object({
  exchange: z.enum(EXCHANGE_IDS),
  coin: z.string().regex(/^[A-Z0-9]+$/),
  takerFeeRate: z.number().nonnegative(),
  estimated: z.boolean(),
  takerFeeEstimated: z.boolean().optional(),
  networks: z.array(NetworkMetadataSchema),
  updatedAtMs: z.number().int().positive(),
});

export type NetworkMetadata = z.infer<typeof NetworkMetadataSchema>;
export type ExchangeMetadataSnapshot = z.infer<typeof ExchangeMetadataSnapshotSchema>;
