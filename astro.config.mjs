// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
export default defineConfig({
  site: 'https://joao-carmassi-studies.github.io',
  // GitHub Pages serves this repo under /deck-resolution/, so only the Actions build needs
  // the prefix; local dev and builds stay at /
  base: process.env.GITHUB_ACTIONS ? '/deck-resolution' : '/',
  vite: {
    // pre-bundling breaks ffmpeg.wasm's `new URL('./worker.js', import.meta.url)` worker
    optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'] },

    plugins: [tailwindcss()],
  },
});