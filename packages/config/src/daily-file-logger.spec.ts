import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachDailyFileLogging,
  DailyFileLogWriter,
  redactSecrets,
  stripAnsi,
} from './daily-file-logger.js';

function utcDateOffset(base: Date, daysOffset: number): string {
  const ms =
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()) +
    daysOffset * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

describe('stripAnsi', () => {
  it('removes ANSI color and style escape codes', () => {
    const input = '\x1b[32m[api]\x1b[0m \x1b[1;31merror\x1b[0m occurred';
    expect(stripAnsi(input)).toBe('[api] error occurred');
  });

  it('removes OSC sequences and control characters', () => {
    const input =
      '\x1b]0;window title\x07ok\x1b]8;;https://example.com\x1b\\link\x00\x08\x0b\x0c\x1f\x7f\t\n';
    expect(stripAnsi(input)).toBe('oklink\t\n');
  });

  it('returns plain text unchanged', () => {
    expect(stripAnsi('plain log line')).toBe('plain log line');
  });
});

describe('redactSecrets', () => {
  it('redacts Bearer tokens, URL credentials, and key/value secrets', () => {
    const input = [
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def',
      'postgres://alice:s3cr3tPass@db.internal:5432/app',
      'redis://:supersecret@redis:6379',
      'api_key=MYKEY123 api-key=OTHER secret=TOPSECRET token=TOK1 password=PW1 signature=SIG999',
      'url?api_key=QKEY&signature=QSIG&cookie=session123',
      '{"apiKey":"abc123","passphrase":"p1","normal":"ok"}',
      'Authorization: Basic xyz987',
    ].join('\n');

    const redacted = redactSecrets(input);
    expect(redacted).toContain('Authorization: [REDACTED]');
    expect(redacted).toContain('postgres://[REDACTED]@db.internal:5432/app');
    expect(redacted).toContain('redis://[REDACTED]@redis:6379');
    expect(redacted).toContain('api_key=[REDACTED]');
    expect(redacted).toContain('signature=[REDACTED]');
    expect(redacted).toContain('cookie=[REDACTED]');
    expect(redacted).toContain('"apiKey":"[REDACTED]"');
    expect(redacted).toContain('"passphrase":"[REDACTED]"');
    expect(redacted).toContain('"normal":"ok"');
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(redacted).not.toContain('s3cr3tPass');
    expect(redacted).not.toContain('supersecret');
    expect(redacted).not.toContain('MYKEY123');
    expect(redacted).not.toContain('SIG999');
    expect(redacted).not.toContain('QKEY');
    expect(redacted).not.toContain('QSIG');
    expect(redacted).not.toContain('session123');
    expect(redacted).not.toContain('abc123');
    expect(redacted).not.toContain('xyz987');
  });

  it('redacts Basic auth, quoted KV, and colon KV', () => {
    const input = [
      'auth failed Basic c2VjcmV0OnBhc3M=',
      'api_key="my quoted key" secret=\'my single quoted\' token: colonToken123',
    ].join('\n');

    const redacted = redactSecrets(input);
    expect(redacted).toContain('Basic [REDACTED]');
    expect(redacted).toContain('api_key="[REDACTED]"');
    expect(redacted).toContain("secret='[REDACTED]'");
    expect(redacted).toContain('token: [REDACTED]');
    for (const secret of [
      'c2VjcmV0OnBhc3M=',
      'my quoted key',
      'my single quoted',
      'colonToken123',
    ]) {
      expect(redacted).not.toContain(secret);
    }
  });

  it.each([
    ['ok-access-key', 'okk1 extra'],
    ['ok-access-sign', 'oks1 extra'],
    ['ok-access-passphrase', 'okp1, extra;part'],
    ['x-bapi-api-key', 'bk1 extra'],
    ['x-bapi-sign', 'bs1 extra'],
    ['cb-access-key', 'ck1 extra'],
    ['cb-access-sign', 'cs1 extra'],
    ['cb-access-passphrase', 'cp1 extra'],
    ['kc-api-key', 'kk1 extra'],
    ['kc-api-sign', 'ks1 extra'],
    ['kc-api-passphrase', 'kp1 extra'],
    ['x-mbx-apikey', 'mbx1 extra'],
    ['x-mexc-apikey', 'mexc1 extra'],
    ['x-api-key', 'xak1 extra'],
    ['api-key', 'ak1 part2'],
    ['api-sign', 'krsign1 extra'],
    ['access-key', 'bgkey1 extra'],
    ['access-sign', 'bgsign1 extra'],
    ['access-passphrase', 'bgpass1 extra'],
    ['SIGN', 'gateSign1 extra'],
    ['proxy-authorization', 'Digest proxyCred123 extra'],
  ])('redacts %s auth header with multi-token value', (header, value) => {
    const redacted = redactSecrets(`${header}: ${value}`);
    expect(redacted).toBe(`${header}: [REDACTED]`);
    expect(redacted).not.toContain(value);
  });

  it('redacts prefixed keys, passwd/pwd/sig, and URL-encoded %3D/%26 query strings', () => {
    const input = [
      'access_token=AT_123',
      'client_secret=CS_456',
      'api_secret=AS_789',
      'refresh_token=RT_101',
      'private_key=PK_202',
      'passwd=PW_303 pwd=PW_404 sig=SIG_505',
      'https://example.com/cb?api_key%3DQENC_KEY%26signature%3DQENC_SIG%26ok=1',
    ].join('\n');

    const redacted = redactSecrets(input);
    for (const secret of [
      'AT_123',
      'CS_456',
      'AS_789',
      'RT_101',
      'PK_202',
      'PW_303',
      'PW_404',
      'SIG_505',
      'QENC_KEY',
      'QENC_SIG',
    ]) {
      expect(redacted).not.toContain(secret);
    }
    expect(redacted).toContain('api_key%3D[REDACTED]%26signature%3D[REDACTED]%26ok=1');
  });

  it('redacts JSON values with escaped quotes and stringified escaped JSON', () => {
    const withEscapedQuote = JSON.stringify({ api_key: 'foo"bar\\baz', ok: true });
    const redactedJson = redactSecrets(withEscapedQuote);
    expect(redactedJson).toBe('{"api_key":"[REDACTED]","ok":true}');

    const nestedEscaped = JSON.stringify({
      reason: JSON.stringify({
        access_token: 'nestedTok123',
        client_secret: 'nested"Sec456',
        note: 'keep',
      }),
    });
    const redactedNested = redactSecrets(nestedEscaped);
    expect(redactedNested).not.toContain('nestedTok123');
    expect(redactedNested).not.toContain('nested\\"Sec456');
    expect(redactedNested).not.toContain('Sec456');
    expect(redactedNested).toContain('keep');
  });

  it('redacts multi-cookie Cookie and Set-Cookie headers while preserving | cause:', () => {
    const cookieLine = 'Cookie: sid=FAKE_1; auth=FAKE_2';
    const redactedCookie = redactSecrets(cookieLine);
    expect(redactedCookie).toBe('Cookie: [REDACTED]');
    expect(redactedCookie).not.toContain('FAKE_1');
    expect(redactedCookie).not.toContain('FAKE_2');

    const setCookieLine = 'Set-Cookie: sid=FAKE_3; HttpOnly; Path=/ | cause: ECONNRESET';
    const redactedSetCookie = redactSecrets(setCookieLine);
    expect(redactedSetCookie).toBe('Set-Cookie: [REDACTED] | cause: ECONNRESET');
  });

  it('preserves | cause: after Authorization: Bearer header', () => {
    const line = 'Authorization: Bearer tok123 | cause: ETIMEDOUT';
    expect(redactSecrets(line)).toBe('Authorization: [REDACTED] | cause: ETIMEDOUT');
  });

  it('avoids ReDoS on long URL credential-like prefix', () => {
    const payload = `http://${'a:'.repeat(20000)}`;
    const start = performance.now();
    const result = redactSecrets(payload);
    const elapsedMs = performance.now() - start;

    expect(elapsedMs).toBeLessThan(200);
    expect(result).toBe(payload);
  });

  it('preserves trailing backslash closing quote in escaped and double-escaped JSON', () => {
    const nestedTrailing = JSON.stringify({
      reason: JSON.stringify({ api_key: 'abc\\', note: 'keep' }),
    });
    const redactedNested = redactSecrets(nestedTrailing);
    expect(redactedNested).toBe(
      JSON.stringify({
        reason: JSON.stringify({ api_key: '[REDACTED]', note: 'keep' }),
      }),
    );

    const doubleEscaped =
      '{\\\\\\"secret\\\\\\":\\\\\\"topSec123\\\\\\",\\\\\\"note\\\\\\":\\\\\\"keep\\\\\\"}';
    const redactedDouble = redactSecrets(doubleEscaped);
    expect(redactedDouble).toBe(
      '{\\\\\\"secret\\\\\\":\\\\\\"[REDACTED]\\\\\\",\\\\\\"note\\\\\\":\\\\\\"keep\\\\\\"}',
    );

    const doubleEscapedTrailing =
      '{\\\\\\"secret\\\\\\":\\\\\\"abc\\\\\\\\\\\\\\\\\\\\\\",\\\\\\"note\\\\\\":\\\\\\"keep\\\\\\"}';
    const start = performance.now();
    const redactedDoubleTrailing = redactSecrets(doubleEscapedTrailing);
    expect(performance.now() - start).toBeLessThan(50);
    expect(redactedDoubleTrailing).toBe(
      '{\\\\\\"secret\\\\\\":\\\\\\"[REDACTED]\\\\\\",\\\\\\"note\\\\\\":\\\\\\"keep\\\\\\"}',
    );
  });

  it('avoids exponential and quadratic ReDoS across all secret regexes', () => {
    const cases: Array<[string, string, number]> = [
      ['escaped json backslashes', '\\"secret\\":\\"' + '\\'.repeat(40) + 'X', 50],
      [
        'double escaped json backslashes',
        '\\\\\\"secret\\\\\\":\\\\\\"' + '\\'.repeat(40) + 'X',
        50,
      ],
      ['json array unclosed empty quotes', '{"token":[' + '""'.repeat(30), 50],
      ['json array repeated open', '"token":['.repeat(5000), 50],
      ['long identifier', 'a'.repeat(20000) + '!', 100],
      ['long url-like string', '://' + 'a'.repeat(20000) + ':' + 'b'.repeat(20000), 100],
      ['cookie spaces', 'Cookie: a' + ' '.repeat(20000) + 'b', 100],
      ['authorization spaces', 'Authorization: a' + ' '.repeat(20000) + 'b', 100],
    ];

    for (const [, payload, budgetMs] of cases) {
      const start = performance.now();
      redactSecrets(payload);
      expect(performance.now() - start).toBeLessThan(budgetMs);
    }
  });

  it('does not eat JSON delimiters with Bearer/Basic and avoids false positive plain English basic', () => {
    expect(redactSecrets('{"auth":"Bearer tok123","note":"keep"}')).toBe(
      '{"auth":"Bearer [REDACTED]","note":"keep"}',
    );
    expect(redactSecrets('{"auth":"Basic dXNlcjpw","note":"keep"}')).toBe(
      '{"auth":"Basic [REDACTED]","note":"keep"}',
    );
    expect(redactSecrets('BASIC dXNlcjpwYXNz')).toBe('Basic [REDACTED]');
    expect(redactSecrets('Basic validation failed')).toBe('Basic validation failed');
    expect(redactSecrets('basic validation failed')).toBe('basic validation failed');
    expect(redactSecrets('Authorization: Basic dXNlcjpw')).toBe('Authorization: [REDACTED]');
  });

  it('redacts URL credentials containing @, nested schemes, #, and / in O(n)', () => {
    expect(redactSecrets('https://user:p@ss@example.com/path')).toBe(
      'https://[REDACTED]@example.com/path',
    );
    expect(redactSecrets('https://user:http://pass@example.com')).toBe(
      'https://[REDACTED]@example.com',
    );
    expect(redactSecrets('postgres://user:p#ss@db:5432/app')).toBe(
      'postgres://[REDACTED]@db:5432/app',
    );
    expect(redactSecrets('redis://:p/ss@cache:6379')).toBe('redis://[REDACTED]@cache:6379');
    expect(redactSecrets('https://example.com/no-creds')).toBe('https://example.com/no-creds');
  });

  it('redacts multiline escaped JSON and quoted KV values', () => {
    expect(redactSecrets('{"secret":"line1\\\nline2","note":"keep"}')).toBe(
      '{"secret":"[REDACTED]","note":"keep"}',
    );
    expect(redactSecrets('api_key="line1\\\nline2"')).toBe('api_key="[REDACTED]"');
  });

  it('stops header and cookie redaction at JSON delimiters, newlines, and | cause:', () => {
    expect(redactSecrets('{"msg":"Authorization: Bearer tok123","note":"keep"}')).toBe(
      '{"msg":"Authorization: [REDACTED]","note":"keep"}',
    );
    expect(redactSecrets('{"msg":"Cookie: sid=123","note":"keep"}')).toBe(
      '{"msg":"Cookie: [REDACTED]","note":"keep"}',
    );
    expect(redactSecrets('Cookie:\npublic_msg: hello')).toBe('Cookie:\npublic_msg: hello');
    expect(redactSecrets('Cookie:   | cause: ETIMEDOUT')).toBe('Cookie:   | cause: ETIMEDOUT');
  });

  it('handles unclosed strings and escaped quotes inside JSON secret arrays safely', () => {
    expect(redactSecrets('{"token":["a\\"b","c"]}')).toBe('{"token":["[REDACTED]","[REDACTED]"]}');
    expect(redactSecrets('{"token":["unclosed')).toBe('{"token":["[REDACTED]');
    expect(redactSecrets('{"token":["trailing\\')).toBe('{"token":["[REDACTED]');
    expect(redactSecrets('{"token":[123, "sec"]}')).toBe('{"token":[123, "[REDACTED]"]}');
    expect(redactSecrets('{"token":["ok"]')).toBe('{"token":["[REDACTED]"]');
    expect(redactSecrets('{"token":["ok"')).toBe('{"token":["[REDACTED]"');
    expect(redactSecrets('{"tokens":["secret1","secret2"')).toBe(
      '{"tokens":["[REDACTED]","[REDACTED]"',
    );
    expect(redactSecrets('{"tokens":["secret1","secret2')).toBe(
      '{"tokens":["[REDACTED]","[REDACTED]',
    );
  });

  it('redacts opposite/escaped quotes, URL passwords with /?#, JSON arrays, single-quoted dicts, extra keys, and double-encoded params', () => {
    expect(redactSecrets(`api_key="a'b\\"c" secret='d"e\\'f'`)).toBe(
      `api_key="[REDACTED]" secret='[REDACTED]'`,
    );
    expect(redactSecrets('https://user:p/a?b#c@example.com/path')).toBe(
      'https://[REDACTED]@example.com/path',
    );
    expect(redactSecrets('{"Set-Cookie":["sid=FAKE1; HttpOnly"]}')).toBe(
      '{"Set-Cookie":["[REDACTED]"]}',
    );
    expect(redactSecrets('{"ok-access-key":["FAKE_KEY"]}')).toBe(
      '{"ok-access-key":["[REDACTED]"]}',
    );
    expect(redactSecrets(`{'apiKey': 'secret123', 'note': 'keep'}`)).toBe(
      `{'apiKey': '[REDACTED]', 'note': 'keep'}`,
    );
    expect(redactSecrets('ok-access-passphrase: my,pass;word | cause: ETIMEDOUT')).toBe(
      'ok-access-passphrase: [REDACTED] | cause: ETIMEDOUT',
    );
    expect(redactSecrets('sign=gate456 session_id=sess789 csrf=csrf012 csrf_token=ctok345')).toBe(
      'sign=[REDACTED] session_id=[REDACTED] csrf=[REDACTED] csrf_token=[REDACTED]',
    );
    expect(redactSecrets('cb?api_key%253DQENC2%2526signature%253DSIG2%2526ok=1')).toBe(
      'cb?api_key%253D[REDACTED]%2526signature%253D[REDACTED]%2526ok=1',
    );
    expect(redactSecrets('{"token":[\'singleTok\',"doubleTok"]}')).toBe(
      '{"token":[\'[REDACTED]\',"[REDACTED]"]}',
    );
  });

  it('redacts token-only and pipe URL credentials without over-redacting or O(n^2) DoS', () => {
    expect(redactSecrets('https://ghp_secret123@github.com/org/repo.git')).toBe(
      'https://[REDACTED]@github.com/org/repo.git',
    );
    expect(redactSecrets('https://user:pa|ss@host.com/path')).toBe(
      'https://[REDACTED]@host.com/path',
    );
    expect(redactSecrets('https://a:b,https://u@d.com')).toBe(
      'https://a:b,https://[REDACTED]@d.com',
    );
    expect(redactSecrets('https://example.com/@user')).toBe('https://example.com/@user');

    const dosPayload = '@' + ' ://abcdef'.repeat(40000);
    const start = performance.now();
    redactSecrets(dosPayload);
    expect(performance.now() - start).toBeLessThan(100);
  });

  it('redacts nested, multiline, escaped, and malformed secret JSON arrays without skipping later keys', () => {
    expect(redactSecrets('{"tokens":[["nested-a",{"k":"v"}],"b"]}')).toBe(
      '{"tokens":[["[REDACTED]",{"k":"[REDACTED]"}],"[REDACTED]"]}',
    );
    expect(redactSecrets('{\n  "tokens"\n  :\n  [\n    "multi-line-tok"\n  ]\n}')).toBe(
      '{\n  "tokens"\n  :\n  [\n    "[REDACTED]"\n  ]\n}',
    );
    expect(redactSecrets('{"msg":"{\\"tokens\\":[\\"my-secret-token\\"]}"}')).toBe(
      '{"msg":"{\\"tokens\\":[\\"[REDACTED]\\"]}"}',
    );
    expect(
      redactSecrets('{"msg":"{\\"tokens\\":[{\\"val\\":\\"nested-esc\\"}],\\"ok\\":1}"}'),
    ).toBe('{"msg":"{\\"tokens\\":[{\\"val\\":\\"[REDACTED]\\"}],\\"ok\\":1}"}');
    const malformed = '{"tokens":["unclosed], "apiKeys":["real-key-1"]}';
    expect(redactSecrets(malformed)).toBe('{"tokens":["[REDACTED]], "apiKeys":["[REDACTED]"]}');
    expect(redactSecrets('{"tokens":["unclosed], "apiKeys":["real-key-1"], "k":"}"}')).toBe(
      '{"tokens":["[REDACTED]], "apiKeys":["[REDACTED]"], "k":"}"}',
    );
    expect(redactSecrets('{"tokens":["sec1"},"other":"ok"}')).toBe(
      '{"tokens":["[REDACTED]"},"other":"ok"}',
    );
  });

  it('redacts trailing backslashes, single quotes, double-escaped, and >16 malformed JSON arrays', () => {
    const trailingBsEscaped = JSON.stringify({
      msg: JSON.stringify({ tokens: ['abc\\', 'secret2'] }),
    });
    expect(redactSecrets(trailingBsEscaped)).toBe(
      JSON.stringify({ msg: JSON.stringify({ tokens: ['[REDACTED]', '[REDACTED]'] }) }),
    );

    const escapedQuoteInside = JSON.stringify({
      msg: JSON.stringify({ tokens: ['abc"', 'abc\\"', 'secret3'] }),
    });
    expect(redactSecrets(escapedQuoteInside)).toBe(
      JSON.stringify({
        msg: JSON.stringify({ tokens: ['[REDACTED]', '[REDACTED]', '[REDACTED]'] }),
      }),
    );

    expect(redactSecrets('{"msg":"{\\"tokens\\":[\\\'super-secret\\\']}"}')).toBe(
      '{"msg":"{\\"tokens\\":[\\\'[REDACTED]\\\']}"}',
    );
    expect(redactSecrets('{"msg":"{\\"tokens\\":[\'super-secret\']}"}')).toBe(
      '{"msg":"{\\"tokens\\":[\'[REDACTED]\']}"}',
    );
    expect(
      redactSecrets('{"a":"{\\"b\\":\\"{\\\\\\"tokens\\\\\\":[\\\\\\"super-secret\\\\\\"]}\\"}"}'),
    ).toBe('{"a":"{\\"b\\":\\"{\\\\\\"tokens\\\\\\":[\\\\\\"[REDACTED]\\\\\\"]}\\"}"}');

    const manyMalformed = '{"tokens":["u""'.repeat(17) + '{"apiKeys":["REAL_SECRET"]}"';
    const redactedMany = redactSecrets(manyMalformed);
    expect(redactedMany).not.toContain('REAL_SECRET');
    expect(redactedMany).toContain('"apiKeys":["[REDACTED]"]');
  });

  it('handles trailing backslashes, nested escaped quotes, braces, and JSON array values in headers', () => {
    expect(redactSecrets('{"msg":"Cookie: sid=abc\\\\","note":"keep"}')).toBe(
      '{"msg":"Cookie: [REDACTED]","note":"keep"}',
    );
    expect(redactSecrets('{"msg":"Cookie: sid=abc\\\\"}')).toBe('{"msg":"Cookie: [REDACTED]"}');
    expect(redactSecrets('{"msg":"{\\"err\\":\\"Cookie: sid=abc\\",\\"note\\":\\"keep\\"}"}')).toBe(
      '{"msg":"{\\"err\\":\\"Cookie: [REDACTED]\\",\\"note\\":\\"keep\\"}"}',
    );
    expect(
      redactSecrets('{"msg":"{\\"err\\":\\"Cookie: sid=abc\\\\\\\\\\",\\"note\\":\\"keep\\"}"}'),
    ).toBe('{"msg":"{\\"err\\":\\"Cookie: [REDACTED]\\",\\"note\\":\\"keep\\"}"}');
    expect(redactSecrets('{"msg":"Authorization: Bearer tok123\\\\","note":"keep"}')).toBe(
      '{"msg":"Authorization: [REDACTED]","note":"keep"}',
    );
    expect(redactSecrets('Bearer\ntok123')).toBe('Bearer\ntok123');

    expect(redactSecrets('["Cookie: sid=1",{"ok":true}]')).toBe(
      '["Cookie: [REDACTED]",{"ok":true}]',
    );
    expect(redactSecrets('["Cookie: sid=1",123]')).toBe('["Cookie: [REDACTED]",123]');
    expect(redactSecrets('["Cookie: sid=1",true]')).toBe('["Cookie: [REDACTED]",true]');
    expect(redactSecrets('["Cookie: sid=1",false]')).toBe('["Cookie: [REDACTED]",false]');
    expect(redactSecrets('["Cookie: sid=1",null]')).toBe('["Cookie: [REDACTED]",null]');
    expect(redactSecrets('["Cookie: sid=1",[2]]')).toBe('["Cookie: [REDACTED]",[2]]');

    expect(redactSecrets('Cookie: prefs={"a":1}; sid=REAL_SECRET; Path=/')).toBe(
      'Cookie: [REDACTED]',
    );
    expect(redactSecrets('Proxy-Authorization: Digest realm="x}", response="REAL_SECRET"')).toBe(
      'Proxy-Authorization: [REDACTED]',
    );
    expect(redactSecrets('{"msg":"Cookie: ","other":"keep"}')).toBe(
      '{"msg":"Cookie: ","other":"keep"}',
    );
  });

  it('redacts double-escaped KV, escaped single-quoted KV, and truncated escaped KV', () => {
    expect(
      redactSecrets(
        '{"a":"{\\"msg\\":\\"token=\\\\\\"secret123\\\\\\" api_key=\\\\\\"sk-live-12345\\\\\\"\\"}"}',
      ),
    ).toBe(
      '{"a":"{\\"msg\\":\\"token=\\\\\\"[REDACTED]\\\\\\" api_key=\\\\\\"[REDACTED]\\\\\\"\\"}"}',
    );
    expect(redactSecrets('{"msg":"token=\\\'my secret\\\'"}')).toBe(
      '{"msg":"token=\\\'[REDACTED]\\\'"}',
    );
    expect(redactSecrets('{"msg":"token=\\"supersecret123')).toBe('{"msg":"token=\\"[REDACTED]');
    expect(redactSecrets('{"msg":"token=\\\'supersecret123')).toBe('{"msg":"token=\\\'[REDACTED]');
  });

  it('avoids URL over-redaction while redacting encoded URLs, comma passwords, and nested schemes', () => {
    expect(redactSecrets('http://localhost:3000/@vite/client')).toBe(
      'http://localhost:3000/@vite/client',
    );
    expect(redactSecrets('https://example.com:8080/@user')).toBe('https://example.com:8080/@user');
    expect(redactSecrets('https://example.com/a:b@c')).toBe('https://example.com/a:b@c');
    expect(redactSecrets('https://example.com?email=alice@b.com')).toBe(
      'https://example.com?email=alice@b.com',
    );
    expect(redactSecrets('https://example.com#section@1')).toBe('https://example.com#section@1');
    expect(redactSecrets('https://example.com/redirect?next=https://tok@d.com')).toBe(
      'https://example.com/redirect?next=https://[REDACTED]@d.com',
    );
    expect(redactSecrets('https://user:pa,ss@host.com/path')).toBe(
      'https://[REDACTED]@host.com/path',
    );
    expect(redactSecrets('https://user:pass@host.com;https://u2:p2@host2.com')).toBe(
      'https://[REDACTED]@host.com;https://[REDACTED]@host2.com',
    );
    expect(redactSecrets('https://user:pass%40host.com/path')).toBe(
      'https://[REDACTED]%40host.com/path',
    );
    expect(redactSecrets('https%3A%2F%2Fuser%3Apass%40host.com')).toBe(
      'https%3A%2F%2F[REDACTED]%40host.com',
    );
    expect(redactSecrets('https%3A%2F%2Fexample.com%2F%40user')).toBe(
      'https%3A%2F%2Fexample.com%2F%40user',
    );
    expect(
      redactSecrets('https%3A%2F%2Fexample.com%2Fredirect?next=https%3A%2F%2Ftok%40d.com'),
    ).toBe('https%3A%2F%2Fexample.com%2Fredirect?next=https%3A%2F%2F[REDACTED]%40d.com');
    expect(redactSecrets('https://tok123@example.com:8080/@user')).toBe(
      'https://[REDACTED]@example.com:8080/@user',
    );
    expect(redactSecrets('https://tok123@example.com/@user')).toBe(
      'https://[REDACTED]@example.com/@user',
    );
    expect(redactSecrets('https://tok123@example.com?email=a@b.com')).toBe(
      'https://[REDACTED]@example.com?email=a@b.com',
    );
    expect(redactSecrets('https%3A%2F%2Ftok123%40example.com%3A8080%2F%40user')).toBe(
      'https%3A%2F%2F[REDACTED]%40example.com%3A8080%2F%40user',
    );
    expect(redactSecrets('https://example.com:8080?email=alice@b.com')).toBe(
      'https://example.com:8080?email=alice@b.com',
    );
    expect(redactSecrets('https://example.com:8080#section@1')).toBe(
      'https://example.com:8080#section@1',
    );
  });

  it('preserves JSON structure when headers have a prefix inside the JSON string', () => {
    expect(redactSecrets('{"msg":"err: Cookie: sid=1","note":"keep"}')).toBe(
      '{"msg":"err: Cookie: [REDACTED]","note":"keep"}',
    );
    expect(
      redactSecrets(
        '{"msg":"upstream failed: Authorization: Bearer tok123","status":502,"requestId":"req-1"}',
      ),
    ).toBe('{"msg":"upstream failed: Authorization: [REDACTED]","status":502,"requestId":"req-1"}');
    expect(redactSecrets('["prefix Cookie: sid=1", {"ok":true}]')).toBe(
      '["prefix Cookie: [REDACTED]", {"ok":true}]',
    );
  });

  it('redacts Basic auth with encoded delimiters, unpadded Base64, URL-safe Base64, and punctuation', () => {
    expect(redactSecrets('Basic%20dXNlcjpwYXNz%3D%3D%26x=1')).toBe('Basic [REDACTED]%26x=1');
    expect(redactSecrets('Basic%20dXNlcjpwYXNz%20next')).toBe('Basic [REDACTED]%20next');
    expect(redactSecrets('Basic ajpwag')).toBe('Basic [REDACTED]');
    expect(redactSecrets('Basic Sjpwag')).toBe('Basic [REDACTED]');
    expect(redactSecrets('Basic dXNlcj_w-XM')).toBe('Basic [REDACTED]');
    expect(redactSecrets('Basic dXNlcjpwYXNz:')).toBe('Basic [REDACTED]:');
    expect(redactSecrets('Basic dXNlcjpwYXNz.')).toBe('Basic [REDACTED].');
    expect(redactSecrets('Basic dXNlcjpwYXNz!')).toBe('Basic [REDACTED]!');
    expect(redactSecrets('Basic dXNlcjpwYXNz?')).toBe('Basic [REDACTED]?');
    expect(redactSecrets('Basic Auth failed')).toBe('Basic Auth failed');
    expect(redactSecrets('Basic validation failed')).toBe('Basic validation failed');
    expect(redactSecrets('basic validation failed')).toBe('basic validation failed');
  });

  it('maintains linear O(n) scaling on 4x larger adversarial payloads', () => {
    const payloads = [
      (n: number) => '{"tokens":["u""'.repeat(n) + '{"apiKeys":["SECRET"]}',
      (n: number) => '@' + ' ://abcdef'.repeat(n),
      (n: number) => 'Cookie: ' + '\\'.repeat(n) + 'a',
    ];
    for (const makePayload of payloads) {
      const small = makePayload(2000);
      const large = makePayload(8000);
      const t0 = performance.now();
      redactSecrets(small);
      const smallMs = Math.max(performance.now() - t0, 0.5);
      const t1 = performance.now();
      redactSecrets(large);
      const largeMs = performance.now() - t1;
      expect(largeMs).toBeLessThan(Math.max(smallMs * 10, 100));
    }
  });

  it('redacts Cookie, Set-Cookie, and Digest headers containing internal quotes', () => {
    expect(redactSecrets('Cookie: pref="dark"; auth=eyJhbGciOi')).toBe('Cookie: [REDACTED]');
    expect(redactSecrets('Set-Cookie: a="b"; sid=supersecret123; Path=/')).toBe(
      'Set-Cookie: [REDACTED]',
    );
    expect(
      redactSecrets(
        'Authorization: Digest username="alice", realm="api", nonce="abc123", response="deadbeef"',
      ),
    ).toBe('Authorization: [REDACTED]');
    expect(
      redactSecrets(
        '{"msg":"Authorization: Digest username=\\"alice\\", response=\\"deadbeef\\""}',
      ),
    ).toBe('{"msg":"Authorization: [REDACTED]"}');
  });

  it('redacts escaped JSON KV secrets and tightens Basic auth matching', () => {
    expect(redactSecrets('{"msg":"token=\\"my-secret\\" api_key=\\"sk-live-12345\\""}')).toBe(
      '{"msg":"token=\\"[REDACTED]\\" api_key=\\"[REDACTED]\\""}',
    );
    expect(redactSecrets('Basic ajpw')).toBe('Basic [REDACTED]');
    expect(redactSecrets('Basic ab12')).toBe('Basic [REDACTED]');
    expect(redactSecrets('(Basic dXNlcjpwYXNz)')).toBe('(Basic [REDACTED])');
    expect(redactSecrets('auth=Basic dXNlcjpwYXNz&x=1')).toBe('auth=Basic [REDACTED]&x=1');
    expect(redactSecrets('Basic Auth failed')).toBe('Basic Auth failed');
    expect(redactSecrets('Basic validation failed')).toBe('Basic validation failed');
    expect(redactSecrets('basic validation failed')).toBe('basic validation failed');
  });
});

