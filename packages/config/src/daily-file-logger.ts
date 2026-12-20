import { createWriteStream, mkdirSync, readdirSync, unlinkSync, type WriteStream } from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

const DEFAULT_RETENTION_DAYS = 30;
const MS_PER_DAY = 86_400_000;
const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const OSC_ESCAPE_REGEX = new RegExp(`${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, 'g');
const ANSI_ESCAPE_REGEX = new RegExp(`${ESC}\\[[0-?]*[ -/]*[@-~]`, 'g');
const CONTROL_CHAR_REGEX = new RegExp(
  `[${String.fromCharCode(0x00)}-${String.fromCharCode(0x08)}${String.fromCharCode(0x0b)}${String.fromCharCode(0x0c)}${String.fromCharCode(0x0e)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}]`,
  'g',
);
const BEARER_SECRET_REGEX = /\bBearer[ \t]+[^\s"',;}\\]+/gi;
const BASIC_SECRET_REGEX =
  /\bBasic(?:[ \t]+|%20)([A-Za-z0-9+/_-]{4,}(?:={1,2}|(?:%3D){1,2})?)(?=(?:[\s"',;}\])&:.!?\\]|%(?:20|26|3D))|$)/gi;
const EXCHANGE_AUTH_HEADERS =
  'ok-access-key|ok-access-sign|ok-access-passphrase|x-bapi-api-key|x-bapi-sign|cb-access-key|cb-access-sign|cb-access-passphrase|kc-api-key|kc-api-sign|kc-api-passphrase|x-mbx-apikey|x-mexc-apikey|x-api-key|api-key|api-sign|access-key|access-sign|access-passphrase|sign';
const SECRET_KEYS =
  '[a-z0-9_-]*(?:api[_-]?keys?|apikeys?|secrets?|tokens?|passwords?|passwd|pwd|passphrases?|private[_-]?keys?|signatures?|sig|authorization|cookies?|session[_-]?ids?|csrf(?:[_-]?tokens?)?)';
const ALL_SECRET_KEYS = `${SECRET_KEYS}|${EXCHANGE_AUTH_HEADERS}`;
const LIT_BS = '\\\\';
const DOUBLE_ESCAPED_JSON_SECRET_REGEX = new RegExp(
  `(${LIT_BS.repeat(3)}"(?:${ALL_SECRET_KEYS})${LIT_BS.repeat(3)}"\\s*:\\s*${LIT_BS.repeat(3)}")((?:${LIT_BS.repeat(8)}|${LIT_BS.repeat(7)}"|${LIT_BS.repeat(4)}(?![\\\\"])|${LIT_BS.repeat(2)}(?![\\\\"])|${LIT_BS}(?![\\\\"])|[^"\\\\])+)(${LIT_BS.repeat(3)}")`,
  'gi',
);
const ESCAPED_JSON_SECRET_REGEX = new RegExp(
  `(${LIT_BS}"(?:${ALL_SECRET_KEYS})${LIT_BS}"\\s*:\\s*${LIT_BS}")((?:${LIT_BS.repeat(4)}|${LIT_BS.repeat(3)}"|${LIT_BS.repeat(2)}(?![\\\\"])|${LIT_BS}(?![\\\\"])|[^"\\\\])+)(${LIT_BS}")`,
  'gi',
);
const DOUBLE_ESCAPED_JSON_ARRAY_SECRET_OPEN_REGEX = new RegExp(
  `${LIT_BS.repeat(3)}"(?:${ALL_SECRET_KEYS})${LIT_BS.repeat(3)}"\\s*:\\s*\\[`,
  'gi',
);
const ESCAPED_JSON_ARRAY_SECRET_OPEN_REGEX = new RegExp(
  `${LIT_BS}"(?:${ALL_SECRET_KEYS})${LIT_BS}"\\s*:\\s*\\[`,
  'gi',
);
const JSON_ARRAY_SECRET_OPEN_REGEX = new RegExp(
  `(["'])(?:${ALL_SECRET_KEYS})\\1\\s*:\\s*\\[`,
  'gi',
);
const JSON_SECRET_REGEX = new RegExp(
  `((["'])(?:${ALL_SECRET_KEYS})\\2\\s*:\\s*)(["'])((?:\\\\[\\s\\S]|(?!\\3)[^\\\\])+)\\3`,
  'gi',
);
const HEADER_SECRET_OPEN_REGEX = new RegExp(
  `\\b(?:(?:set-)?cookie|proxy-authorization|authorization|${EXCHANGE_AUTH_HEADERS})[ \\t]*:[ \\t]*`,
  'gi',
);
const KV_BOUNDARY = '(?:(?<![a-z0-9_-])|(?<=%26)|(?<=%2526))';
const KV_DOUBLE_ESCAPED_QUOTED_SECRET_REGEX = new RegExp(
  `(${KV_BOUNDARY}(?:${ALL_SECRET_KEYS})(?:[ \\t]*[:=][ \\t]*|%(?:25)?3D))(${LIT_BS.repeat(3)}")((?:${LIT_BS.repeat(8)}|${LIT_BS.repeat(7)}"|${LIT_BS.repeat(4)}(?![\\\\"])|${LIT_BS.repeat(2)}(?![\\\\"])|${LIT_BS}(?![\\\\"])|[^"\\\\])+)(?:(\\2)|$)`,
  'gi',
);
const KV_ESCAPED_QUOTED_SECRET_REGEX = new RegExp(
  `(${KV_BOUNDARY}(?:${ALL_SECRET_KEYS})(?:[ \\t]*[:=][ \\t]*|%(?:25)?3D))(${LIT_BS}")((?:${LIT_BS.repeat(4)}|${LIT_BS.repeat(3)}"|${LIT_BS.repeat(2)}(?![\\\\"])|${LIT_BS}(?![\\\\"])|[^"\\\\])+)(?:(\\2)|$)`,
  'gi',
);
const KV_ESCAPED_SINGLE_QUOTED_SECRET_REGEX = new RegExp(
  `(${KV_BOUNDARY}(?:${ALL_SECRET_KEYS})(?:[ \\t]*[:=][ \\t]*|%(?:25)?3D))(${LIT_BS}')((?:${LIT_BS.repeat(4)}|${LIT_BS.repeat(3)}'|${LIT_BS.repeat(2)}(?![\\\\'])|${LIT_BS}(?![\\\\'])|[^'\\\\])+)(?:(\\2)|$)`,
  'gi',
);
const KV_QUOTED_SECRET_REGEX = new RegExp(
  `(${KV_BOUNDARY}(?:${ALL_SECRET_KEYS})(?:[ \\t]*[:=][ \\t]*|%(?:25)?3D))(["'])((?:\\\\[\\s\\S]|(?!\\2)[^\\\\])+)\\2`,
  'gi',
);
const KV_SECRET_REGEX = new RegExp(
  `(${KV_BOUNDARY}(?:${ALL_SECRET_KEYS})(?:[ \\t]*[:=][ \\t]*|%(?:25)?3D))(?!(?:["']|${LIT_BS}["']|${LIT_BS.repeat(3)}"))(?!\\| cause:)(?:(?!%(?:25)?26|${LIT_BS}["'])[^\\s&"';,}])+`,
  'gi',
);
const URL_SCHEME_SEP_REGEX = /:\/\/|%3a%2f%2f/gi;
const EMPTY_JSON_SEP_REGEX = /^\s*[,:}\]]*\s*$/;

