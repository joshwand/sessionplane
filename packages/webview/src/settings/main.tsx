import { createRoot } from 'react-dom/client';
import { Settings } from './Settings.js';
import '../settings.css';

const container = document.getElementById('root');
if (container !== null) createRoot(container).render(<Settings />);
