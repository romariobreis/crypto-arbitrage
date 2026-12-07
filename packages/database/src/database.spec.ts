import { describe, expect, it } from 'vitest';
import { createPrismaClient } from './index.js';

describe('@arb/database', () => {
  it('creates a PrismaClient instance', () => {
    const client = createPrismaClient();
    expect(client).toBeDefined();
    expect(typeof client.$connect).toBe('function');
    expect(typeof client.$disconnect).toBe('function');
  });
});
