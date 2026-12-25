import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The tests in evals/tasks belong to the tasks. They run in the sandbox, not here.
    include: ['packages/**/*.test.ts', 'evals/*.test.ts'],
    // Docker tests start real containers, so they need more than the 5 second default.
    testTimeout: 60_000,
    hookTimeout: 180_000,
    maxWorkers: 4,
    maxConcurrency: 4,
  },
});
