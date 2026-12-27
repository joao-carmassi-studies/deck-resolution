// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';

// GitHub Pages serves this repo under /deck-resolution/, so only the Actions build needs
// the prefix; local dev and builds stay at /
const base = process.env.GITHUB_ACTIONS ? '/deck-resolution/' : '/';

// https://astro.build/config
export default defineConfig({
  site: 'https://joao-carmassi-studies.github.io',
  base,
  // the video page is part of the crop page now; Astro does not add base to the destination
  redirects: { '/video-to-gif': `${base}crop/` },
  vite: {
    // pre-bundling breaks ffmpeg.wasm's `new URL('./worker.js', import.meta.url)` worker
    optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'] },

    plugins: [tailwindcss()],
  },
});