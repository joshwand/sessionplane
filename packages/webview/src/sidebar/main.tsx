import { createRoot } from 'react-dom/client';

import { Sidebar } from './Sidebar.js';
import './sidebar.css';

const container = document.getElementById('root');
if (container !== null) {
  createRoot(container).render(<Sidebar />);
}
