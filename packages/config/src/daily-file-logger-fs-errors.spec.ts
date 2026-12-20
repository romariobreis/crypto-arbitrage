import { afterEach, describe, expect, it, vi } from 'vitest';

const fsMocks = vi.hoisted(() => ({
  readdirSync: vi.fn(),
  unlinkSync: vi.fn(),
  mkdirSync: vi.fn(),
  createWriteStream: vi.fn(),
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    readdirSync: fsMocks.readdirSync,
    unlinkSync: fsMocks.unlinkSync,
    mkdirSync: fsMocks.mkdirSync,
    createWriteStream: fsMocks.createWriteStream,
  };
});

import { attachDailyFileLogging, DailyFileLogWriter } from './daily-file-logger.js';

function makeFakeStream() {
  return {
    destroyed: false,
    writableEnded: false,
    on: vi.fn(),
    once: vi.fn(),
    off: vi.fn(),
    write: vi.fn(() => true),
    end: vi.fn(),
    destroy: vi.fn(),
  };
}

describe('DailyFileLogWriter filesystem error tolerance', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('ignores readdirSync failures during pruneOldLogs', () => {
    fsMocks.mkdirSync.mockImplementation(() => undefined);
    fsMocks.readdirSync.mockImplementation(() => {
      throw new Error('EPERM readdir');
    });
    fsMocks.createWriteStream.mockReturnValue(makeFakeStream());

    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: '/tmp/fake-logs',
      retentionDays: 7,
      now: () => new Date('2026-12-20T12:00:00.000Z'),
    });

    expect(writer.getCurrentFilePath()).toContain('api-2026-12-20.log');
    writer.dispose();
  });

  it('ignores unlinkSync failures during pruneOldLogs', () => {
    fsMocks.mkdirSync.mockImplementation(() => undefined);
    fsMocks.readdirSync.mockReturnValue(['api-2026-12-01.log']);
    fsMocks.unlinkSync.mockImplementation(() => {
      throw new Error('EBUSY unlink');
    });
    fsMocks.createWriteStream.mockReturnValue(makeFakeStream());

    const writer = new DailyFileLogWriter({
      service: 'api',
      logDir: '/tmp/fake-logs',
      retentionDays: 7,
      now: () => new Date('2026-12-20T12:00:00.000Z'),
    });

    expect(fsMocks.unlinkSync).toHaveBeenCalledTimes(1);
    expect(writer.getCurrentFilePath()).toContain('api-2026-12-20.log');
    writer.dispose();
  });

  it('survives origStderrWrite throwing inside attachDailyFileLogging onDisable', () => {
    fsMocks.mkdirSync.mockImplementation(() => {
      throw new Error('EACCES mkdir');
    });
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => {
      throw new Error('EPIPE stderr');
    });

    expect(() => {
      const handle = attachDailyFileLogging('api', { logDir: '/tmp/blocked' });
      handle.dispose();
    }).not.toThrow();

    stderrSpy.mockRestore();
  });
});
