import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The junction view audit page alone (scripts/dev/jv-audit.cjs), built so a run is not reloaded
// by edits: `npx vite build --config vite.audit.config.ts --outDir <dir>`, then serve the folder.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: { audit: resolve(__dirname, 'jv-audit.html') } },
  },
});
