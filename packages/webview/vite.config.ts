import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Two entries, one per webview the extension hosts: `main` is the chat panel,
// `sidebar` is the sessions view. Fixed entry and asset names so the extension
// host can reference main.js/main.css and sidebar.js/sidebar.css without
// reading a manifest; shared code lands in hashed chunks beside them, which
// the host never names because the ES entries import them by relative path.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        main: 'src/main.tsx',
        sidebar: 'src/sidebar/main.tsx',
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunk-[name]-[hash].js',
        assetFileNames: '[name].[ext]',
        format: 'es',
      },
    },
  },
});
