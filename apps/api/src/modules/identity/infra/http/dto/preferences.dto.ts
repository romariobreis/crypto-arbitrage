import { EXCHANGE_IDS } from '@arb/domain';
import { z } from 'zod';
import { createZodDto } from '../../../../../common/pipes/zod-validation.pipe.js';

const DISABLED_ROUTE_REGEX = /^[a-z0-9_]+:[a-z0-9_]+$/;
const FAVORITE_ENTRY_REGEX = /^[A-Z0-9]+-[A-Z0-9]+:([a-z0-9_]+):([a-z0-9_]+)$/;
const EXCHANGE_ID_SET = new Set<string>(EXCHANGE_IDS);

export const UpdatePreferencesSchema = z.object({
  theme: z.enum(['dark', 'light']).optional(),
  locale: z.enum(['pt-BR', 'en']).optional(),
  disabledRoutes: z
    .array(z.string().regex(DISABLED_ROUTE_REGEX, 'Expected format "buy:sell"'))
    .max(100)
    .optional(),
  favoritePairs: z
    .array(
      z
        .string()
        .max(64)
        .regex(FAVORITE_ENTRY_REGEX, 'Expected format "BASE-QUOTE:buy:sell"')
        .refine(
          (val) => {
            const match = FAVORITE_ENTRY_REGEX.exec(val);
            if (!match) return false;
            const buy = match[1];
            const sell = match[2];
            return (
              buy !== undefined &&
              sell !== undefined &&
              buy !== sell &&
              EXCHANGE_ID_SET.has(buy) &&
              EXCHANGE_ID_SET.has(sell)
            );
          },
          { message: 'Expected distinct valid exchanges in "BASE-QUOTE:buy:sell"' },
        ),
    )
    .max(100)
    .transform((items) => {
      const seen = new Set<string>();
      const deduped: string[] = [];
      for (const item of items) {
        const key = item.toUpperCase();
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(item);
      }
      return deduped;
    })
    .optional(),
});

export class UpdatePreferencesDto extends createZodDto(UpdatePreferencesSchema) {}
