import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  KeyRound,
  RefreshCw,
  Save,
  Server,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Field,
  Input,
  Skeleton,
  Textarea,
  useToast,
} from '@/components/ui';
import { useAdminAuth } from '@/lib/admin-auth-context';
import { ApiError, apiRequest, getConfiguredApiUrl } from '@/lib/api';
import { triggerDownload } from '@/lib/csv';
import { useI18n } from '@/lib/i18n';
import { SWR_POLICIES, invalidateSwrKey, useSwrQuery } from '@/lib/swr';
import type { AdminAccount, AdminSettings } from '@/lib/types';

export default function PengaturanPage() {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const { token, admin, isOwner, updateAdminAccount, signOut } = useAdminAuth();

  if (typeof document !== 'undefined') {
    document.title = `${t('admin.pengaturan.title')} — ${t('admin.brandTitle')}`;
  }

  const settingsQuery = useSwrQuery<AdminSettings>(
    token ? 'admin:settings' : null,
    async () => {
      const res = await apiRequest<{ settings: AdminSettings }>('/admin/settings', {
        method: 'GET',
        token,
        authScope: 'admin',
      });
      return res.settings;
    },
    SWR_POLICIES.adminSettings,
  );

  // Store & Maintenance Settings
  const [storeName, setStoreName] = useState('');
  const [whatsappAdmin, setWhatsappAdmin] = useState('');
  const [openHours, setOpenHours] = useState('');
  const [maintMode, setMaintMode] = useState(false);
  const [maintMsg, setMaintMsg] = useState('');
  const [threshold, setThreshold] = useState('10');
  const [notifTx, setNotifTx] = useState(true);
  const [notifStock, setNotifStock] = useState(true);
  const [notifShift, setNotifShift] = useState(false);
  const [savingSystem, setSavingSystem] = useState(false);

  // Admin Profile
  const [adminName, setAdminName] = useState(admin?.name ?? '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Password Change
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [savingPwd, setSavingPwd] = useState(false);

  // Connection & Backup
  const [testingConn, setTestingConn] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);

  useEffect(() => {
    if (admin?.name) setAdminName(admin.name);
  }, [admin?.name]);

  useEffect(() => {
    const s = settingsQuery.data;
    if (!s) return;
    setStoreName(s.store_name || '');
    setWhatsappAdmin(s.whatsapp_admin || '');
    setOpenHours(s.open_hours || '');
    setMaintMode(String(s.maintenance_mode).toLowerCase() === 'true');
    setMaintMsg(s.maintenance_message || '');
    setThreshold(s.low_stock_threshold || '10');
    setNotifTx(String(s.notif_new_tx).toLowerCase() === 'true');
    setNotifStock(String(s.notif_low_stock).toLowerCase() === 'true');
    setNotifShift(String(s.notif_shift).toLowerCase() === 'true');
  }, [settingsQuery.data]);

  const handleSaveSystemSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !isOwner) return;
    const snapshot = settingsQuery.data;
    setSavingSystem(true);

    const payload: AdminSettings = {
      store_name: storeName.trim(),
      whatsapp_admin: whatsappAdmin.trim(),
      open_hours: openHours.trim(),
      maintenance_mode: maintMode ? 'true' : 'false',
      maintenance_message: maintMsg.trim(),
      low_stock_threshold: threshold.trim() || '10',
      notif_new_tx: notifTx ? 'true' : 'false',
      notif_low_stock: notifStock ? 'true' : 'false',
      notif_shift: notifShift ? 'true' : 'false',
    };

    settingsQuery.mutate(payload);

    try {
      const res = await apiRequest<{ settings: AdminSettings }>('/settings', {
        method: 'PUT',
        token,
        authScope: 'admin',
        body: payload as unknown as Record<string, unknown>,
      });
      settingsQuery.mutate(res.settings);
      invalidateSwrKey('settings');
      pushToast(t('admin.pengaturan.systemSavedToast'), 'success');
    } catch (err) {
      if (snapshot) settingsQuery.mutate(snapshot);
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setSavingSystem(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || adminName.trim().length < 2) return;
    setSavingProfile(true);
    try {
      const res = await apiRequest<{ admin: AdminAccount }>('/auth/profile', {
        method: 'PUT',
        token,
        authScope: 'admin',
        body: { name: adminName.trim() },
      });
      updateAdminAccount(res.admin);
      pushToast(t('admin.pengaturan.profileSavedToast'), 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setPwdError(null);

    if (newPassword.length < 8) {
      setPwdError(t('admin.pengaturan.pwdTooShort'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError(t('admin.pengaturan.pwdMismatch'));
      return;
    }

    setSavingPwd(true);
    try {
      const res = await apiRequest<{ require_relogin?: boolean }>('/auth/password', {
        method: 'PUT',
        token,
        authScope: 'admin',
        body: {
          oldPassword,
          newPassword,
        },
      });
      pushToast(t('admin.pengaturan.pwdChangedRelogin'), 'success');
      if (res.require_relogin !== false) {
        await signOut('password_changed');
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('common.networkError');
      setPwdError(msg);
      pushToast(msg, 'error');
    } finally {
      setSavingPwd(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    try {
      await apiRequest('/settings', { method: 'GET', authScope: 'public' });
      pushToast(t('admin.pengaturan.connHealthy'), 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setTestingConn(false);
    }
  };

  const handleDownloadBackup = async () => {
    if (!token || !isOwner) return;
    setDownloadingBackup(true);
    try {
      const res = await apiRequest<{ dump: Record<string, unknown>; generated_at: string }>(
        '/backup',
        {
          method: 'GET',
          token,
          authScope: 'admin',
        },
      );
      const filename = `lessfille-backup-${new Date().toISOString().slice(0, 10)}.json`;
      triggerDownload(
        filename,
        JSON.stringify(
          {
            generated_at: res.generated_at,
            dump: res.dump,
          },
          null,
          2,
        ),
        'application/json;charset=utf-8',
      );
      pushToast(t('admin.pengaturan.backupSuccessToast'), 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setDownloadingBackup(false);
    }
  };

  const configuredUrl = getConfiguredApiUrl();

  return (
    <div className="max-w-4xl flex flex-col gap-5 min-w-0">
      <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
        {t('admin.pengaturan.subtitle')}
      </p>

      {settingsQuery.isLoading ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : settingsQuery.error ? (
        <ErrorState
          title={t('common.errorTitle')}
          description={settingsQuery.error.message}
          retryLabel={t('common.retry')}
          onRetry={() => void settingsQuery.refresh(true)}
        />
      ) : (
        <Card>
          <form
            onSubmit={(e) => void handleSaveSystemSettings(e)}
            className="flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h2 className="text-[16px] font-bold m-0">
                {t('admin.pengaturan.storeSectionTitle')}
              </h2>
              {!isOwner ? <Badge tone="neutral">{t('common.readOnlyStaff')}</Badge> : null}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <Field label={t('admin.pengaturan.fieldStoreName')} required>
                {({ id }) => (
                  <Input
                    id={id}
                    disabled={!isOwner}
                    value={storeName}
                    onChange={(e) => setStoreName(e.target.value)}
                  />
                )}
              </Field>
              <Field label={t('admin.pengaturan.fieldWhatsapp')} required>
                {({ id }) => (
                  <Input
                    id={id}
                    type="tel"
                    inputMode="tel"
                    disabled={!isOwner}
                    value={whatsappAdmin}
                    onChange={(e) => setWhatsappAdmin(e.target.value)}
                  />
                )}
              </Field>
              <Field label={t('admin.pengaturan.fieldOpenHours')} required>
                {({ id }) => (
                  <Input
                    id={id}
                    disabled={!isOwner}
                    value={openHours}
                    onChange={(e) => setOpenHours(e.target.value)}
                  />
                )}
              </Field>
            </div>

            <div
              className="p-3.5 rounded-[var(--radius-element)] flex flex-col gap-3"
              style={{ backgroundColor: 'var(--color-bg-muted)' }}
            >
              <label className="inline-flex items-center gap-2 min-h-[40px] text-[13px] font-bold cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isOwner}
                  checked={maintMode}
                  onChange={(e) => setMaintMode(e.target.checked)}
                  className="w-4 h-4"
                />
                <span>{t('admin.pengaturan.fieldMaintMode')}</span>
              </label>

              <Field label={t('admin.pengaturan.fieldMaintMsg')} required>
                {({ id }) => (
                  <Textarea
                    id={id}
                    rows={2}
                    disabled={!isOwner}
                    value={maintMsg}
                    onChange={(e) => setMaintMsg(e.target.value)}
                  />
                )}
              </Field>

              {maintMode ? (
                <div className="flex flex-col gap-1">
                  <span
                    className="text-[11px] font-semibold"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {t('admin.pengaturan.maintPreviewLabel')}
                  </span>
                  <div
                    className="px-3 py-2 rounded-[var(--radius-element)] flex items-center gap-2 text-[12px] font-semibold"
                    style={{
                      backgroundColor: 'var(--color-warning-muted)',
                      color: 'var(--color-warning)',
                      border: '1px solid var(--color-warning)',
                    }}
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{maintMsg || t('maintenance.banner')}</span>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="pt-2 border-t border-[var(--color-border-subtle)] flex flex-col gap-3">
              <h3 className="text-[14px] font-bold m-0">
                {t('admin.pengaturan.notifSectionTitle')}
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <Field label={t('admin.pengaturan.fieldThreshold')}>
                  {({ id }) => (
                    <Input
                      id={id}
                      type="number"
                      min={0}
                      max={1000}
                      disabled={!isOwner}
                      value={threshold}
                      onChange={(e) => setThreshold(e.target.value)}
                    />
                  )}
                </Field>

                <div className="flex flex-col gap-1.5">
                  <label className="inline-flex items-center gap-2 min-h-[36px] text-[13px] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isOwner}
                      checked={notifTx}
                      onChange={(e) => setNotifTx(e.target.checked)}
                      className="w-4 h-4"
                    />
                    <span>{t('admin.pengaturan.fieldNotifTx')}</span>
                  </label>
                  <label className="inline-flex items-center gap-2 min-h-[36px] text-[13px] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isOwner}
                      checked={notifStock}
                      onChange={(e) => setNotifStock(e.target.checked)}
                      className="w-4 h-4"
                    />
                    <span>{t('admin.pengaturan.fieldNotifStock')}</span>
                  </label>
                  <label className="inline-flex items-center gap-2 min-h-[36px] text-[13px] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isOwner}
                      checked={notifShift}
                      onChange={(e) => setNotifShift(e.target.checked)}
                      className="w-4 h-4"
                    />
                    <span>{t('admin.pengaturan.fieldNotifShift')}</span>
                  </label>
                </div>
              </div>
            </div>

            {isOwner ? (
              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  loading={savingSystem}
                  leftIcon={<Save className="w-4 h-4" aria-hidden="true" />}
                >
                  {t('admin.pengaturan.saveSystemBtn')}
                </Button>
              </div>
            ) : null}
          </form>
        </Card>
      )}

      {/* Admin Profile & Password Section */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
        <Card>
          <form onSubmit={(e) => void handleSaveProfile(e)} className="flex flex-col gap-3.5">
            <h2 className="text-[16px] font-bold m-0">
              {t('admin.pengaturan.profileSectionTitle')}
            </h2>

            <Field label={t('admin.pengaturan.fieldAdminName')} required>
              {({ id }) => (
                <Input
                  id={id}
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                />
              )}
            </Field>

            <Field label={t('admin.pengaturan.fieldAdminEmail')}>
              {({ id }) => <Input id={id} value={admin?.email ?? ''} disabled />}
            </Field>

            <Field label={t('admin.pengaturan.fieldAdminRole')}>
              {({ id }) => (
                <Input id={id} value={(admin?.role ?? 'staff').toUpperCase()} disabled />
              )}
            </Field>

            <div className="flex justify-end">
              <Button type="submit" variant="outline" loading={savingProfile}>
                {t('admin.pengaturan.saveProfileBtn')}
              </Button>
            </div>
          </form>
        </Card>

        <Card>
          <form onSubmit={(e) => void handleSavePassword(e)} className="flex flex-col gap-3.5">
            <h2 className="text-[16px] font-bold m-0">
              {t('admin.pengaturan.passwordSectionTitle')}
            </h2>

            <Field label={t('admin.pengaturan.fieldOldPwd')} required>
              {({ id }) => (
                <Input
                  id={id}
                  type="password"
                  autoComplete="current-password"
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                />
              )}
            </Field>

            <Field label={t('admin.pengaturan.fieldNewPwd')} required>
              {({ id }) => (
                <Input
                  id={id}
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              )}
            </Field>

            <Field label={t('admin.pengaturan.fieldConfirmPwd')} required>
              {({ id }) => (
                <Input
                  id={id}
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              )}
            </Field>

            {pwdError ? (
              <p role="alert" className="text-[12px] font-medium m-0" style={{ color: 'var(--color-error)' }}>
                {pwdError}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                loading={savingPwd}
                leftIcon={<KeyRound className="w-4 h-4" aria-hidden="true" />}
              >
                {t('admin.pengaturan.savePasswordBtn')}
              </Button>
            </div>
          </form>
        </Card>
      </div>

      {/* Read-Only Backend Endpoint & Owner JSON Backup (SEC-09, C-13, C-16) */}
      <Card className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
            <h2 className="text-[16px] font-bold m-0">
              {t('admin.pengaturan.connSectionTitle')}
            </h2>
          </div>
          <Badge tone={configuredUrl ? 'success' : 'warning'}>
            {configuredUrl ? (
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('admin.pengaturan.connHealthy')}</span>
              </span>
            ) : (
              t('admin.pengaturan.connUnconfigured')
            )}
          </Badge>
        </div>

        <Field label={t('admin.pengaturan.connEndpointLabel')}>
          {({ id }) => (
            <Input
              id={id}
              value={configuredUrl || '—'}
              readOnly
              disabled
              className="font-mono text-[12px]"
            />
          )}
        </Field>

        <div className="flex items-center justify-between gap-3 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            loading={testingConn}
            leftIcon={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
            onClick={() => void handleTestConnection()}
          >
            {t('admin.pengaturan.testConnBtn')}
          </Button>

          {isOwner ? (
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                variant="secondary"
                size="sm"
                loading={downloadingBackup}
                leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
                onClick={() => void handleDownloadBackup()}
              >
                {t('admin.pengaturan.backupBtn')}
              </Button>
            </div>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
