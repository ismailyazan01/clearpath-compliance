import { defineConfig } from 'vitest/config';

// Tests live in test/ and cover the audit pipeline and the review domain logic (vite.config.ts is for the web app).
export default defineConfig({
  test: { root: '.', include: ['test/**/*.test.ts'], testTimeout: 30_000 },
});