describe('DailyFileLogWriter', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'arb-daily-log-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates logDir and writes ANSI-stripped, secret-redacted output to UTC daily file', async () => {
    const nestedDir = path.join(tempDir, 'nested', 'logs');
    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: nestedDir,
      now: () => new Date('2026-12-20T14:30:00.000Z'),
    });

    try {
      writer.write('\x1b[36mhello\x1b[0m Bearer super-secret-jwt\n');
      writer.write(Buffer.from('world api_key=abc123\n', 'utf8'));
      writer.write('');
      await writer.flush();

      const expectedFile = path.join(nestedDir, 'api-2026-12-20.log');
      expect(writer.getCurrentFilePath()).toBe(expectedFile);
      expect(readFileSync(expectedFile, 'utf8')).toBe(
        'hello Bearer [REDACTED]\nworld api_key=[REDACTED]\n',
      );
    } finally {
      writer.dispose();
    }
  });

  it('appends to the existing file on the same UTC day without truncating', async () => {
    const now = () => new Date('2026-12-20T10:00:00.000Z');
    const first = new DailyFileLogWriter({ service: 'api', logDir: tempDir, now });
    first.write('line-one\n');
    await first.flush();
    first.dispose();

    const second = new DailyFileLogWriter({ service: 'api', logDir: tempDir, now });
    second.write('line-two\n');
    await second.flush();
    second.dispose();

    const logFile = path.join(tempDir, 'api-2026-12-20.log');
    expect(readFileSync(logFile, 'utf8')).toBe('line-one\nline-two\n');
  });

  it('rotates to a new file across UTC boundary', async () => {
    let currentTime = new Date('2026-12-20T23:59:59.000Z');
    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: tempDir,
      now: () => currentTime,
    });

    try {
      writer.write('day-one\n');
      await writer.flush();

      currentTime = new Date('2026-12-21T01:00:00.000Z');
      writer.write('day-two\n');
      await writer.flush();

      expect(writer.getCurrentFilePath()).toBe(path.join(tempDir, 'api-2026-12-21.log'));
      expect(readFileSync(path.join(tempDir, 'api-2026-12-20.log'), 'utf8')).toBe('day-one\n');
      expect(readFileSync(path.join(tempDir, 'api-2026-12-21.log'), 'utf8')).toBe('day-two\n');
    } finally {
      writer.dispose();
    }
  });

  it('prunes old logs on startup, rollover, and multi-day gaps', async () => {
    writeFileSync(path.join(tempDir, 'metadata-2026-12-10.log'), 'old\n', 'utf8');
    writeFileSync(path.join(tempDir, 'metadata-2026-12-15.log'), 'borderline\n', 'utf8');
    writeFileSync(path.join(tempDir, 'metadata-2026-12-18.log'), 'recent\n', 'utf8');
    writeFileSync(path.join(tempDir, 'metadata-2026-12-20.log'), 'today\n', 'utf8');

    let currentTime = new Date('2026-12-20T12:00:00.000Z');
    const writer = new DailyFileLogWriter({
      service: 'metadata',
      logDir: tempDir,
      retentionDays: 5,
      now: () => currentTime,
    });

    try {
      // Startup prune: cutoff is 2026-12-15
      expect(existsSync(path.join(tempDir, 'metadata-2026-12-10.log'))).toBe(false);
      expect(existsSync(path.join(tempDir, 'metadata-2026-12-15.log'))).toBe(true);
      expect(existsSync(path.join(tempDir, 'metadata-2026-12-18.log'))).toBe(true);

      // Rollover prune: cutoff is 2026-12-16
      currentTime = new Date('2026-12-21T00:01:00.000Z');
      writer.write('next-day\n');
      await writer.flush();
      expect(existsSync(path.join(tempDir, 'metadata-2026-12-15.log'))).toBe(false);
      expect(existsSync(path.join(tempDir, 'metadata-2026-12-18.log'))).toBe(true);

      // Multi-day gap prune: jump to 2026-12-30, cutoff is 2026-12-25
      currentTime = new Date('2026-12-30T08:00:00.000Z');
      writer.write('after-gap\n');
      await writer.flush();
      expect(existsSync(path.join(tempDir, 'metadata-2026-12-18.log'))).toBe(false);
      expect(existsSync(path.join(tempDir, 'metadata-2026-12-20.log'))).toBe(false);
      expect(existsSync(path.join(tempDir, 'metadata-2026-12-21.log'))).toBe(false);
      expect(existsSync(path.join(tempDir, 'metadata-2026-12-30.log'))).toBe(true);
    } finally {
      writer.dispose();
    }
  });

  it('leaves non-matching files and other services untouched', () => {
    const keepFiles = [
      'api-2026-11-01.log.gz',
      'api-2026-11-01.log.bak',
      'api-2026-13-99.log',
      'api-2026-02-31.log',
      'api-gateway-2026-11-01.log',
      'api-notes.txt',
    ];
    for (const file of keepFiles) {
      writeFileSync(path.join(tempDir, file), 'keep\n', 'utf8');
    }
    writeFileSync(path.join(tempDir, 'api-2026-11-01.log'), 'prune\n', 'utf8');

    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: tempDir,
      retentionDays: 5,
      now: () => new Date('2026-12-20T12:00:00.000Z'),
    });
    writer.dispose();

    expect(existsSync(path.join(tempDir, 'api-2026-11-01.log'))).toBe(false);
    for (const file of keepFiles) {
      expect(existsSync(path.join(tempDir, file))).toBe(true);
    }
  });

  it('escapes regex special characters in service name when pruning', () => {
    writeFileSync(path.join(tempDir, 'a.b-2026-11-01.log'), 'prune\n', 'utf8');
    writeFileSync(path.join(tempDir, 'axb-2026-11-01.log'), 'keep\n', 'utf8');

    const writer = new DailyFileLogWriter({
      service: 'a.b',
      logDir: tempDir,
      retentionDays: 5,
      now: () => new Date('2026-12-20T12:00:00.000Z'),
    });
    writer.dispose();

    expect(existsSync(path.join(tempDir, 'a.b-2026-11-01.log'))).toBe(false);
    expect(existsSync(path.join(tempDir, 'axb-2026-11-01.log'))).toBe(true);
  });

  it('returns empty currentFilePath and disables stickily on invalid logDir', () => {
    const blockingFile = path.join(tempDir, 'not-a-dir');
    writeFileSync(blockingFile, 'blocker', 'utf8');
    const onDisable = vi.fn();

    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: blockingFile,
      retentionDays: 0,
      onDisable,
    });

    expect(writer.getCurrentFilePath()).toBe('');
    expect(() => writer.write('should-not-throw\n')).not.toThrow();
    expect(() => writer.write('still-disabled\n')).not.toThrow();
    expect(onDisable).toHaveBeenCalledTimes(1);
    expect(writer.getCurrentFilePath()).toBe('');
    writer.dispose();
  });

  it('handles Buffer input, empty stripped input, write exceptions, and non-Error disable', async () => {
    const onDisable = vi.fn();
    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: tempDir,
      onDisable,
      now: () => new Date('2026-12-20T12:00:00.000Z'),
    });

    // Empty after stripAnsi -> no-op
    writer.write('\x1b[32m\x1b[0m');
    // Direct Uint8Array chunk
    writer.write(Buffer.from('buffer-chunk\n', 'utf8'));
    await writer.flush();
    expect(readFileSync(path.join(tempDir, 'api-2026-12-20.log'), 'utf8')).toContain(
      'buffer-chunk\n',
    );

    // Sync exception from stream.write triggers handleWriteError safely.
    const internal = writer as unknown as {
      currentStream?: { write: () => boolean };
      disable: (err: unknown) => void;
    };
    const brokenStream = internal.currentStream!;
    brokenStream.write = () => {
      throw new Error('sync write boom');
    };
    expect(() => writer.write('trigger-error\n')).not.toThrow();

    // Non-Error disable reason formats cleanly via String(err).
    internal.disable('string-failure');
    expect(onDisable).toHaveBeenCalledWith(expect.stringContaining('string-failure'));

    // Flush after disable is a safe no-op.
    await writer.flush();
    writer.dispose();
  });

  it('never breaks stdout/stderr when writer.write throws inside attachDailyFileLogging', () => {
    const writeSpy = vi.spyOn(DailyFileLogWriter.prototype, 'write').mockImplementation(() => {
      throw new Error('unexpected mirror failure');
    });
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const handle = attachDailyFileLogging('api', { logDir: tempDir });
    try {
      expect(() => process.stdout.write('hello\n')).not.toThrow();
      expect(stdoutSpy).toHaveBeenCalled();
    } finally {
      handle.dispose();
      stdoutSpy.mockRestore();
      writeSpy.mockRestore();
    }
  });
});

