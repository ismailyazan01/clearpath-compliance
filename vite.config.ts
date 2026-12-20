import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// The review app builds to one self-contained HTML file (dist/index.html), so it can be hosted
// anywhere static (GitHub Pages) or opened straight from disk.
export default defineConfig({
  root: 'web',
  base: './',
  plugins: [viteSingleFile()],
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 2000 },
  server: { fs: { allow: ['..'] } },
});