export function stripAnsi(text: string): string {
  return text
    .replace(OSC_ESCAPE_REGEX, '')
    .replace(ANSI_ESCAPE_REGEX, '')
    .replace(CONTROL_CHAR_REGEX, '');
}

function isLikelyBase64Token(token: string): boolean {
  const normalized = token.replace(/%3D/gi, '=');
  if (/[0-9+/=_-]/.test(normalized)) return true;
  if (/[A-Z]/.test(normalized) && /[a-z]/.test(normalized) && !/^[A-Z][a-z]+$/.test(normalized)) {
    return true;
  }
  if (normalized.length % 4 !== 1) {
    const padLen = (4 - (normalized.length % 4)) % 4;
    const decoded = Buffer.from(normalized + '='.repeat(padLen), 'base64').toString('utf8');
    if (/^[\x20-\x7e]+:[\x20-\x7e]*$/.test(decoded)) return true;
  }
  return false;
}

function isUrlBoundaryChar(code: number): boolean {
  // Whitespace (<= space), ", ', ;, }, ]
  return (
    code <= 0x20 ||
    code === 0x22 ||
    code === 0x27 ||
    code === 0x3b ||
    code === 0x7d ||
    code === 0x5d
  );
}

function matchesHexByteAt(text: string, idx: number, hi: number, lo: number): boolean {
  const c1 = text.charCodeAt(idx + 1) | 0x20;
  const c2 = text.charCodeAt(idx + 2) | 0x20;
  return c1 === hi && c2 === lo;
}

