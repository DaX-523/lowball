import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts'],
    // Docker tests start real containers, so they need more than the 5 second default.
    testTimeout: 60_000,
    hookTimeout: 180_000,
    maxWorkers: 4,
  },
});
