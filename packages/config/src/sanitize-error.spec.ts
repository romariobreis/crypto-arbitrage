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
    ['ok-access-key', 'okxKeyVal part2'],
    ['ok-access-sign', 'okxSignVal part2'],
    ['ok-access-passphrase', 'okxPassVal, extra;part'],
    ['x-bapi-api-key', 'bybitKeyVal part2'],
    ['x-bapi-sign', 'bybitSignVal part2'],
    ['cb-access-key', 'cbKeyVal part2'],
    ['cb-access-sign', 'cbSignVal part2'],
    ['cb-access-passphrase', 'cbPassVal part2'],
    ['kc-api-key', 'kcKeyVal part2'],
    ['kc-api-sign', 'kcSignVal part2'],
    ['kc-api-passphrase', 'kcPassVal part2'],
    ['x-mbx-apikey', 'binanceKeyVal part2'],
    ['x-mexc-apikey', 'mexcKeyVal part2'],
    ['x-api-key', 'xakVal part2'],
    ['api-key', 'apiKeyVal part2'],
    ['api-sign', 'krakenSignVal part2'],
    ['access-key', 'bitgetKeyVal part2'],
    ['access-sign', 'bitgetSignVal part2'],
    ['access-passphrase', 'bitgetPassVal part2'],
    ['SIGN', 'gateSignVal part2'],
    ['proxy-authorization', 'Digest proxyVal part2'],
  ])('redacts %s auth header with multi-token value', (header, value) => {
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
    expect(result).toContain('level-10');
    expect(result).not.toContain('level-11');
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
    expect(sanitizeErrorMessage(err, { maxLength: 0.5 }).length).toBe(200);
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

  it('redacts explicit options.secrets (length >= 4) sorted longest-first and ignores short secrets', () => {
    const err = new Error(
      'request failed for value superSecretValue99 with tag abc and superSecret_extended',
    );
    const result = sanitizeErrorMessage(err, {
      secrets: ['superSecret', 'superSecretValue99', 'superSecret_extended', 'abc', undefined, ''],
    });

    expect(result).not.toContain('superSecret');
    expect(result).not.toContain('Value99');
    expect(result).not.toContain('_extended');
    expect(result).toContain('[redacted]');
    expect(result).toContain('abc');
  });

  it('redacts secrets before URL_REGEX without eating JSON delimiters', () => {
    const err = new Error('{"url":"https://api.example.com/v1","secret":"first second"}');
    const result = sanitizeErrorMessage(err, { maxLength: 500 });
    expect(result).toBe('{"url":"[url]","secret":"[REDACTED]"}');
    expect(result).not.toContain('first second');

    const bearerUrl = sanitizeErrorMessage(new Error('Authorization: Bearer https://tok.example'));
    expect(bearerUrl).toBe('Authorization: [REDACTED]');
    expect(bearerUrl).not.toContain('tok.example');

    const kvUrl = sanitizeErrorMessage(new Error('api_key=https://tok.example&ok=1'));
    expect(kvUrl).toBe('api_key=[REDACTED]&ok=1');
  });

  it('redacts additional URL schemes (mongodb, amqp, mysql, mariadb, ftp, sftp)', () => {
    const err = new Error(
      'urls mongodb://u:p@m1 mongodb+srv://u:p@m2 amqps://u:p@q1 mysql://u:p@db1 mariadb://u:p@db2 ftp://u:p@f1 sftp://u:p@f2',
    );
    const result = sanitizeErrorMessage(err, { maxLength: 500 });
    expect(result.match(/\[url\]/g)?.length).toBe(7);
  });

  it('preserves literal | cause: inside err.message', () => {
    const err = new Error('Authorization: Bearer tok123 | cause: inner literal');
    expect(sanitizeErrorMessage(err)).toBe('Authorization: [REDACTED] | cause: inner literal');
  });

  it('handles non-string message, Proxy throwing has trap, and AggregateError throwing errors getter', () => {
    const nonStringMsg = new Error('initial');
    Object.defineProperty(nonStringMsg, 'message', { value: 12345 });
    Object.defineProperty(nonStringMsg, 'code', { value: 'E_NUM' });
    expect(sanitizeErrorMessage(nonStringMsg)).toBe('[E_NUM]');

    const proxyErr = new Proxy(new Error('proxy boom'), {
      has(target, prop) {
        if (prop === 'cause') {
          throw new Error('has trap boom');
        }
        return Reflect.has(target, prop);
      },
    });
    expect(sanitizeErrorMessage(proxyErr)).toBe('proxy boom');

    const badAgg = new AggregateError([], 'agg boom');
    Object.defineProperty(badAgg, 'errors', {
      get() {
        throw new Error('errors getter boom');
      },
    });
    expect(sanitizeErrorMessage(badAgg)).toBe('agg boom');
  });

  it('handles null/undefined, primitive errors, tiny maxLength, empty outer with cause, and AggregateError item causes', () => {
    expect(sanitizeErrorMessage(null)).toBe('');
    expect(sanitizeErrorMessage(undefined)).toBe('');
    expect(sanitizeErrorMessage('plain failure')).toBe('plain failure');
    expect(sanitizeErrorMessage(42)).toBe('42');

    expect(sanitizeErrorMessage(new Error('abcdef'), { maxLength: 3 })).toBe('abc');
    expect(
      sanitizeErrorMessage(new Error('outer long', { cause: new Error('inner') }), {
        maxLength: 12,
      }),
    ).toHaveLength(12);
    expect(sanitizeErrorMessage(new Error('', { cause: new Error('only cause') }))).toBe(
      'only cause',
    );
    expect(
      sanitizeErrorMessage(new Error('ok', { cause: new Error('bad') }), { maxLength: 20 }),
    ).toBe('ok | cause: bad');

    const aggWithCause = new AggregateError(
      [new Error('leaf', { cause: new Error('leaf-cause') }), new Error('plain')],
      'agg',
    );
    expect(sanitizeErrorMessage(aggWithCause, { maxLength: 200 })).toBe(
      'agg: leaf | cause: leaf-cause; plain',
    );
  });
});
