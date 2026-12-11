import fs from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

function readPluginVersion(): string {
  try {
    const raw = fs.readFileSync(new URL('../../plugin.json', import.meta.url), 'utf-8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback if plugin.json is unavailable
  }
  return '0.0.0';
}

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  define: {
    __ALONG_MEETING_VERSION__: JSON.stringify(readPluginVersion()),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
  },
});
