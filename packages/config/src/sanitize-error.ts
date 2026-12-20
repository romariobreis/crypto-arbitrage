import { redactSecrets, stripAnsi } from './daily-file-logger.js';

const DEFAULT_MAX_LENGTH = 200;
const MAX_AGGREGATE_ERRORS = 5;
const CAUSE_SEPARATOR = ' | cause: ';
const URL_REGEX = /(?:https?|wss?|postgres(?:ql)?|rediss?):\/\/\S+/gi;

export interface SanitizeErrorOptions {
  secrets?: readonly (string | undefined)[];
  maxLength?: number;
}

function normalizeSecrets(secrets?: readonly (string | undefined)[]): readonly string[] {
  if (!secrets || secrets.length === 0) return [];
  const filtered: string[] = [];
  for (const s of secrets) {
    if (typeof s === 'string' && s.length >= 4) {
      filtered.push(s);
    }
  }
  return filtered;
}

function redactAndNormalize(raw: string, secrets: readonly string[]): string {
  let out = stripAnsi(raw).replace(URL_REGEX, '[url]');
  out = redactSecrets(out);
  for (const secret of secrets) {
    out = out.replaceAll(secret, '[redacted]');
  }
  return out.replace(/\s+/g, ' ').trim();
}

function capLength(text: string, maxLength: number): string {
  if (maxLength <= 0) return '';
  if (text.length <= maxLength) return text;
  if (maxLength <= 3) return text.slice(0, maxLength);
  return `${text.slice(0, maxLength - 3).trimEnd()}...`;
}

function formatWithCauseBudget(outer: string, cause: string, maxLength: number): string {
  if (!cause) return capLength(outer, maxLength);
  if (!outer) return capLength(cause, maxLength);

  const combined = `${outer}${CAUSE_SEPARATOR}${cause}`;
  if (combined.length <= maxLength) return combined;

  const available = maxLength - CAUSE_SEPARATOR.length;
  if (available <= 6) {
    return capLength(combined, maxLength);
  }

  const minCauseBudget = Math.min(cause.length, Math.floor(available * 0.4));
  const causeBudget = Math.min(cause.length, Math.max(minCauseBudget, available - outer.length));
  const outerBudget = available - causeBudget;

  if (outerBudget < 4) {
    const trimmedOuter = capLength(outer, Math.floor(available * 0.5));
    const trimmedCause = capLength(cause, available - trimmedOuter.length);
    return `${trimmedOuter}${CAUSE_SEPARATOR}${trimmedCause}`;
  }

  const trimmedOuter = capLength(outer, outerBudget);
  const trimmedCause = capLength(cause, causeBudget);
  return `${trimmedOuter}${CAUSE_SEPARATOR}${trimmedCause}`;
}

function extractMessageParts(
  err: unknown,
  secrets: readonly string[],
  seen: WeakSet<object>,
): { main: string; cause: string } {
  if (err === null || err === undefined) {
    return { main: '', cause: '' };
  }

  if (typeof err === 'object') {
    if (seen.has(err)) {
      return { main: '[circular]', cause: '' };
    }
    seen.add(err);
  }

  if (err instanceof Error) {
    const rawCode = (err as Error & { code?: unknown }).code;
    const code = typeof rawCode === 'string' && rawCode.trim() ? rawCode.trim() : undefined;
    const message = redactAndNormalize(err.message || '', secrets);

    let main = message;
    if (code) {
      if (!main) {
        main = `[${code}]`;
      } else if (!main.includes(code)) {
        main = `[${code}] ${main}`;
      }
    }

    if (err instanceof AggregateError && Array.isArray(err.errors)) {
      const slice = err.errors.slice(0, MAX_AGGREGATE_ERRORS);
      const formattedErrors: string[] = [];
      for (const item of slice) {
        const parts = extractMessageParts(item, secrets, seen);
        const text = parts.cause
          ? `${parts.main}${parts.main ? CAUSE_SEPARATOR : ''}${parts.cause}`
          : parts.main;
        if (text) {
          formattedErrors.push(text);
        }
      }
      if (err.errors.length > MAX_AGGREGATE_ERRORS) {
        formattedErrors.push(`(+${err.errors.length - MAX_AGGREGATE_ERRORS} more)`);
      }
      const aggSummary = formattedErrors.join('; ');
      if (aggSummary) {
        main = main ? `${main}: ${aggSummary}` : aggSummary;
      }
    }

    let cause = '';
    if ('cause' in err && err.cause !== undefined && err.cause !== null) {
      const causeParts = extractMessageParts(err.cause, secrets, seen);
      cause = causeParts.cause
        ? `${causeParts.main}${causeParts.main ? CAUSE_SEPARATOR : ''}${causeParts.cause}`
        : causeParts.main;
    }

    return { main, cause };
  }

  let str: string;
  try {
    str = String(err);
  } catch {
    return { main: '[unstringifiable error]', cause: '' };
  }

  return { main: redactAndNormalize(str, secrets), cause: '' };
}

export function sanitizeErrorMessage(err: unknown, options?: SanitizeErrorOptions): string {
  const maxLength = options?.maxLength ?? DEFAULT_MAX_LENGTH;
  const secrets = normalizeSecrets(options?.secrets);
  const seen = new WeakSet<object>();

  const { main, cause } = extractMessageParts(err, secrets, seen);
  const result = formatWithCauseBudget(main, cause, maxLength);
  return capLength(redactAndNormalize(result, secrets), maxLength);
}
