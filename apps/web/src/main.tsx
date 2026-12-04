import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { applyTheme, readTheme } from './lib/theme';
import './index.css';

// Applied before the first render (the CSP forbids an inline script in index.html).
applyTheme(readTheme());

// Zero console noise (§15.2): a stray rejection must not surface as an uncaught error.
window.addEventListener('unhandledrejection', (e) => e.preventDefault());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