describe('attachDailyFileLogging', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'arb-attach-log-'));
    vi.stubEnv('LOG_DIR', '');
    vi.stubEnv('LOG_RETENTION_DAYS', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('is a no-op when LOG_DIR is unset or whitespace-only', () => {
    const origStdout = process.stdout.write;
    const origStderr = process.stderr.write;

    const unsetHandle = attachDailyFileLogging('api');
    expect(process.stdout.write).toBe(origStdout);
    expect(process.stderr.write).toBe(origStderr);
    unsetHandle.dispose();

    vi.stubEnv('LOG_DIR', '   ');
    const wsHandle = attachDailyFileLogging('api');
    expect(process.stdout.write).toBe(origStdout);
    expect(process.stderr.write).toBe(origStderr);
    wsHandle.dispose();
  });

  it.each(['invalid', '0', '-3', ''])(
    'falls back to 30-day retention when LOG_RETENTION_DAYS is %j',
    async (rawRetention) => {
      const today = new Date();
      const day29 = utcDateOffset(today, -29);
      const day31 = utcDateOffset(today, -31);
      const subDir = path.join(tempDir, `case-${rawRetention || 'empty'}`);
      const keepPath = path.join(subDir, `api-${day29}.log`);
      const prunePath = path.join(subDir, `api-${day31}.log`);

      const seedWriter = new DailyFileLogWriter({ service: 'api', logDir: subDir });
      seedWriter.dispose();
      writeFileSync(keepPath, 'keep\n', 'utf8');
      writeFileSync(prunePath, 'prune\n', 'utf8');

      vi.stubEnv('LOG_DIR', subDir);
      vi.stubEnv('LOG_RETENTION_DAYS', rawRetention);

      const handle = attachDailyFileLogging('api');
      await handle.flush?.();
      handle.dispose();

      expect(existsSync(keepPath)).toBe(true);
      expect(existsSync(prunePath)).toBe(false);
    },
  );

  it('floors fractional LOG_RETENTION_DAYS values (5.9 -> 5)', async () => {
    const today = new Date();
    const day5 = utcDateOffset(today, -5);
    const day6 = utcDateOffset(today, -6);
    const keepPath = path.join(tempDir, `api-${day5}.log`);
    const prunePath = path.join(tempDir, `api-${day6}.log`);

    writeFileSync(keepPath, 'keep\n', 'utf8');
    writeFileSync(prunePath, 'prune\n', 'utf8');

    vi.stubEnv('LOG_DIR', tempDir);
    vi.stubEnv('LOG_RETENTION_DAYS', '5.9');

    const handle = attachDailyFileLogging('api');
    await handle.flush?.();
    handle.dispose();

    expect(existsSync(keepPath)).toBe(true);
    expect(existsSync(prunePath)).toBe(false);
  });

  it('reads LOG_DIR and LOG_RETENTION_DAYS from process.env with no options', async () => {
    const today = new Date();
    const todayStr = today.toISOString().slice(0, 10);
    const oldStr = utcDateOffset(today, -4);
    const oldPath = path.join(tempDir, `api-${oldStr}.log`);
    writeFileSync(oldPath, 'old\n', 'utf8');

    vi.stubEnv('LOG_DIR', tempDir);
    vi.stubEnv('LOG_RETENTION_DAYS', '3');

    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const handle = attachDailyFileLogging('api');
    try {
      process.stdout.write('env-configured-line\n');
      await handle.flush?.();

      const todayPath = path.join(tempDir, `api-${todayStr}.log`);
      expect(existsSync(oldPath)).toBe(false);
      expect(readFileSync(todayPath, 'utf8')).toBe('env-configured-line\n');
    } finally {
      handle.dispose();
      stdoutSpy.mockRestore();
    }
  });

  it('mirrors stdout/stderr, decodes split UTF-8 chunks, redacts secrets, and restores on dispose', async () => {
    const origStdout = process.stdout.write;
    const origStderr = process.stderr.write;
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const mockedStdout = process.stdout.write;
    const mockedStderr = process.stderr.write;

    const handle = attachDailyFileLogging('arbitrage-engine', {
      logDir: tempDir,
      retentionDays: 7,
      now: () => new Date('2026-12-20T10:00:00.000Z'),
    });

    try {
      const emojiBuf = Buffer.from('🚀', 'utf8');
      process.stdout.write(emojiBuf.subarray(0, 2));
      process.stdout.write(emojiBuf.subarray(2));
      process.stdout.write('\x1b[32m out\x1b[0m\n');
      process.stderr.write('\x1b[31merr signature=deadbeef\x1b[0m\n');
      await handle.flush?.();

      expect(stdoutSpy).toHaveBeenCalled();
      expect(stderrSpy).toHaveBeenCalled();

      const logPath = path.join(tempDir, 'arbitrage-engine-2026-12-20.log');
      expect(readFileSync(logPath, 'utf8')).toBe('🚀 out\nerr signature=[REDACTED]\n');
    } finally {
      handle.dispose();
      handle.dispose();
      expect(process.stdout.write).toBe(mockedStdout);
      expect(process.stderr.write).toBe(mockedStderr);
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
      process.stdout.write = origStdout;
      process.stderr.write = origStderr;
    }
  });

  it('retries mkdir once on stream error then disables with single warning', async () => {
    const onDisable = vi.fn();
    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: tempDir,
      onDisable,
      now: () => new Date('2026-12-20T12:00:00.000Z'),
    });

    const internal = writer as unknown as {
      currentStream?: NodeJS.EventEmitter;
      handleWriteError: (err: unknown, stream: unknown) => void;
    };
    expect(internal.currentStream).toBeDefined();

    // First error triggers mkdir retry and re-opens stream (no disable yet).
    internal.currentStream!.emit('error', new Error('ENOENT transient'));
    expect(onDisable).not.toHaveBeenCalled();

    // Second error after retry disables permanently and warns once.
    internal.currentStream!.emit('error', new Error('EACCES permanent'));
    expect(onDisable).toHaveBeenCalledTimes(1);
    expect(writer.getCurrentFilePath()).toBe('');

    // Already-disabled and stale-stream errors are no-ops.
    internal.handleWriteError('ignored', undefined);
    writer.write('ignored after disable\n');
    await writer.flush();
    writer.dispose();
    expect(onDisable).toHaveBeenCalledTimes(1);
  });

  it('disables when mkdir retry fails with non-Error reason', async () => {
    const subDir = path.join(tempDir, 'vanished-dir');
    const onDisable = vi.fn();
    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: subDir,
      onDisable,
      now: () => new Date('2026-12-20T12:00:00.000Z'),
    });

    const internal = writer as unknown as {
      currentStream?: NodeJS.EventEmitter & { emit: (ev: string, arg?: unknown) => boolean };
      handleWriteError: (err: unknown, stream: unknown) => void;
    };

    // Wait for stream open branch to execute, then replace directory with a file so retry mkdir fails.
    writer.write('before-fail\n');
    await writer.flush();

    const stale = internal.currentStream!;
    // Trigger stale stream check via a different stream reference.
    internal.handleWriteError('stale', {} as unknown);

    rmSync(subDir, { recursive: true, force: true });
    writeFileSync(subDir, 'blocking file', 'utf8');
    stale.emit('error', 'boom');

    expect(onDisable).toHaveBeenCalledTimes(1);
    expect(writer.getCurrentFilePath()).toBe('');
    writer.dispose();
  });

  it('emits disable warning to original stderr when attachDailyFileLogging cannot create logDir', () => {
    const blockingFile = path.join(tempDir, 'not-a-dir');
    writeFileSync(blockingFile, 'x', 'utf8');

    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const handle = attachDailyFileLogging('api', { logDir: blockingFile });
    try {
      expect(stderrSpy).toHaveBeenCalledTimes(1);
      expect(String(stderrSpy.mock.calls[0]?.[0])).toContain('Disabled file logging');
    } finally {
      handle.dispose();
      stderrSpy.mockRestore();
    }
  });
});
