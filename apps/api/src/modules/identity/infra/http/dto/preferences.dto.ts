import { z } from 'zod';
import { createZodDto } from '../../../../../common/pipes/zod-validation.pipe.js';

const DISABLED_ROUTE_REGEX = /^[a-z0-9_]+:[a-z0-9_]+$/;
const FAVORITE_ENTRY_REGEX = /^[A-Z0-9]+-[A-Z0-9]+(?::[a-z0-9_]+:[a-z0-9_]+)?$/;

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
        .regex(FAVORITE_ENTRY_REGEX, 'Expected format "BASE-QUOTE" or "BASE-QUOTE:buy:sell"'),
    )
    .max(100)
    .optional(),
});

export class UpdatePreferencesDto extends createZodDto(UpdatePreferencesSchema) {}
