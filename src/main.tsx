import { createRoot } from 'react-dom/client';

import App from './App';
import { ErrorBoundary } from '@/components/error-boundary';

import { SHARED } from './studio/storage';
import { sendSongs } from './studio/bring';
import './index.css';

// The new address opened this page to collect the songs kept here (studio/bring.ts).
const handingOver = !SHARED && location.hash === '#send-songs';

if (handingOver) void sendSongs(document.getElementById('root')!);
else createRoot(document.getElementById('root')!, {
  // Keeps caught errors off reportError(), which would raise the dev overlay.
  onCaughtError: (error, errorInfo) => {
    console.error(error, errorInfo.componentStack);
  },
}).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);

if (!handingOver && 'serviceWorker' in navigator && import.meta.env.PROD) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!refreshing) {
      refreshing = true;
      window.location.reload();
    }
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' })
      .then(registration => {
        const update = () => { registration.update().catch(() => {}); }; // no signal: it looks again later
        update();
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) update();
        });
      })
      .catch(error => { console.warn('Offline installation is unavailable:', error); });
  });
}
