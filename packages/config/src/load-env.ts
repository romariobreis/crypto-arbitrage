import { type ZodType, type ZodTypeDef } from 'zod';

const SECRET_KEY_PATTERN = /(SECRET|KEY|PASSWORD|TOKEN|PASSPHRASE|URI|DATABASE_URL)/i;

export class EnvValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvValidationError';
  }
}

function isSecretKey(key: string): boolean {
  return SECRET_KEY_PATTERN.test(key);
}

export function loadEnv<TOutput, TDef extends ZodTypeDef = ZodTypeDef, TInput = unknown>(
  schema: ZodType<TOutput, TDef, TInput>,
  rawEnv: Record<string, string | undefined> = process.env,
): TOutput {
  const result = schema.safeParse(rawEnv);
  if (result.success) {
    return result.data;
  }

  const issues = result.error.issues.map((issue) => {
    const key = issue.path.join('.') || '<root>';
    const rawVal = rawEnv[key];
    const hint =
      rawVal !== undefined && isSecretKey(key)
        ? '[REDACTED]'
        : rawVal === undefined
          ? 'missing'
          : 'invalid';
    return `  - ${key} (${hint}): ${issue.message}`;
  });

  throw new EnvValidationError(`Environment validation failed:\n${issues.join('\n')}`);
}