function redactUrlCredentials(text: string): string {
  const len = text.length;
  const hasPercent = text.includes('%');
  URL_SCHEME_SEP_REGEX.lastIndex = 0;
  let cursor = 0;
  let lastEmit = 0;
  let result = '';

  while (cursor < len) {
    let authStart: number;
    if (hasPercent) {
      URL_SCHEME_SEP_REGEX.lastIndex = cursor;
      const match = URL_SCHEME_SEP_REGEX.exec(text);
      if (!match) break;
      authStart = match.index + match[0].length;
    } else {
      const schemeIdx = text.indexOf('://', cursor);
      if (schemeIdx === -1) break;
      authStart = schemeIdx + 3;
    }

    let end = authStart;
    let firstColon = -1;
    let firstColonEnd = -1;
    let firstSlash = -1;
    let firstQueryOrHash = -1;
    let seenComma = false;
    let lastAt = -1;
    let authorityAt = -1;

    while (end < len) {
      const code = text.charCodeAt(end);
      if (isUrlBoundaryChar(code)) break;

      if (code === 0x2c) {
        seenComma = true;
        end++;
        continue;
      }

      if (code === 0x3a) {
        if (text.startsWith('://', end)) {
          if (firstSlash !== -1 || firstQueryOrHash !== -1 || seenComma) break;
          end += 3;
          continue;
        }
        if (firstColon === -1) {
          firstColon = end;
          firstColonEnd = end + 1;
        }
        end++;
        continue;
      }

      if (hasPercent && code === 0x25 && end + 2 < len) {
        // %3A (colon) or %3A%2F%2F (encoded scheme separator)
        if (matchesHexByteAt(text, end, 0x33, 0x61)) {
          if (
            end + 8 < len &&
            text.charCodeAt(end + 3) === 0x25 &&
            matchesHexByteAt(text, end + 3, 0x32, 0x66) &&
            text.charCodeAt(end + 6) === 0x25 &&
            matchesHexByteAt(text, end + 6, 0x32, 0x66)
          ) {
            if (firstSlash !== -1 || firstQueryOrHash !== -1 || seenComma) break;
            end += 9;
            continue;
          }
          if (firstColon === -1) {
            firstColon = end;
            firstColonEnd = end + 3;
          }
          end += 3;
          continue;
        }
        // %40 (@)
        if (matchesHexByteAt(text, end, 0x34, 0x30)) {
          lastAt = end;
          if (firstSlash === -1 && firstQueryOrHash === -1) {
            authorityAt = end;
          }
          end += 3;
          continue;
        }
        // %2F (/)
        if (matchesHexByteAt(text, end, 0x32, 0x66)) {
          if (firstSlash === -1) firstSlash = end;
          end += 3;
          continue;
        }
      }

      if (code === 0x2f && firstSlash === -1) {
        firstSlash = end;
      } else if ((code === 0x3f || code === 0x23) && firstQueryOrHash === -1) {
        firstQueryOrHash = end;
      } else if (code === 0x40) {
        lastAt = end;
        if (firstSlash === -1 && firstQueryOrHash === -1) {
          authorityAt = end;
        }
      }
      end++;
    }

    if (authorityAt > authStart) {
      result += `${text.slice(lastEmit, authStart)}[REDACTED]`;
      lastEmit = authorityAt;
    } else if (lastAt > authStart) {
      const slashBeforeAt = firstSlash !== -1 && firstSlash < lastAt;
      const queryBeforeAt = firstQueryOrHash !== -1 && firstQueryOrHash < lastAt;
      const isNumericPortBeforeSlash =
        firstColon !== -1 &&
        slashBeforeAt &&
        firstColon < firstSlash &&
        /^\d+$/.test(text.slice(firstColonEnd, firstSlash));
      const isNumericPortBeforeQuery =
        firstColon !== -1 &&
        queryBeforeAt &&
        firstColon < firstQueryOrHash &&
        /^\d+$/.test(text.slice(firstColonEnd, firstQueryOrHash));
      const isPathAfterHost = slashBeforeAt && (firstColon === -1 || firstColon > firstSlash);
      const isQueryAfterHost =
        queryBeforeAt && (firstColon === -1 || firstColon > firstQueryOrHash);

      if (
        !isNumericPortBeforeSlash &&
        !isNumericPortBeforeQuery &&
        !isPathAfterHost &&
        !isQueryAfterHost
      ) {
        result += `${text.slice(lastEmit, authStart)}[REDACTED]`;
        lastEmit = lastAt;
      }
    }

    cursor = end;
  }

  return lastEmit === 0 ? text : result + text.slice(lastEmit);
}

