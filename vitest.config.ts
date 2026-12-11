import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // End-to-end tests spawn real server processes through tsx; cold starts on CI are slow.
    testTimeout: 30_000,
  },
});
