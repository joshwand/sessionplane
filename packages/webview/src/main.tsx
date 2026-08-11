import { createRoot } from 'react-dom/client';

import { App } from './App.js';
import './style.css';

const container = document.getElementById('root');
if (container !== null) {
  createRoot(container).render(<App />);
}