function isWhitespaceCode(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

function skipWhitespace(text: string, idx: number): number {
  const len = text.length;
  while (idx < len && isWhitespaceCode(text.charCodeAt(idx))) {
    idx++;
  }
  return idx;
}

interface ArrayStringOpen {
  quote: '"' | "'";
  bsCount: 0 | 1 | 3;
  token: string;
}

function matchArrayStringOpen(text: string, i: number, bsCount: 0 | 1 | 3): ArrayStringOpen | null {
  const ch = text[i]!;
  if (bsCount === 0) {
    if (ch === '"' || ch === "'") return { quote: ch, bsCount: 0, token: ch };
    return null;
  }
  if (bsCount === 1) {
    if (ch === "'") return { quote: "'", bsCount: 0, token: "'" };
    if (ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1]!;
      if (next === '"' || next === "'") {
        return { quote: next, bsCount: 1, token: `\\${next}` };
      }
    }
    return null;
  }
  if (text.startsWith('\\\\\\"', i)) {
    return { quote: '"', bsCount: 3, token: '\\\\\\"' };
  }
  return null;
}

function redactSecretJsonArrays(text: string, openRegex: RegExp, bsCount: 0 | 1 | 3): string {
  const len = text.length;
  openRegex.lastIndex = 0;
  let lastEmit = 0;
  let result = '';

  let match: RegExpExecArray | null;
  while ((match = openRegex.exec(text)) !== null) {
    const openEnd = match.index + match[0].length;
    let i = openEnd;
    let body = '';
    let arrayDepth = 1;
    let braceDepth = 0;
    let mutated = false;
    let exitedEarly = false;

    while (i < len) {
      const openStr = matchArrayStringOpen(text, i, bsCount);
      if (openStr) {
        const quoteStart = i;
        const { quote, bsCount: strBsCount, token } = openStr;
        const period = (strBsCount + 1) * 2;
        i += token.length;
        let strClosed = false;
        let firstDelim = -1;

        while (i < len) {
          const inner = text[i]!;
          if (inner === '\\') {
            let bsRun = 1;
            while (i + bsRun < len && text[i + bsRun] === '\\') {
              bsRun++;
            }
            if (i + bsRun < len && text[i + bsRun] === quote) {
              i += bsRun + 1;
              if (bsRun % period === strBsCount) {
                strClosed = true;
                break;
              }
              continue;
            }
            i += bsRun;
            continue;
          }
          if (inner === quote && strBsCount === 0) {
            strClosed = true;
            i++;
            break;
          }
          if (firstDelim === -1 && (inner === ',' || inner === ']' || inner === '}')) {
            firstDelim = i;
          }
          i++;
        }

        const peek = skipWhitespace(text, i);
        const nextCh = peek < len ? text[peek]! : '';
        const isValidClose =
          strClosed &&
          (braceDepth > 0 || peek >= len || nextCh === ',' || nextCh === ']' || nextCh === '}');

        if (!isValidClose) {
          if (firstDelim !== -1) {
            result += `${text.slice(lastEmit, openEnd)}${body}${token}[REDACTED]`;
            lastEmit = firstDelim;
            openRegex.lastIndex = firstDelim + 1;
          } else {
            result += `${text.slice(lastEmit, openEnd)}${body}${token}[REDACTED]${strClosed ? token : ''}`;
            lastEmit = i;
            openRegex.lastIndex = i;
          }
          exitedEarly = true;
          break;
        }

        if (braceDepth > 0 && nextCh === ':') {
          body += text.slice(quoteStart, i);
        } else {
          body += `${token}[REDACTED]${token}`;
          mutated = true;
        }
        continue;
      }

      const ch = text[i]!;
      if (ch === '[') {
        arrayDepth++;
        body += ch;
        i++;
        continue;
      }
      if (ch === '{') {
        braceDepth++;
        body += ch;
        i++;
        continue;
      }
      if (ch === '}') {
        if (braceDepth === 0) {
          if (mutated) {
            result += `${text.slice(lastEmit, openEnd)}${body}}`;
            lastEmit = i + 1;
          }
          openRegex.lastIndex = i + 1;
          exitedEarly = true;
          break;
        }
        braceDepth--;
        body += ch;
        i++;
        continue;
      }
      if (ch === ']') {
        arrayDepth--;
        if (arrayDepth === 0) {
          if (mutated) {
            result += `${text.slice(lastEmit, openEnd)}${body}]`;
            lastEmit = i + 1;
          }
          openRegex.lastIndex = i + 1;
          exitedEarly = true;
          break;
        }
        body += ch;
        i++;
        continue;
      }
      body += ch;
      i++;
    }

    if (!exitedEarly) {
      if (mutated) {
        result += `${text.slice(lastEmit, openEnd)}${body}`;
        lastEmit = len;
      }
      openRegex.lastIndex = len;
    }
  }

  return lastEmit === 0 ? text : result + text.slice(lastEmit);
}

