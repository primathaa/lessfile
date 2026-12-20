import React, { Suspense } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { AdminPageSkeleton, AdminShell } from '@/components/admin/AdminShell';
import { ErrorBoundary, ThemeProvider, ToastProvider } from '@/components/ui';
import { AdminAuthProvider } from '@/lib/admin-auth-context';
import { I18nProvider } from '@/lib/i18n';
import { AdminLoginPage } from '@/pages/admin/AdminLoginPage';

const DashboardPage = React.lazy(() => import('@/pages/admin/DashboardPage'));
const BarangPage = React.lazy(() => import('@/pages/admin/BarangPage'));
const UangPage = React.lazy(() => import('@/pages/admin/UangPage'));
const JamPage = React.lazy(() => import('@/pages/admin/JamPage'));
const UserPage = React.lazy(() => import('@/pages/admin/UserPage'));
const PengumumanPage = React.lazy(() => import('@/pages/admin/PengumumanPage'));
const PengaturanPage = React.lazy(() => import('@/pages/admin/PengaturanPage'));
const AuditPage = React.lazy(() => import('@/pages/admin/AuditPage'));

function ProtectedAdminLayout() {
  return (
    <AdminShell>
      <ErrorBoundary>
        <Suspense fallback={<AdminPageSkeleton />}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
    </AdminShell>
  );
}

export function AdminApp() {
  return (
    <ThemeProvider>
      <I18nProvider>
        <ToastProvider placement="admin">
          <BrowserRouter basename="/lessfile">
            <AdminAuthProvider>
              <ErrorBoundary>
                <Routes>
                  <Route path="/admin" element={<AdminLoginPage />} />
                  <Route path="/admin/index.html" element={<Navigate to="/admin" replace />} />

                  {/* Legacy admin/*.html redirects */}
                  <Route
                    path="/admin/home.html"
                    element={<Navigate to="/admin/dashboard" replace />}
                  />
                  <Route path="/admin/home" element={<Navigate to="/admin/dashboard" replace />} />
                  <Route
                    path="/admin/barang.html"
                    element={<Navigate to="/admin/barang" replace />}
                  />
                  <Route path="/admin/uang.html" element={<Navigate to="/admin/uang" replace />} />
                  <Route path="/admin/jam.html" element={<Navigate to="/admin/jam" replace />} />
                  <Route path="/admin/user.html" element={<Navigate to="/admin/user" replace />} />
                  <Route
                    path="/admin/pengumuman.html"
                    element={<Navigate to="/admin/pengumuman" replace />}
                  />
                  <Route
                    path="/admin/pengaturan.html"
                    element={<Navigate to="/admin/pengaturan" replace />}
                  />
                  <Route
                    path="/admin/audit.html"
                    element={<Navigate to="/admin/audit" replace />}
                  />

                  <Route element={<ProtectedAdminLayout />}>
                    <Route path="/admin/dashboard" element={<DashboardPage />} />
                    <Route path="/admin/barang" element={<BarangPage />} />
                    <Route path="/admin/uang" element={<UangPage />} />
                    <Route path="/admin/jam" element={<JamPage />} />
                    <Route path="/admin/user" element={<UserPage />} />
                    <Route path="/admin/pengumuman" element={<PengumumanPage />} />
                    <Route path="/admin/pengaturan" element={<PengaturanPage />} />
                    <Route path="/admin/audit" element={<AuditPage />} />
                  </Route>

                  <Route path="*" element={<Navigate to="/admin" replace />} />
                </Routes>
              </ErrorBoundary>
            </AdminAuthProvider>
          </BrowserRouter>
        </ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
