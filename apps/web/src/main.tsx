import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { ErrorBoundary } from './design-system/ErrorBoundary.js';
import { ToastProvider } from './design-system/ToastContext.js';
import { CustomerAuthProvider } from './features/auth/CustomerAuthContext.js';
import { PickupLocationProvider } from './features/map/PickupLocationContext.js';
import { I18nProvider } from './lib/i18n.js';
import { queryClient } from './lib/queryClient.js';
import { PlatformProvider } from './platform/context.js';
import { AppRoutes } from './router.js';
import './styles/global.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <PlatformProvider>
            <ToastProvider>
              <BrowserRouter>
                <CustomerAuthProvider>
                  <PickupLocationProvider>
                    <AppRoutes />
                  </PickupLocationProvider>
                </CustomerAuthProvider>
              </BrowserRouter>
            </ToastProvider>
          </PlatformProvider>
        </I18nProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>
);
