import { redactSecrets, stripAnsi } from './daily-file-logger.js';

const DEFAULT_MAX_LENGTH = 200;
const MAX_AGGREGATE_ERRORS = 5;
const MAX_DEPTH = 10;
const CAUSE_SEPARATOR = ' | cause: ';
const URL_REGEX =
  /(?:https?|wss?|postgres(?:ql)?|rediss?|mongodb(?:\+srv)?|amqps?|mysql|mariadb|s?ftp):\/\/[^\s"',;}\\]+/gi;

export interface SanitizeErrorOptions {
  secrets?: readonly (string | undefined)[];
  maxLength?: number;
}

function safeGet(obj: object, prop: string): unknown {
  try {
    return (obj as Record<string, unknown>)[prop];
  } catch {
    return undefined;
  }
}

function safeHas(obj: object, prop: string): boolean {
  try {
    return prop in obj;
  } catch {
    return false;
  }
}

function normalizeSecrets(secrets?: readonly (string | undefined)[]): readonly string[] {
  if (!secrets || secrets.length === 0) return [];
  const filtered: string[] = [];
  for (const s of secrets) {
    if (typeof s === 'string' && s.length >= 4) {
      filtered.push(s);
    }
  }
  return filtered.sort((a, b) => b.length - a.length);
}

function redactAndNormalize(raw: string, secrets: readonly string[]): string {
  let out = redactSecrets(stripAnsi(raw)).replace(URL_REGEX, '[url]');
  for (const secret of secrets) {
    out = out.replaceAll(secret, '[redacted]');
  }
  return out.replace(/\s+/g, ' ').trim();
}

function sliceSafeUtf16(text: string, end: number): string {
  if (end <= 0) return '';
  if (end >= text.length) return text;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    return text.slice(0, end - 1);
  }
  return text.slice(0, end);
}

function capLength(text: string, maxLength: number): string {
  if (maxLength <= 0) return '';
  if (text.length <= maxLength) return text;
  if (maxLength <= 3) return sliceSafeUtf16(text, maxLength);
  return `${sliceSafeUtf16(text, maxLength - 3).trimEnd()}...`;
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
  depth = 0,
): { main: string; cause: string } {
  if (err === null || err === undefined) {
    return { main: '', cause: '' };
  }

  if (depth > MAX_DEPTH) {
    return { main: '[max-depth]', cause: '' };
  }

  if (typeof err === 'object') {
    if (seen.has(err)) {
      return { main: '[circular]', cause: '' };
    }
    seen.add(err);
  }

  if (err instanceof Error) {
    const rawCode = safeGet(err, 'code');
    const code =
      typeof rawCode === 'string' && rawCode.trim()
        ? redactAndNormalize(rawCode.trim(), secrets)
        : undefined;
    const rawMessage = safeGet(err, 'message');
    const message = typeof rawMessage === 'string' ? redactAndNormalize(rawMessage, secrets) : '';

    let main = message;
    if (code) {
      if (!main) {
        main = `[${code}]`;
      } else if (!main.includes(code)) {
        main = `[${code}] ${main}`;
      }
    }

    if (err instanceof AggregateError) {
      const rawErrors = safeGet(err, 'errors');
      if (Array.isArray(rawErrors)) {
        const slice = rawErrors.slice(0, MAX_AGGREGATE_ERRORS);
        const formattedErrors: string[] = [];
        for (const item of slice) {
          const parts = extractMessageParts(item, secrets, seen, depth + 1);
          const text = parts.cause
            ? `${parts.main}${parts.main ? CAUSE_SEPARATOR : ''}${parts.cause}`
            : parts.main;
          if (text) {
            formattedErrors.push(text);
          }
        }
        if (rawErrors.length > MAX_AGGREGATE_ERRORS) {
          formattedErrors.push(`(+${rawErrors.length - MAX_AGGREGATE_ERRORS} more)`);
        }
        const aggSummary = formattedErrors.join('; ');
        if (aggSummary) {
          main = main ? `${main}: ${aggSummary}` : aggSummary;
        }
      }
    }

    let cause = '';
    if (safeHas(err, 'cause')) {
      const rawCause = safeGet(err, 'cause');
      if (rawCause !== undefined && rawCause !== null) {
        const causeParts = extractMessageParts(rawCause, secrets, seen, depth + 1);
        cause = causeParts.cause
          ? `${causeParts.main}${causeParts.main ? CAUSE_SEPARATOR : ''}${causeParts.cause}`
          : causeParts.main;
      }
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
  const maxLength =
    options?.maxLength !== undefined &&
    Number.isFinite(options.maxLength) &&
    Math.floor(options.maxLength) >= 1
      ? Math.floor(options.maxLength)
      : DEFAULT_MAX_LENGTH;
  const secrets = normalizeSecrets(options?.secrets);
  const seen = new WeakSet<object>();

  const { main, cause } = extractMessageParts(err, secrets, seen, 0);
  const result = formatWithCauseBudget(main, cause, maxLength);
  return capLength(result, maxLength);
}
