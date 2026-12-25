import * as path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

/** The public demo: static files, no server and no keys. `npm run demo` builds it and shows it on this computer only. */
export default defineConfig({
  root: path.join(import.meta.dirname, 'demo'),
  publicDir: path.join(import.meta.dirname, 'public'),
  // It may be put in a folder of a site.
  base: './',
  plugins: [tailwindcss()],
  build: { outDir: path.join(import.meta.dirname, 'dist-demo'), emptyOutDir: true },
  preview: { host: '127.0.0.1' },
});
