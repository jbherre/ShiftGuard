import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { devApi } from './dev/plugin.js';

export default defineConfig({
  plugins: [react(), devApi()],
  build: {
    target: 'es2023',
    // The CSP has no "data:" for fonts or styles: every asset is a file.
    assetsInlineLimit: 0,
    // Not published: they would only help to read the code of a page behind a login.
    sourcemap: false,
  },
  server: { fs: { allow: ['..'] } },
});