function isAsciiAlphaNum(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x5f
  );
}

function isJsonValueStart(text: string, idx: number, escaped: boolean): boolean {
  if (idx >= text.length) return true;
  if (escaped && text[idx] === '\\' && idx + 1 < text.length && text[idx + 1] === '"') {
    return true;
  }
  const c = text[idx]!;
  if (
    c === '"' ||
    c === '{' ||
    c === '[' ||
    c === '-' ||
    (c >= '0' && c <= '9') ||
    c === '}' ||
    c === ']'
  ) {
    return true;
  }
  return (
    (text.startsWith('true', idx) && !isAsciiAlphaNum(text.charCodeAt(idx + 4))) ||
    (text.startsWith('false', idx) && !isAsciiAlphaNum(text.charCodeAt(idx + 5))) ||
    (text.startsWith('null', idx) && !isAsciiAlphaNum(text.charCodeAt(idx + 4)))
  );
}

function redactHeaderSecrets(text: string): string {
  const len = text.length;
  HEADER_SECRET_OPEN_REGEX.lastIndex = 0;
  let lastEmit = 0;
  let result = '';

  let match: RegExpExecArray | null;
  while ((match = HEADER_SECRET_OPEN_REGEX.exec(text)) !== null) {
    const openEnd = match.index + match[0].length;
    if (openEnd >= len || text.startsWith('| cause:', openEnd)) {
      continue;
    }
    const insideJsonQuote = match.index > 0 && text[match.index - 1] === '"';
    let i = openEnd;
    let inQuote = false;
    let valueBraceDepth = 0;

    while (i < len) {
      const ch = text[i]!;
      if (ch === '\r' || ch === '\n') break;
      if (ch === ' ' && text.startsWith(' | cause:', i)) break;

      if (ch === '\\') {
        let bsRun = 1;
        while (i + bsRun < len && text[i + bsRun] === '\\') {
          bsRun++;
        }
        if (i + bsRun < len && text[i + bsRun] === '"') {
          if (bsRun % 2 === 0) {
            i += bsRun;
            continue;
          }
          if (bsRun % 4 === 1) {
            const peek = skipWhitespace(text, i + bsRun + 1);
            const next = peek < len ? text[peek]! : '';
            const isNestedJsonClose =
              next === '}' ||
              next === ']' ||
              (next === ',' && isJsonValueStart(text, skipWhitespace(text, peek + 1), true));
            if (isNestedJsonClose) {
              i += bsRun - 1;
              break;
            }
          }
          i += bsRun + 1;
          continue;
        }
        i += bsRun;
        continue;
      }

      if (ch === '{' && !inQuote) {
        valueBraceDepth++;
        i++;
        continue;
      }
      if (ch === '}' && !inQuote) {
        if (valueBraceDepth === 0) break;
        valueBraceDepth--;
        i++;
        continue;
      }

      if (ch === '"') {
        const peek = skipWhitespace(text, i + 1);
        const next = peek < len ? text[peek]! : '';
        const isJsonClose =
          next === '}' ||
          next === ']' ||
          next === '\r' ||
          next === '\n' ||
          (peek >= len && insideJsonQuote) ||
          (!inQuote &&
            next === ',' &&
            isJsonValueStart(text, skipWhitespace(text, peek + 1), false));
        if (isJsonClose) break;
        inQuote = !inQuote;
      }
      i++;
    }

    if (text.slice(openEnd, i).trim().length > 0) {
      result += `${text.slice(lastEmit, openEnd)}[REDACTED]`;
      lastEmit = i;
    }
    HEADER_SECRET_OPEN_REGEX.lastIndex = i;
  }

  return lastEmit === 0 ? text : result + text.slice(lastEmit);
}

