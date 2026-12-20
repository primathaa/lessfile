import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary, ThemeProvider, ToastProvider } from '@/components/ui';
import { CartProvider } from '@/lib/cart-store';
import { I18nProvider } from '@/lib/i18n';
import { StorefrontDataProvider } from '@/lib/storefront-data';
import { CartPage } from '@/pages/storefront/CartPage';
import { HomePage } from '@/pages/storefront/HomePage';
import { MemberLoginPage, MemberRegisterPage } from '@/pages/storefront/MemberAuthPages';
import {
  MemberAddressesPage,
  MemberHistoryPage,
  MemberProfilePage,
} from '@/pages/storefront/MemberPortalPages';
import { TrackOrderPage } from '@/pages/storefront/TrackOrderPage';

export function App() {
  return (
    <ThemeProvider>
      <I18nProvider>
        <ToastProvider placement="storefront">
          <CartProvider>
            <StorefrontDataProvider>
              <BrowserRouter basename="/lessfile">
                <ErrorBoundary>
                  <Routes>
                    <Route path="/" element={<HomePage />} />
                    <Route path="/index.html" element={<Navigate to="/" replace />} />
                    <Route path="/cart" element={<CartPage />} />
                    <Route path="/cart/index.html" element={<Navigate to="/cart" replace />} />
                    <Route path="/lacak-pesanan" element={<TrackOrderPage />} />
                    <Route path="/akun/masuk" element={<MemberLoginPage />} />
                    <Route path="/akun/daftar" element={<MemberRegisterPage />} />
                    <Route path="/akun" element={<MemberProfilePage />} />
                    <Route path="/akun/alamat" element={<MemberAddressesPage />} />
                    <Route path="/akun/riwayat" element={<MemberHistoryPage />} />

                    {/* Legacy user/*.html compatibility redirects */}
                    <Route path="/user" element={<Navigate to="/" replace />} />
                    <Route path="/user/index.html" element={<Navigate to="/" replace />} />
                    <Route path="/user/katalog.html" element={<Navigate to="/" replace />} />
                    <Route path="/user/keranjang.html" element={<Navigate to="/cart" replace />} />
                    <Route path="/user/profil.html" element={<Navigate to="/akun" replace />} />
                    <Route
                      path="/user/riwayat.html"
                      element={<Navigate to="/akun/riwayat" replace />}
                    />

                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </ErrorBoundary>
              </BrowserRouter>
            </StorefrontDataProvider>
          </CartProvider>
        </ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
