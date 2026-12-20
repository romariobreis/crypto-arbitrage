import { describe, expect, it } from 'vitest';
import { sanitizeErrorMessage } from './sanitize-error.js';

describe('sanitizeErrorMessage', () => {
  it('handles cyclic error causes without infinite recursion', () => {
    const outer = new Error('outer failure');
    const inner = new Error('inner failure', { cause: outer });
    (outer as Error & { cause?: unknown }).cause = inner;

    const result = sanitizeErrorMessage(outer);
    expect(result).toContain('outer failure');
    expect(result).toContain('inner failure');
    expect(result).toContain('[circular]');
  });

  it('handles cyclic AggregateError without infinite recursion', () => {
    const agg = new AggregateError([], 'aggregate boom');
    agg.errors.push(new Error('leaf error'), agg);

    const result = sanitizeErrorMessage(agg);
    expect(result).toContain('aggregate boom');
    expect(result).toContain('leaf error');
    expect(result).toContain('[circular]');
  });

  it('slices AggregateError to first 5 errors and appends (+N more)', () => {
    const errors = Array.from({ length: 8 }, (_, i) => new Error(`err-${i + 1}`));
    const agg = new AggregateError(errors, 'many failures');

    const result = sanitizeErrorMessage(agg, { maxLength: 500 });
    expect(result).toContain('err-1');
    expect(result).toContain('err-5');
    expect(result).not.toContain('err-6');
    expect(result).not.toContain('err-8');
    expect(result).toContain('(+3 more)');
  });

  it('handles Object.create(null) without crashing', () => {
    const nullProto = Object.create(null);
    nullProto.detail = 'no prototype';

    expect(() => sanitizeErrorMessage(nullProto)).not.toThrow();
    expect(sanitizeErrorMessage(nullProto)).toBe('[unstringifiable error]');
  });

  it('preserves err.code as [CODE] even when err.message is non-empty', () => {
    const err = new Error('connect failed') as Error & { code?: string };
    err.code = 'ECONNREFUSED';

    expect(sanitizeErrorMessage(err)).toBe('[ECONNREFUSED] connect failed');
  });

  it('does not duplicate err.code when already present in message', () => {
    const err = new Error('socket ETIMEDOUT after 5s') as Error & { code?: string };
    err.code = 'ETIMEDOUT';

    expect(sanitizeErrorMessage(err)).toBe('socket ETIMEDOUT after 5s');
  });

  it('preserves cause details when outer message exceeds maxLength (default 200)', () => {
    const outer = new Error(`outer-${'x'.repeat(260)}`, {
      cause: new Error('root cause ECONNREFUSED'),
    });

    const result = sanitizeErrorMessage(outer);
    expect(result.length).toBeLessThanOrEqual(200);
    expect(result).toContain('root cause ECONNREFUSED');
    expect(result).toContain('...');
  });

  it('redacts https://, http://, wss://, ws://, postgresql://, postgres://, redis://, rediss:// URLs', () => {
    const err = new Error(
      'failed https://user:pass@api.example.com/v1 http://a.b wss://ws.example.com/stream ws://local:80 postgresql://u:p@db/main postgres://u:p@db2/main redis://:pw@r:6379 rediss://:pw@r2:6380',
    );

    const result = sanitizeErrorMessage(err, { maxLength: 500 });
    expect(result).not.toMatch(/(?:https?|wss?|postgres(?:ql)?|rediss?):\/\//i);
    expect(result).not.toContain('pass');
    expect(result).not.toContain('api.example.com');
    expect(result).not.toContain('ws.example.com');
    expect(result.match(/\[url\]/g)?.length).toBe(8);
  });

  it('strips ANSI escape sequences and collapses whitespace', () => {
    const err = new Error('\x1b[31mError:\x1b[0m   too\tmany\n   spaces');
    expect(sanitizeErrorMessage(err)).toBe('Error: too many spaces');
  });

  it('redacts JSON, Basic auth, quoted KV, and colon KV', () => {
    const err = new Error(
      [
        '{"apiKey":"jsonKey123","secret":"jsonSec456"}',
        'Basic dXNlcjpwYXNz',
        'api_key="quotedVal1"',
        "password='quotedVal2'",
        'token: colonVal3',
      ].join(' '),
    );

    const result = sanitizeErrorMessage(err, { maxLength: 1000 });
    for (const leaked of [
      'jsonKey123',
      'jsonSec456',
      'dXNlcjpwYXNz',
      'quotedVal1',
      'quotedVal2',
      'colonVal3',
    ]) {
      expect(result).not.toContain(leaked);
    }
    expect(result).toContain('Basic [REDACTED]');
    expect(result).toContain('api_key="[REDACTED]"');
    expect(result).toContain("password='[REDACTED]'");
    expect(result).toContain('token: [REDACTED]');
  });

  it.each([
    ['ok-access-key', 'okxKeyVal'],
    ['ok-access-sign', 'okxSignVal'],
    ['ok-access-passphrase', 'okxPassVal'],
    ['x-bapi-api-key', 'bybitKeyVal'],
    ['x-bapi-sign', 'bybitSignVal'],
    ['cb-access-key', 'cbKeyVal'],
    ['cb-access-sign', 'cbSignVal'],
    ['cb-access-passphrase', 'cbPassVal'],
    ['kc-api-key', 'kcKeyVal'],
    ['kc-api-sign', 'kcSignVal'],
    ['kc-api-passphrase', 'kcPassVal'],
    ['x-mbx-apikey', 'binanceKeyVal'],
    ['x-mexc-apikey', 'mexcKeyVal'],
    ['api-sign', 'krakenSignVal'],
    ['access-key', 'bitgetKeyVal'],
    ['access-sign', 'bitgetSignVal'],
    ['access-passphrase', 'bitgetPassVal'],
    ['proxy-authorization', 'Basic proxyVal'],
  ])('redacts %s auth header on its own line', (header, value) => {
    const result = sanitizeErrorMessage(new Error(`${header}: ${value}`), { maxLength: 200 });
    expect(result).toBe(`${header}: [REDACTED]`);
    expect(result).not.toContain(value);
  });

  it('preserves | cause: ETIMEDOUT when outer message has Authorization: Bearer header', () => {
    const err = new Error('Authorization: Bearer secretTok999', {
      cause: new Error('ETIMEDOUT'),
    });

    const result = sanitizeErrorMessage(err);
    expect(result).toBe('Authorization: [REDACTED] | cause: ETIMEDOUT');
    expect(result).not.toContain('secretTok999');
  });

  it('sanitizes err.code containing a >200-char secret without leaking prefix', () => {
    const longSecret = `SECRET_${'A'.repeat(240)}`;
    const err = new Error('request failed') as Error & { code?: string };
    err.code = `api_key=${longSecret}`;

    const result = sanitizeErrorMessage(err);
    expect(result).not.toContain('SECRET_AAAA');
    expect(result).toContain('api_key=[REDACTED]');
  });

  it('caps deep non-cyclic cause chains at MAX_DEPTH with [max-depth]', () => {
    let current = new Error('leaf-15');
    for (let i = 14; i >= 0; i--) {
      current = new Error(`level-${i}`, { cause: current });
    }

    const result = sanitizeErrorMessage(current, { maxLength: 1000 });
    expect(result).toContain('[max-depth]');
    expect(result).not.toContain('leaf-15');
  });

  it('handles throwing getters on message, code, and cause without crashing', () => {
    const err = new Error('safe');
    Object.defineProperty(err, 'message', {
      get() {
        throw new Error('message getter boom');
      },
    });
    Object.defineProperty(err, 'code', {
      get() {
        throw new Error('code getter boom');
      },
    });
    Object.defineProperty(err, 'cause', {
      get() {
        throw new Error('cause getter boom');
      },
    });

    expect(() => sanitizeErrorMessage(err)).not.toThrow();
    expect(sanitizeErrorMessage(err)).toBe('');
  });

  it('normalizes invalid maxLength values to default 200', () => {
    const err = new Error('x'.repeat(300));
    expect(sanitizeErrorMessage(err, { maxLength: 0 }).length).toBe(200);
    expect(sanitizeErrorMessage(err, { maxLength: -10 }).length).toBe(200);
    expect(sanitizeErrorMessage(err, { maxLength: Number.NaN }).length).toBe(200);
    expect(sanitizeErrorMessage(err, { maxLength: Number.POSITIVE_INFINITY }).length).toBe(200);
  });

  it('does not split UTF-16 surrogate pairs when truncating', () => {
    const err = new Error('🚀'.repeat(10));
    const result = sanitizeErrorMessage(err, { maxLength: 10 });
    expect(result.length).toBeLessThanOrEqual(10);
    // Ensure no lone high surrogate at end of trimmed content before '...'
    const beforeEllipsis = result.endsWith('...') ? result.slice(0, -3) : result;
    const lastCode = beforeEllipsis.charCodeAt(beforeEllipsis.length - 1);
    expect(lastCode >= 0xd800 && lastCode <= 0xdbff).toBe(false);
  });

  it('redacts explicit options.secrets (length >= 4) outside any URL and ignores short secrets', () => {
    const err = new Error(
      'request failed for value superSecretValue99 with tag abc and superSecretValue99',
    );
    const result = sanitizeErrorMessage(err, {
      secrets: ['superSecretValue99', 'abc', undefined, ''],
    });

    expect(result).not.toContain('superSecretValue99');
    expect(result).toContain('[redacted]');
    expect(result).toContain('abc');
  });
});
