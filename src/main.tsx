import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { LanguageProvider } from './context/LanguageContext.tsx';
import { CompanyProvider } from './context/CompanyContext.tsx';
import { ConfirmProvider } from './context/ConfirmContext.tsx';
import './index.css';

// Register offline Service Worker in production only; unregister any stale SW in dev
if ('serviceWorker' in navigator && typeof window !== 'undefined') {
  window.addEventListener('load', () => {
    if ((import.meta as any).env?.PROD) {
      navigator.serviceWorker.register('/sw.js')
        .then((reg) => {
          console.log('Samira Traders offline engine successfully registered:', reg.scope);
        })
        .catch((err) => {
          console.warn('Offline engine registration failed:', err);
        });
    } else {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((reg) => reg.unregister());
      });
      if ('caches' in window) {
        caches.keys().then((keys) => {
          keys.forEach((k) => caches.delete(k));
        });
      }
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LanguageProvider>
      <CompanyProvider>
        <ConfirmProvider>
          <App />
        </ConfirmProvider>
      </CompanyProvider>
    </LanguageProvider>
  </StrictMode>,
);

