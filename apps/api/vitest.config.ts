import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      include: [
        'src/modules/identity/**/*.ts',
        'src/modules/arbitrage/**/*.ts',
        'src/config/**/*.ts',
      ],
      exclude: [
        'src/**/*.spec.ts',
        'src/modules/identity/tests/**',
        'src/modules/arbitrage/tests/**',
      ],
      thresholds: {
        lines: 85,
        functions: 85,
        branches: 85,
        statements: 85,
      },
    },
  },
});
