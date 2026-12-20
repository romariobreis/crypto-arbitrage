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
const BEARER_SECRET_REGEX = /\bBearer\s+[^\s"',;}\\]+/gi;
const BASIC_SECRET_REGEX = /\bBasic[ \t]+([A-Za-z0-9+/_-]{4,}={0,2})(?=[\s"',;}\])&:.\\]|$)/gi;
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
const KV_ESCAPED_QUOTED_SECRET_REGEX = new RegExp(
  `(${KV_BOUNDARY}(?:${ALL_SECRET_KEYS})(?:[ \\t]*[:=][ \\t]*|%(?:25)?3D))(${LIT_BS}")((?:${LIT_BS.repeat(4)}|${LIT_BS.repeat(3)}"|${LIT_BS.repeat(2)}(?![\\\\"])|${LIT_BS}(?![\\\\"])|[^"\\\\])+)\\2`,
  'gi',
);
const KV_QUOTED_SECRET_REGEX = new RegExp(
  `(${KV_BOUNDARY}(?:${ALL_SECRET_KEYS})(?:[ \\t]*[:=][ \\t]*|%(?:25)?3D))(["'])((?:\\\\[\\s\\S]|(?!\\2)[^\\\\])+)\\2`,
  'gi',
);
const KV_SECRET_REGEX = new RegExp(
  `(${KV_BOUNDARY}(?:${ALL_SECRET_KEYS})(?:[ \\t]*[:=][ \\t]*|%(?:25)?3D))(?!(?:["']|\\\\"))(?!\\| cause:)(?:(?!%(?:25)?26)[^\\s&"';,}])+`,
  'gi',
);

export function stripAnsi(text: string): string {
  return text
    .replace(OSC_ESCAPE_REGEX, '')
    .replace(ANSI_ESCAPE_REGEX, '')
    .replace(CONTROL_CHAR_REGEX, '');
}

function isLikelyBase64Token(token: string): boolean {
  if (/[0-9+/=_-]/.test(token)) return true;
  if (/[A-Z]/.test(token) && /[a-z]/.test(token) && !/^[A-Z][a-z]+$/.test(token)) return true;
  if (token.length % 4 === 0) {
    const decoded = Buffer.from(token, 'base64').toString('utf8');
    if (/^[\x20-\x7e]+:[\x20-\x7e]*$/.test(decoded)) return true;
  }
  return false;
}

function isUrlBoundaryChar(code: number): boolean {
  // Whitespace (<= space), ", ', ,, }, ]
  return (
    code <= 0x20 ||
    code === 0x22 ||
    code === 0x27 ||
    code === 0x2c ||
    code === 0x7d ||
    code === 0x5d
  );
}

function redactUrlCredentials(text: string): string {
  const len = text.length;
  let cursor = 0;
  let lastEmit = 0;
  let result = '';

  while (cursor < len) {
    const schemeIdx = text.indexOf('://', cursor);
    if (schemeIdx === -1) break;

    const authStart = schemeIdx + 3;
    let end = authStart;
    let firstColon = -1;
    let firstSlash = -1;
    let lastAt = -1;

    while (end < len) {
      const code = text.charCodeAt(end);
      if (isUrlBoundaryChar(code)) break;
      if (code === 0x3a && firstColon === -1) {
        firstColon = end;
      } else if (code === 0x2f && firstSlash === -1) {
        firstSlash = end;
      } else if (code === 0x40) {
        lastAt = end;
      }
      end++;
    }

    if (
      lastAt > authStart &&
      ((firstColon !== -1 && firstColon < lastAt) || firstSlash === -1 || firstSlash > lastAt)
    ) {
      result += `${text.slice(lastEmit, authStart)}[REDACTED]`;
      lastEmit = lastAt;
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

function redactSecretJsonArrays(text: string): string {
  const len = text.length;
  JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = 0;
  let lastEmit = 0;
  let result = '';
  let unclosedRetries = 0;
  const maxUnclosedRetries = 16;

  let match: RegExpExecArray | null;
  while ((match = JSON_ARRAY_SECRET_OPEN_REGEX.exec(text)) !== null) {
    const openEnd = match.index + match[0].length;
    let i = openEnd;
    let body = '';
    let arrayDepth = 1;
    let braceDepth = 0;
    let mutated = false;
    let strClosed = true;

    while (i < len) {
      const ch = text[i]!;
      if (ch === '"' || ch === "'") {
        const quoteStart = i;
        i++;
        strClosed = false;
        while (i < len) {
          const inner = text[i]!;
          if (inner === '\\') {
            i += i + 1 < len ? 2 : 1;
            continue;
          }
          if (inner === ch) {
            strClosed = true;
            i++;
            break;
          }
          i++;
        }
        if (!strClosed) {
          if (unclosedRetries < maxUnclosedRetries) {
            unclosedRetries++;
            JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = openEnd;
          } else {
            JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = len;
          }
          break;
        }
        const peek = skipWhitespace(text, i);
        if (braceDepth > 0 && peek < len && text[peek] === ':') {
          body += text.slice(quoteStart, i);
        } else {
          body += `${ch}[REDACTED]${ch}`;
          mutated = true;
        }
        continue;
      }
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
          JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = i + 1;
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
          JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = i + 1;
          break;
        }
        body += ch;
        i++;
        continue;
      }
      body += ch;
      i++;
    }

    if (strClosed && i >= len) {
      JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = len;
    }
  }

  return lastEmit === 0 ? text : result + text.slice(lastEmit);
}

function redactEscapedSecretJsonArrays(text: string): string {
  const len = text.length;
  ESCAPED_JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = 0;
  let lastEmit = 0;
  let result = '';
  let unclosedRetries = 0;
  const maxUnclosedRetries = 16;

  let match: RegExpExecArray | null;
  while ((match = ESCAPED_JSON_ARRAY_SECRET_OPEN_REGEX.exec(text)) !== null) {
    const openEnd = match.index + match[0].length;
    let i = openEnd;
    let body = '';
    let arrayDepth = 1;
    let braceDepth = 0;
    let mutated = false;
    let strClosed = true;

    while (i < len) {
      const ch = text[i]!;
      if (ch === '\\' && i + 1 < len && text[i + 1] === '"') {
        const quoteStart = i;
        i += 2;
        strClosed = false;
        while (i < len) {
          const inner = text[i]!;
          if (inner === '\\') {
            if (i + 1 < len && text[i + 1] === '"') {
              strClosed = true;
              i += 2;
              break;
            }
            if (i + 3 < len && text.slice(i, i + 4) === '\\\\\\"') {
              i += 4;
              continue;
            }
            i += i + 1 < len ? 2 : 1;
            continue;
          }
          i++;
        }
        if (!strClosed) {
          if (unclosedRetries < maxUnclosedRetries) {
            unclosedRetries++;
            ESCAPED_JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = openEnd;
          } else {
            ESCAPED_JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = len;
          }
          break;
        }
        const peek = skipWhitespace(text, i);
        if (braceDepth > 0 && peek < len && text[peek] === ':') {
          body += text.slice(quoteStart, i);
        } else {
          body += '\\"[REDACTED]\\"';
          mutated = true;
        }
        continue;
      }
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
          ESCAPED_JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = i + 1;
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
          ESCAPED_JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = i + 1;
          break;
        }
        body += ch;
        i++;
        continue;
      }
      body += ch;
      i++;
    }

    if (strClosed && i >= len) {
      ESCAPED_JSON_ARRAY_SECRET_OPEN_REGEX.lastIndex = len;
    }
  }

  return lastEmit === 0 ? text : result + text.slice(lastEmit);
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

    while (i < len) {
      const ch = text[i]!;
      if (ch === '\r' || ch === '\n' || ch === '}') break;
      if (ch === ' ' && text.startsWith(' | cause:', i)) break;
      if (ch === '\\' && i + 1 < len && text[i + 1] === '"') {
        i += 2;
        continue;
      }
      if (ch === '"') {
        const peek = skipWhitespace(text, i + 1);
        const next = peek < len ? text[peek] : '';
        const isJsonClose =
          next === '}' ||
          next === ']' ||
          next === '\r' ||
          next === '\n' ||
          (peek >= len && insideJsonQuote) ||
          (next === ',' &&
            (() => {
              const afterComma = skipWhitespace(text, peek + 1);
              return (
                afterComma >= len ||
                text[afterComma] === '"' ||
                text[afterComma] === '}' ||
                text[afterComma] === ']'
              );
            })());
        if (isJsonClose) break;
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
  const afterUrls = redactUrlCredentials(afterBasic)
    .replace(DOUBLE_ESCAPED_JSON_SECRET_REGEX, '$1[REDACTED]$3')
    .replace(ESCAPED_JSON_SECRET_REGEX, '$1[REDACTED]$3');
  const afterArrays = redactEscapedSecretJsonArrays(redactSecretJsonArrays(afterUrls)).replace(
    JSON_SECRET_REGEX,
    '$1$3[REDACTED]$3',
  );
  return redactHeaderSecrets(afterArrays)
    .replace(KV_ESCAPED_QUOTED_SECRET_REGEX, '$1$2[REDACTED]$2')
    .replace(KV_QUOTED_SECRET_REGEX, '$1$2[REDACTED]$2')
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