export function redactSecrets(text: string): string {
  const afterBasic = text
    .replace(BEARER_SECRET_REGEX, 'Bearer [REDACTED]')
    .replace(BASIC_SECRET_REGEX, (match, token: string) =>
      isLikelyBase64Token(token) ? 'Basic [REDACTED]' : match,
    );
  const hasBackslash = afterBasic.includes('\\');
  let current = redactUrlCredentials(afterBasic);
  if (hasBackslash) {
    current = current
      .replace(DOUBLE_ESCAPED_JSON_SECRET_REGEX, '$1[REDACTED]$3')
      .replace(ESCAPED_JSON_SECRET_REGEX, '$1[REDACTED]$3');
    current = redactSecretJsonArrays(current, DOUBLE_ESCAPED_JSON_ARRAY_SECRET_OPEN_REGEX, 3);
    current = redactSecretJsonArrays(current, ESCAPED_JSON_ARRAY_SECRET_OPEN_REGEX, 1);
  }
  current = redactSecretJsonArrays(current, JSON_ARRAY_SECRET_OPEN_REGEX, 0).replace(
    JSON_SECRET_REGEX,
    '$1$3[REDACTED]$3',
  );
  current = redactHeaderSecrets(current);
  if (hasBackslash) {
    current = current
      .replace(
        KV_DOUBLE_ESCAPED_QUOTED_SECRET_REGEX,
        (_m, p1: string, p2: string, _v: string, p4?: string) => `${p1}${p2}[REDACTED]${p4 ?? ''}`,
      )
      .replace(
        KV_ESCAPED_QUOTED_SECRET_REGEX,
        (_m, p1: string, p2: string, _v: string, p4?: string) => `${p1}${p2}[REDACTED]${p4 ?? ''}`,
      )
      .replace(
        KV_ESCAPED_SINGLE_QUOTED_SECRET_REGEX,
        (_m, p1: string, p2: string, _v: string, p4?: string) => `${p1}${p2}[REDACTED]${p4 ?? ''}`,
      );
  }
  return current
    .replace(KV_QUOTED_SECRET_REGEX, (match, p1: string, p2: string, val: string) =>
      EMPTY_JSON_SEP_REGEX.test(val) ? match : `${p1}${p2}[REDACTED]${p2}`,
    )
    .replace(KV_SECRET_REGEX, '$1[REDACTED]');
}

function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeRetentionDays(value: string | number | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = typeof value === 'string' ? Number(value.trim()) : value;
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.floor(parsed);
}

function parseRetentionDays(raw: string | undefined): number | undefined {
  if (!raw || !raw.trim()) return undefined;
  return normalizeRetentionDays(raw);
}

export interface DailyFileLogWriterOptions {
  service: string;
  logDir: string;
  retentionDays?: number;
  now?: () => Date;
  onDisable?: (message: string) => void;
}

