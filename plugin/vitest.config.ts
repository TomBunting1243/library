import {defineConfig} from 'vitest/config';
import {fileURLToPath} from 'node:url';
export default defineConfig({
  define: {LIBRARY_FREEZE_CACHES: 'true', LIBRARY_BUILD: JSON.stringify('test')},
  resolve: {alias: {obsidian: fileURLToPath(new URL('./tests/obsidian-mock.ts', import.meta.url))}},
  test: {environment: 'jsdom', include: ['tests/**/*.test.ts'], exclude: ['tests/**/*.perf.test.ts'], restoreMocks: true, testTimeout: 10000},
});
