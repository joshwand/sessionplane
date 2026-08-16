import { createRoot } from 'react-dom/client';

import { App } from '../src/App.js';
import '../src/style.css';
import './theme.css';

import { items, models, permission, session } from './fixtures.js';

/**
 * Visual harness: the real App, the real stylesheet, driven by the same
 * postMessage envelopes the extension host sends. It exists so panel geometry
 * can be measured in a browser and compared against the mock, which is
 * impossible from jsdom (no layout) and impractical inside VS Code (no DOM
 * access from outside the webview).
 *
 * Not part of the extension build: `vite build` has a single `src/main.tsx`
 * entry and never sees this directory.
 */

/** VS Code sets one of these on body; the token layer branches on them. */
document.body.classList.add('vscode-dark');

const container = document.getElementById('root');
if (container !== null) createRoot(container).render(<App />);

const post = (message: unknown): void => {
  window.postMessage(message, '*');
};

// After mount, so the App's message listener is subscribed.
window.setTimeout(() => {
  post({ type: 'snapshot', session, items });
  post({ type: 'models', models });
  post({ type: 'permissionMode', mode: 'default' });
  if (new URLSearchParams(window.location.search).get('blocking') !== 'off') post(permission);
}, 0);
