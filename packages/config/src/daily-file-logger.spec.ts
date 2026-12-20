import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachDailyFileLogging, DailyFileLogWriter, stripAnsi } from './daily-file-logger.js';

describe('stripAnsi', () => {
  it('removes ANSI color and style escape codes', () => {
    const input = '\x1b[32m[api]\x1b[0m \x1b[1;31merror\x1b[0m occurred';
    expect(stripAnsi(input)).toBe('[api] error occurred');
  });

  it('returns plain text unchanged', () => {
    expect(stripAnsi('plain log line')).toBe('plain log line');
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

  it('creates logDir and writes ANSI-stripped output to UTC daily file', () => {
    const nestedDir = path.join(tempDir, 'nested', 'logs');
    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: nestedDir,
      now: () => new Date('2026-12-20T14:30:00.000Z'),
    });

    writer.write('\x1b[36mhello\x1b[0m\n');
    writer.write(Buffer.from('world\n', 'utf8'));
    writer.write('');

    const expectedFile = path.join(nestedDir, 'api-2026-12-20.log');
    expect(writer.getCurrentFilePath()).toBe(expectedFile);
    expect(readFileSync(expectedFile, 'utf8')).toBe('hello\nworld\n');
  });

  it('rotates to a new file when the UTC date changes', () => {
    let currentTime = new Date('2026-12-20T23:59:59.000Z');
    const writer = new DailyFileLogWriter({
      service: 'ingestion',
      logDir: tempDir,
      now: () => currentTime,
    });

    writer.write('day-one\n');
    currentTime = new Date('2026-12-21T00:00:01.000Z');
    writer.write('day-two\n');

    expect(readFileSync(path.join(tempDir, 'ingestion-2026-12-20.log'), 'utf8')).toBe('day-one\n');
    expect(readFileSync(path.join(tempDir, 'ingestion-2026-12-21.log'), 'utf8')).toBe('day-two\n');
  });

  it('prunes old logs for the same service on startup and rollover', () => {
    writeFileSync(path.join(tempDir, 'metadata-2026-12-10.log'), 'old\n', 'utf8');
    writeFileSync(path.join(tempDir, 'metadata-2026-12-15.log'), 'borderline\n', 'utf8');
    writeFileSync(path.join(tempDir, 'metadata-2026-12-18.log'), 'recent\n', 'utf8');
    writeFileSync(path.join(tempDir, 'other-2026-12-01.log'), 'keep-other\n', 'utf8');
    writeFileSync(path.join(tempDir, 'metadata-notes.txt'), 'ignore-file\n', 'utf8');

    let currentTime = new Date('2026-12-20T12:00:00.000Z');
    const writer = new DailyFileLogWriter({
      service: 'metadata',
      logDir: tempDir,
      retentionDays: 5,
      now: () => currentTime,
    });

    // Startup prune: cutoff is 2026-12-15
    expect(existsSync(path.join(tempDir, 'metadata-2026-12-10.log'))).toBe(false);
    expect(existsSync(path.join(tempDir, 'metadata-2026-12-15.log'))).toBe(true);
    expect(existsSync(path.join(tempDir, 'metadata-2026-12-18.log'))).toBe(true);
    expect(existsSync(path.join(tempDir, 'other-2026-12-01.log'))).toBe(true);
    expect(existsSync(path.join(tempDir, 'metadata-notes.txt'))).toBe(true);

    // Rollover prune: new cutoff is 2026-12-16
    currentTime = new Date('2026-12-21T00:01:00.000Z');
    writer.write('next-day\n');
    expect(existsSync(path.join(tempDir, 'metadata-2026-12-15.log'))).toBe(false);
    expect(existsSync(path.join(tempDir, 'metadata-2026-12-18.log'))).toBe(true);
  });

  it('fails safely without throwing when logDir is invalid', () => {
    const blockingFile = path.join(tempDir, 'not-a-dir');
    writeFileSync(blockingFile, 'blocker', 'utf8');

    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: blockingFile,
      retentionDays: 0,
    });

    expect(() => writer.write('should-not-throw\n')).not.toThrow();
  });

  it('disables itself safely when appendFileSync fails', () => {
    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: tempDir,
      now: () => new Date('2026-12-20T12:00:00.000Z'),
    });

    // Remove logDir after init so appendFileSync fails with ENOENT.
    rmSync(tempDir, { recursive: true, force: true });

    expect(() => writer.write('fail-safely\n')).not.toThrow();
    expect(() => writer.write('disabled-noop\n')).not.toThrow();
  });
});

describe('attachDailyFileLogging', () => {
  let tempDir: string;
  const originalLogDir = process.env.LOG_DIR;
  const originalRetention = process.env.LOG_RETENTION_DAYS;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'arb-attach-log-'));
    delete process.env.LOG_DIR;
    delete process.env.LOG_RETENTION_DAYS;
  });

  afterEach(() => {
    if (originalLogDir === undefined) {
      delete process.env.LOG_DIR;
    } else {
      process.env.LOG_DIR = originalLogDir;
    }
    if (originalRetention === undefined) {
      delete process.env.LOG_RETENTION_DAYS;
    } else {
      process.env.LOG_RETENTION_DAYS = originalRetention;
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('is a no-op when LOG_DIR is unset', () => {
    const origStdout = process.stdout.write;
    const origStderr = process.stderr.write;

    const handle = attachDailyFileLogging('api');
    expect(process.stdout.write).toBe(origStdout);
    expect(process.stderr.write).toBe(origStderr);

    handle.dispose();
    expect(process.stdout.write).toBe(origStdout);
    expect(process.stderr.write).toBe(origStderr);
  });

  it('ignores invalid LOG_RETENTION_DAYS values and falls back to default', () => {
    process.env.LOG_RETENTION_DAYS = 'invalid';
    const handle = attachDailyFileLogging('api', {
      logDir: tempDir,
      now: () => new Date('2026-12-20T10:00:00.000Z'),
    });
    handle.dispose();
    expect(existsSync(tempDir)).toBe(true);
  });

  it('mirrors stdout and stderr to daily log file and restores on dispose', () => {
    const origStdout = process.stdout.write;
    const origStderr = process.stderr.write;
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const mockedStdout = process.stdout.write;
    const mockedStderr = process.stderr.write;

    process.env.LOG_RETENTION_DAYS = '7';
    const handle = attachDailyFileLogging('arbitrage-engine', {
      logDir: tempDir,
      now: () => new Date('2026-12-20T10:00:00.000Z'),
    });

    try {
      process.stdout.write('\x1b[32mout-line\x1b[0m\n');
      process.stderr.write('\x1b[31merr-line\x1b[0m\n');

      expect(stdoutSpy).toHaveBeenCalledWith('\x1b[32mout-line\x1b[0m\n');
      expect(stderrSpy).toHaveBeenCalledWith('\x1b[31merr-line\x1b[0m\n');

      const logPath = path.join(tempDir, 'arbitrage-engine-2026-12-20.log');
      expect(readFileSync(logPath, 'utf8')).toBe('out-line\nerr-line\n');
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
});
