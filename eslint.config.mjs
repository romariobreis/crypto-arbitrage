import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/coverage/**', '**/.turbo/**', '**/node_modules/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/domain/**/*.ts', 'packages/domain/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '../infra/*',
            '../../infra/*',
            '../../../infra/*',
            '@nestjs/*',
            '@prisma/*',
            'ccxt',
            'ioredis',
          ],
        },
      ],
    },
  },
);