export class DailyFileLogWriter {
  private readonly service: string;
  private readonly logDir: string;
  private readonly retentionDays: number;
  private readonly now: () => Date;
  private readonly filePattern: RegExp;
  private readonly onDisable?: (message: string) => void;
  private currentDate = '';
  private currentFilePath = '';
  private currentStream: WriteStream | undefined;
  private disabled = false;
  private warned = false;
  private retriedMkdir = false;

  constructor(options: DailyFileLogWriterOptions) {
    this.service = options.service;
    this.logDir = options.logDir;
    this.retentionDays = normalizeRetentionDays(options.retentionDays) ?? DEFAULT_RETENTION_DAYS;
    this.now = options.now ?? (() => new Date());
    this.onDisable = options.onDisable;
    this.filePattern = new RegExp(`^${escapeRegex(this.service)}-(\\d{4}-\\d{2}-\\d{2})\\.log$`);

    try {
      mkdirSync(this.logDir, { recursive: true, mode: 0o700 });
    } catch (err) {
      this.disable(err);
      return;
    }

    this.rotateIfNeeded(this.now());
  }

  getCurrentFilePath(): string {
    return this.currentFilePath;
  }

  write(chunk: string | Uint8Array): void {
    if (this.disabled) return;

    const raw = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    const cleaned = redactSecrets(stripAnsi(raw));
    if (!cleaned) return;

    try {
      this.rotateIfNeeded(this.now());
      if (this.disabled) return;

      const stream = this.ensureStream();
      if (!stream || this.disabled) return;

      stream.write(cleaned, 'utf8');
    } catch (err) {
      this.handleWriteError(err, this.currentStream);
    }
  }

  async flush(): Promise<void> {
    const stream = this.currentStream;
    if (!stream || stream.destroyed || stream.writableEnded) return;

    await new Promise<void>((resolve) => {
      const cleanup = () => {
        stream.off('error', onDone);
        stream.off('close', onDone);
      };
      const onDone = () => {
        cleanup();
        resolve();
      };
      stream.once('error', onDone);
      stream.once('close', onDone);
      try {
        stream.write('', () => {
          cleanup();
          resolve();
        });
      } catch {
        cleanup();
        resolve();
      }
    });
  }

  dispose(): void {
    const stream = this.currentStream;
    this.currentStream = undefined;
    if (stream && !stream.destroyed && !stream.writableEnded) {
      try {
        stream.end();
      } catch {
        // Ignore close errors so shutdown never crashes.
      }
    }
  }

  private ensureStream(): WriteStream | undefined {
    if (this.disabled || !this.currentFilePath) return undefined;
    if (this.currentStream && !this.currentStream.destroyed && !this.currentStream.writableEnded) {
      return this.currentStream;
    }

    const stream = createWriteStream(this.currentFilePath, { flags: 'a', mode: 0o600 });
    stream.on('open', () => {
      if (stream === this.currentStream) {
        this.retriedMkdir = false;
      }
    });
    stream.on('error', (err) => {
      this.handleWriteError(err, stream);
    });
    this.currentStream = stream;
    return stream;
  }

  private handleWriteError(err: unknown, failedStream: WriteStream | undefined): void {
    if (this.disabled) return;
    if (failedStream && failedStream !== this.currentStream) return;

    if (this.currentStream) {
      const stale = this.currentStream;
      this.currentStream = undefined;
      try {
        stale.destroy();
      } catch {
        // Ignore destroy errors.
      }
    }

    if (!this.retriedMkdir) {
      this.retriedMkdir = true;
      try {
        mkdirSync(this.logDir, { recursive: true, mode: 0o700 });
        this.ensureStream();
        return;
      } catch (retryErr) {
        this.disable(retryErr);
        return;
      }
    }

    this.disable(err);
  }

  private disable(err: unknown): void {
    this.disabled = true;
    this.currentFilePath = '';
    if (this.currentStream) {
      const stale = this.currentStream;
      this.currentStream = undefined;
      try {
        stale.destroy();
      } catch {
        // Ignore destroy errors.
      }
    }

    if (!this.warned) {
      this.warned = true;
      const reason = err instanceof Error ? err.message : String(err);
      const warning = `[daily-file-logger] Disabled file logging for "${this.service}" in "${this.logDir}": ${reason}\n`;
      this.onDisable?.(warning);
    }
  }

