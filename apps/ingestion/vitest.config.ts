import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.spec.ts', 'src/main.ts', 'src/**/__fixtures__/**'],
      thresholds: {
        'src/domain/**/*.ts': {
          lines: 85,
          functions: 85,
          statements: 85,
        },
        'src/application/**/*.ts': {
          lines: 85,
          functions: 85,
          statements: 85,
        },
      },
    },
  },
});
