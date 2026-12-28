import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary, ThemeProvider, ToastProvider } from '@/components/ui';
import { I18nProvider } from '@/lib/i18n';
import { CashierPage } from '@/pages/pos/CashierPage';

export function KasirApp() {
  return (
    <ThemeProvider>
      <I18nProvider>
        <ToastProvider placement="admin">
          <BrowserRouter basename="/lessfile">
            <ErrorBoundary>
              <Routes>
                <Route path="/kasir" element={<CashierPage />} />
                <Route path="/kasir/" element={<CashierPage />} />
                <Route path="/kasir/index.html" element={<Navigate to="/kasir" replace />} />
                <Route path="*" element={<Navigate to="/kasir" replace />} />
              </Routes>
            </ErrorBoundary>
          </BrowserRouter>
        </ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
