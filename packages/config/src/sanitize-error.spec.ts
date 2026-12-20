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

  it('redacts JSON, Basic auth, quoted KV, colon KV, and exchange auth headers', () => {
    const err = new Error(
      [
        '{"apiKey":"jsonKey123","secret":"jsonSec456"}',
        'Basic dXNlcjpwYXNz',
        'api_key="quotedVal1"',
        "password='quotedVal2'",
        'token: colonVal3',
        'ok-access-key: okxKeyVal',
        'ok-access-sign: okxSignVal',
        'ok-access-passphrase: okxPassVal',
        'x-bapi-api-key: bybitKeyVal',
        'x-bapi-sign: bybitSignVal',
        'cb-access-key: cbKeyVal',
        'cb-access-sign: cbSignVal',
        'cb-access-passphrase: cbPassVal',
        'kc-api-key: kcKeyVal',
        'kc-api-sign: kcSignVal',
        'kc-api-passphrase: kcPassVal',
        'x-mbx-apikey: binanceKeyVal',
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
      'okxKeyVal',
      'okxSignVal',
      'okxPassVal',
      'bybitKeyVal',
      'bybitSignVal',
      'cbKeyVal',
      'cbSignVal',
      'cbPassVal',
      'kcKeyVal',
      'kcSignVal',
      'kcPassVal',
      'binanceKeyVal',
    ]) {
      expect(result).not.toContain(leaked);
    }
    expect(result).toContain('Basic [REDACTED]');
    expect(result).toContain('api_key="[REDACTED]"');
    expect(result).toContain("password='[REDACTED]'");
    expect(result).toContain('token: [REDACTED]');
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