  private rotateIfNeeded(nowDate: Date): void {
    const dateStr = formatUtcDate(nowDate);
    if (dateStr === this.currentDate && this.currentFilePath) return;

    if (this.currentStream) {
      const previous = this.currentStream;
      this.currentStream = undefined;
      try {
        previous.end();
      } catch {
        // Ignore rollover close errors.
      }
    }

    this.currentDate = dateStr;
    this.currentFilePath = path.join(this.logDir, `${this.service}-${dateStr}.log`);
    this.pruneOldLogs(dateStr);
    try {
      this.ensureStream();
    } catch (err) {
      this.handleWriteError(err, undefined);
    }
  }

  private pruneOldLogs(todayUtc: string): void {
    const todayMs = Date.parse(`${todayUtc}T00:00:00.000Z`);
    const cutoffMs = todayMs - this.retentionDays * MS_PER_DAY;

    let entries: string[];
    try {
      entries = readdirSync(this.logDir);
    } catch {
      return;
    }

    for (const entry of entries) {
      const match = this.filePattern.exec(entry);
      if (!match) continue;

      const datePart = match[1]!;
      const fileDateMs = Date.parse(`${datePart}T00:00:00.000Z`);
      if (!Number.isFinite(fileDateMs) || formatUtcDate(new Date(fileDateMs)) !== datePart) {
        continue;
      }
      if (fileDateMs >= cutoffMs) continue;

      try {
        unlinkSync(path.join(this.logDir, entry));
      } catch {
        // Ignore pruning errors so logging never crashes the service.
      }
    }
  }
}

export interface AttachDailyFileLoggingOptions {
  logDir?: string;
  retentionDays?: number;
  now?: () => Date;
}

export interface DailyFileLoggingHandle {
  dispose: () => void;
  flush?: () => Promise<void>;
}

export function attachDailyFileLogging(
  service: string,
  options?: AttachDailyFileLoggingOptions,
): DailyFileLoggingHandle {
  const logDir = (options?.logDir ?? process.env.LOG_DIR ?? '').trim();
  if (!logDir) {
    return {
      dispose: () => {},
      flush: async () => {},
    };
  }

  const origStdoutWrite = process.stdout.write;
  const origStderrWrite = process.stderr.write;

  const retentionDays =
    options?.retentionDays ?? parseRetentionDays(process.env.LOG_RETENTION_DAYS);
  const writer = new DailyFileLogWriter({
    service,
    logDir,
    retentionDays,
    now: options?.now,
    onDisable: (message) => {
      try {
        (origStderrWrite as (...args: unknown[]) => boolean).call(process.stderr, message);
      } catch {
        // Never throw from logger disable warning.
      }
    },
  });

  const stdoutDecoder = new StringDecoder('utf8');
  const stderrDecoder = new StringDecoder('utf8');

  const safeWrite = (text: string): void => {
    if (!text) return;
    writer.write(text);
  };

  const wrapWrite = (
    stream: NodeJS.WriteStream,
    original: NodeJS.WriteStream['write'],
    decoder: StringDecoder,
  ): NodeJS.WriteStream['write'] => {
    return ((chunk: string | Uint8Array, ...rest: unknown[]): boolean => {
      try {
        const decoded = typeof chunk === 'string' ? chunk : decoder.write(Buffer.from(chunk));
        safeWrite(decoded);
      } catch {
        // Never throw from stdout/stderr mirror.
      }
      return (original as (...args: unknown[]) => boolean).apply(stream, [chunk, ...rest]);
    }) as NodeJS.WriteStream['write'];
  };

  process.stdout.write = wrapWrite(process.stdout, origStdoutWrite, stdoutDecoder);
  process.stderr.write = wrapWrite(process.stderr, origStderrWrite, stderrDecoder);

  let disposed = false;
  return {
    flush: () => writer.flush(),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      safeWrite(stdoutDecoder.end());
      safeWrite(stderrDecoder.end());
      writer.dispose();
      process.stdout.write = origStdoutWrite;
      process.stderr.write = origStderrWrite;
    },
  };
}
