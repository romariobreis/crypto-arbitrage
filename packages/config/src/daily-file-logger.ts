import { appendFileSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';

const DEFAULT_RETENTION_DAYS = 14;
const MS_PER_DAY = 86_400_000;
const ANSI_ESCAPE_REGEX = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`, 'g');

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_REGEX, '');
}

function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseRetentionDays(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.floor(parsed);
}

export interface DailyFileLogWriterOptions {
  service: string;
  logDir: string;
  retentionDays?: number;
  now?: () => Date;
}

export class DailyFileLogWriter {
  private readonly service: string;
  private readonly logDir: string;
  private readonly retentionDays: number;
  private readonly now: () => Date;
  private readonly filePattern: RegExp;
  private currentDate = '';
  private currentFilePath = '';
  private disabled = false;

  constructor(options: DailyFileLogWriterOptions) {
    this.service = options.service;
    this.logDir = options.logDir;
    this.retentionDays =
      options.retentionDays !== undefined &&
      Number.isFinite(options.retentionDays) &&
      options.retentionDays > 0
        ? Math.floor(options.retentionDays)
        : DEFAULT_RETENTION_DAYS;
    this.now = options.now ?? (() => new Date());
    this.filePattern = new RegExp(`^${escapeRegex(this.service)}-(\\d{4}-\\d{2}-\\d{2})\\.log$`);

    try {
      mkdirSync(this.logDir, { recursive: true });
    } catch {
      this.disabled = true;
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
    const cleaned = stripAnsi(raw);
    if (!cleaned) return;

    this.rotateIfNeeded(this.now());
    if (this.disabled) return;

    try {
      appendFileSync(this.currentFilePath, cleaned, 'utf8');
    } catch {
      this.disabled = true;
    }
  }

  private rotateIfNeeded(nowDate: Date): void {
    const dateStr = formatUtcDate(nowDate);
    if (dateStr === this.currentDate && this.currentFilePath) return;

    this.currentDate = dateStr;
    this.currentFilePath = path.join(this.logDir, `${this.service}-${dateStr}.log`);
    this.pruneOldLogs(dateStr);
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

      const fileDateMs = Date.parse(`${match[1]}T00:00:00.000Z`);
      if (!Number.isFinite(fileDateMs) || fileDateMs >= cutoffMs) continue;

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
}

export function attachDailyFileLogging(
  service: string,
  options?: AttachDailyFileLoggingOptions,
): DailyFileLoggingHandle {
  const logDir = (options?.logDir ?? process.env.LOG_DIR ?? '').trim();
  if (!logDir) {
    return { dispose: () => {} };
  }

  const retentionDays =
    options?.retentionDays ?? parseRetentionDays(process.env.LOG_RETENTION_DAYS);
  const writer = new DailyFileLogWriter({
    service,
    logDir,
    retentionDays,
    now: options?.now,
  });

  const origStdoutWrite = process.stdout.write;
  const origStderrWrite = process.stderr.write;

  const wrapWrite = (
    stream: NodeJS.WriteStream,
    original: NodeJS.WriteStream['write'],
  ): NodeJS.WriteStream['write'] => {
    return ((chunk: string | Uint8Array, ...rest: unknown[]): boolean => {
      writer.write(chunk);
      return (original as (...args: unknown[]) => boolean).apply(stream, [chunk, ...rest]);
    }) as NodeJS.WriteStream['write'];
  };

  process.stdout.write = wrapWrite(process.stdout, origStdoutWrite);
  process.stderr.write = wrapWrite(process.stderr, origStderrWrite);

  let disposed = false;
  return {
    dispose: () => {
      if (disposed) return;
      disposed = true;
      process.stdout.write = origStdoutWrite;
      process.stderr.write = origStderrWrite;
    },
  };
}
