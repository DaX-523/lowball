import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  // The page is served under /t/<token>/, so every link in it has to be relative.
  base: './',
  plugins: [tailwindcss()],
  // The server only allows files of its own, so fonts must not be packed into the CSS.
  build: { assetsInlineLimit: 0 },
});
