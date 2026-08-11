import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Fixed output names so the extension host can reference main.js/main.css
// without reading a manifest.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: 'src/main.tsx',
      output: {
        entryFileNames: 'main.js',
        assetFileNames: 'main.[ext]',
        format: 'iife',
      },
    },
  },
});
