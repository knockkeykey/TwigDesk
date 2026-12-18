import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cpSync } from 'node:fs';
import { resolve } from 'node:path';

const output = resolve(__dirname, 'dist-preview');
export default defineConfig({
  root: resolve(__dirname, 'src/preview'),
  base: './',
  publicDir: false,
  envDir: false,
  define: { __PREVIEW_TIME__: JSON.stringify(new Date().toISOString()) },
  resolve: { alias: [
    { find: /^\.\/FeedbackPanel$/, replacement: resolve(__dirname, 'src/preview/offline.tsx') },
    { find: /^\.\.\/shared\/useQuests$/, replacement: resolve(__dirname, 'src/preview/offline.tsx') },
    { find: /^\.\.\/shared\/useAiTitles$/, replacement: resolve(__dirname, 'src/preview/offline.tsx') },
  ] },
  plugins: [react(), {
    name: 'preview-static-files',
    apply: 'build',
    writeBundle() {
      cpSync(resolve(__dirname, 'src/preview/app.webmanifest'), resolve(output, 'app.webmanifest'));
      for (const path of ['emojis', 'icons/icon-128.png']) {
        cpSync(resolve(__dirname, 'public', path), resolve(output, path), { recursive: true });
      }
    },
  }],
  build: { outDir: output, emptyOutDir: true },
});
