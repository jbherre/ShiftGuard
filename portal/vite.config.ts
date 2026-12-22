import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { demoPage, devApi } from './dev/plugin.js';

// --mode demo: the public demo, a static site under /ShiftGuard/ on GitHub Pages.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'demo' ? [demoPage()] : [devApi()])],
  base: mode === 'demo' ? '/ShiftGuard/' : '/',
  build: {
    outDir: mode === 'demo' ? 'dist-demo' : 'dist',
    target: 'es2023',
    // The CSP has no "data:" for fonts or styles: every asset is a file.
    assetsInlineLimit: 0,
    // Not published: they would only help to read the code of a page behind a login.
    sourcemap: false,
    // One file: split, zod would run before no-eval.ts and break the CSP.
    ...(mode === 'demo' ? { rolldownOptions: { output: { codeSplitting: false } } } : {}),
  },
  server: { fs: { allow: ['..'] } },
}));
