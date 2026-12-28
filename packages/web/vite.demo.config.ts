import * as path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import site from './vercel.demo.json' with { type: 'json' };

/** The public demo: static files, no server and no keys. `npm run demo` builds it and shows it on this computer only. */
export default defineConfig({
  root: path.join(import.meta.dirname, 'demo'),
  publicDir: path.join(import.meta.dirname, 'public'),
  // It may be put in a folder of a site.
  base: './',
  plugins: [tailwindcss()],
  build: { outDir: path.join(import.meta.dirname, 'dist-demo'), emptyOutDir: true },
  // The same content policy as the published page, so a problem with it shows up here first.
  preview: { host: '127.0.0.1', headers: Object.fromEntries(site.headers[0]!.headers.map(({ key, value }) => [key, value])) },
});
