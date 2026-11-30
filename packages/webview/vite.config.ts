import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * Stylesheets the extension host links by name, one per entry. The host builds
 * its document from the entry name alone (`${entry}.css`), so a CSS asset under
 * any other name would be emitted and never loaded.
 */
const ENTRY_STYLESHEETS = ['main.css', 'sidebar.css', 'settings.css'];

/**
 * Fails the build if the bundle emits a stylesheet the host does not link.
 * Today all CSS is imported from the two entries and lands in their own assets;
 * the first shared component with a CSS import would move styles into a chunk
 * asset instead, and without this the sidebar would simply render unstyled.
 */
function assertLinkableStylesheets(): Plugin {
  return {
    name: 'sessionplane-assert-linkable-stylesheets',
    generateBundle(_options, bundle) {
      const stray = Object.keys(bundle).filter(
        (name) => name.endsWith('.css') && !ENTRY_STYLESHEETS.includes(name),
      );
      if (stray.length > 0) {
        throw new Error(
          `webview build emitted stylesheets no webview host links: ${stray.join(', ')}. ` +
            `The host loads only ${ENTRY_STYLESHEETS.join(' and ')}. Either import the styles ` +
            `from an entry, or teach webview-html.ts to link the extra assets.`,
        );
      }
    },
  };
}

// Two entries, one per webview the extension hosts: `main` is the chat panel,
// `sidebar` is the sessions view. Fixed entry and asset names so the extension
// host can reference main.js/main.css and sidebar.js/sidebar.css without
// reading a manifest; shared code lands in hashed chunks beside them, which
// the host never names because the ES entries import them by relative path.
export default defineConfig({
  plugins: [react(), assertLinkableStylesheets()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        main: 'src/main.tsx',
        sidebar: 'src/sidebar/main.tsx',
        settings: 'src/settings/main.tsx',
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
