import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json', 'html'],
      exclude: [
        'node_modules/',
        'dist/',
        'tests/',
        '**/*.d.ts',
        '**/*.config.ts',
        '**/*.test.ts',
        '**/*.spec.ts',
      ],
      // Set to the coverage measured at 1.12.4, so it can only go up. The key used to
      // be misspelled `threshold`, which vitest ignored.
      thresholds: {
        branches: 69,
        functions: 74,
        lines: 79,
        statements: 78,
      },
    },
  },
});
