import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/freshclub/**/*.test.ts', 'tests/freshclub/**/*.test.tsx'],
    testTimeout: 30000,
    hookTimeout: 30000,
    maxWorkers: 1,
  },
});
