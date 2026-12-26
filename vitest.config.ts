import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      express: path.join(ROOT, '.upstream', 'node_modules', 'express', 'index.js'),
      'node-persist': path.join(ROOT, 'src', 'runtime', 'shims', 'pkgs', 'node-persist.ts'),
      'node-fetch': path.join(ROOT, 'src', 'runtime', 'shims', 'pkgs', 'node-fetch.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['.upstream/**', '.upstream-*/**', 'dist/**', 'node_modules/**'],
  },
});
