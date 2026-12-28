import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Clock,
  ExternalLink,
  KeyRound,
  Lock,
  Pencil,
  RefreshCw,
  Store,
  Trash2,
} from 'lucide-react';
import { OutletStatusBadge } from '@/components/storefront/OutletStatusWidgets';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  ResponsiveTable,
  Select,
  Skeleton,
  useToast,
  type TableColumn,
} from '@/components/ui';
import { useAdminAuth } from '@/lib/admin-auth-context';
import { ApiError } from '@/lib/api';
import { formatJakartaDateTime } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import {
  adminDeleteCashierPin,
  adminListCashierPins,
  adminToggleCashierPin,
  adminUpsertCashierPin,
  getPublicOutletsStatus,
  updateOutletSchedule,
} from '@/lib/pos-api';
import { POS_BRANCH_DIRECTORY, isOvernightSchedule } from '@/lib/pos-receipt';
import { parseHhMm } from '@/lib/pos-schedule';
import type { CashierPinItem, PublicOutletStatus } from '@/lib/types';

interface EditOutletScheduleDialogProps {
  outlet: PublicOutletStatus | null;
  saving: boolean;
  onClose: () => void;
  onSave: (outletId: string, openTime: string, closeTime: string) => void | Promise<void>;
}

function EditOutletScheduleDialog({
  outlet,
  saving,
  onClose,
  onSave,
}: EditOutletScheduleDialogProps) {
  const { t } = useI18n();
  const [openTime, setOpenTime] = useState('10:00');
  const [closeTime, setCloseTime] = useState('22:00');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (outlet) {
      setOpenTime(outlet.open_time || '10:00');
      setCloseTime(outlet.close_time || '22:00');
      setErr(null);
    }
  }, [outlet]);

  const overnight = isOvernightSchedule(openTime, closeTime);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!outlet) return;
    const pOpen = parseHhMm(openTime);
    const pClose = parseHhMm(closeTime);
    if (!pOpen || !pClose) {
      setErr(t('pos.outletScheduleInvalid'));
      return;
    }
    setErr(null);
    void onSave(outlet.outlet_id, pOpen.formatted, pClose.formatted);
  };

  return (
    <Dialog
      open={Boolean(outlet)}
      onClose={onClose}
      title={t('pos.adminScheduleModalTitle', { branch: outlet?.name || '' })}
      closeLabel={t('common.close')}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t('pos.outletOpenTimeLabel')} required>
            {({ id }) => (
              <Input
                id={id}
                type="time"
                value={openTime}
                onChange={(e) => {
                  setOpenTime(e.target.value);
                  setErr(null);
                }}
              />
            )}
          </Field>
          <Field label={t('pos.outletCloseTimeLabel')} required>
            {({ id }) => (
              <Input
                id={id}
                type="time"
                value={closeTime}
                onChange={(e) => {
                  setCloseTime(e.target.value);
                  setErr(null);
                }}
              />
            )}
          </Field>
        </div>

        <div
          className="text-[12px] font-medium px-3 py-2 rounded-[var(--radius-element)]"
          style={{
            backgroundColor: overnight ? 'var(--color-warning-muted)' : 'var(--color-bg-muted)',
            color: overnight ? 'var(--color-warning)' : 'var(--color-text-secondary)',
          }}
        >
          {overnight
            ? t('pos.outletOvernightNotice', { open: openTime, close: closeTime })
            : t('pos.outletNormalNotice', { open: openTime, close: closeTime })}
        </div>

        {err ? (
          <p role="alert" className="text-[12px] font-semibold m-0" style={{ color: 'var(--color-error)' }}>
            {err}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="outline" size="md" onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" size="md" loading={saving}>
            {t('pos.outletScheduleSaveBtn')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export default function AdminKasirOpsTab() {
  const { t, locale } = useI18n();
  const { pushToast } = useToast();
  const { token, isOwner } = useAdminAuth();

  // Outlets live state
  const [outlets, setOutlets] = useState<PublicOutletStatus[]>([]);
  const [outletsLoading, setOutletsLoading] = useState(true);
  const [outletsError, setOutletsError] = useState<string | null>(null);
  const [editingOutlet, setEditingOutlet] = useState<PublicOutletStatus | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Cashier PINs state (Owner-only)
  const [pins, setPins] = useState<CashierPinItem[]>([]);
  const [pinsLoading, setPinsLoading] = useState<boolean>(isOwner);
  const [pinsError, setPinsError] = useState<string | null>(null);

  // Add / Reset PIN form state (stable top-level inputs)
  const [pinBranch, setPinBranch] = useState<string>(POS_BRANCH_DIRECTORY[0].outlet_id);
  const [pinStaffName, setPinStaffName] = useState('');
  const [pinValue, setPinValue] = useState('');
  const [pinFormError, setPinFormError] = useState<string | null>(null);
  const [savingPin, setSavingPin] = useState(false);
  const [togglingPinId, setTogglingPinId] = useState<string | null>(null);
  const [deleteTargetPin, setDeleteTargetPin] = useState<CashierPinItem | null>(null);
  const [deletingPin, setDeletingPin] = useState(false);

  const loadOutlets = useCallback(async () => {
    setOutletsLoading(true);
    setOutletsError(null);
    try {
      const res = await getPublicOutletsStatus();
      setOutlets(Array.isArray(res.outlets) ? res.outlets : []);
    } catch (err) {
      setOutletsError(err instanceof ApiError ? err.message : t('common.networkError'));
    } finally {
      setOutletsLoading(false);
    }
  }, [t]);

  const loadPins = useCallback(async () => {
    if (!token || !isOwner) {
      setPinsLoading(false);
      return;
    }
    setPinsLoading(true);
    setPinsError(null);
    try {
      const res = await adminListCashierPins(token);
      setPins(Array.isArray(res.items) ? res.items : []);
    } catch (err) {
      setPinsError(err instanceof ApiError ? err.message : t('common.networkError'));
    } finally {
      setPinsLoading(false);
    }
  }, [isOwner, t, token]);

  useEffect(() => {
    void loadOutlets();
    void loadPins();
  }, [loadOutlets, loadPins]);

  const handleSaveSchedule = async (outletId: string, openTime: string, closeTime: string) => {
    if (!token) return;
    setSavingSchedule(true);
    try {
      const res = await updateOutletSchedule(
        outletId,
        token,
        { open_time: openTime, close_time: closeTime },
        'admin',
      );
      setOutlets((prev) => prev.map((o) => (o.outlet_id === outletId ? res.outlet : o)));
      setEditingOutlet(null);
      pushToast(t('pos.outletScheduleSavedToast'), 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !isOwner) return;
    setPinFormError(null);

    const cleanStaff = pinStaffName.trim();
    const cleanPin = pinValue.replace(/\D+/g, '');
    if (cleanStaff.length < 2) {
      setPinFormError(t('pos.adminPinValidationStaff'));
      return;
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      setPinFormError(t('pos.adminPinValidationPin'));
      return;
    }

    setSavingPin(true);
    try {
      const res = await adminUpsertCashierPin(token, {
        outlet_id: pinBranch,
        staff_name: cleanStaff,
        pin: cleanPin,
        is_active: true,
      });
      setPins((prev) => {
        const exists = prev.some((p) => p.pin_id === res.item.pin_id);
        return exists
          ? prev.map((p) => (p.pin_id === res.item.pin_id ? res.item : p))
          : [res.item, ...prev];
      });
      setPinStaffName('');
      setPinValue('');
      pushToast(t('pos.adminPinSavedToast'), 'success');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('common.networkError');
      setPinFormError(msg);
      pushToast(msg, 'error');
    } finally {
      setSavingPin(false);
    }
  };

  const handleTogglePin = useCallback(
    async (item: CashierPinItem) => {
      if (!token || !isOwner) return;
      setTogglingPinId(item.pin_id);
      try {
        const res = await adminToggleCashierPin(token, item.pin_id, {
          is_active: !item.is_active,
        });
        setPins((prev) => prev.map((p) => (p.pin_id === item.pin_id ? res.item : p)));
        pushToast(t('pos.adminPinToggledToast'), 'success');
      } catch (err) {
        pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
      } finally {
        setTogglingPinId(null);
      }
    },
    [isOwner, pushToast, t, token],
  );

  const handleConfirmDeletePin = async () => {
    if (!token || !isOwner || !deleteTargetPin) return;
    setDeletingPin(true);
    try {
      await adminDeleteCashierPin(token, deleteTargetPin.pin_id);
      setPins((prev) => prev.filter((p) => p.pin_id !== deleteTargetPin.pin_id));
      setDeleteTargetPin(null);
      pushToast(t('pos.adminPinDeletedToast'), 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setDeletingPin(false);
    }
  };

  const pinColumns = useMemo<TableColumn<CashierPinItem>[]>(
    () => [
      {
        key: 'staff',
        header: t('pos.adminPinColStaff'),
        render: (row) => <span className="font-bold">{row.staff_name}</span>,
      },
      {
        key: 'branch',
        header: t('pos.adminPinColBranch'),
        render: (row) => <span>{row.outlet_name || row.outlet_id}</span>,
      },
      {
        key: 'status',
        header: t('pos.adminPinColStatus'),
        render: (row) => (
          <button
            type="button"
            disabled={togglingPinId === row.pin_id}
            aria-pressed={row.is_active}
            onClick={() => void handleTogglePin(row)}
            className="min-h-[38px] px-3 rounded-[var(--radius-full)] text-[12px] font-bold cursor-pointer disabled:opacity-50"
            style={
              row.is_active
                ? {
                    backgroundColor: 'var(--color-success-muted)',
                    color: 'var(--color-success)',
                    border: '1px solid transparent',
                  }
                : {
                    backgroundColor: 'var(--color-bg-muted)',
                    color: 'var(--color-text-secondary)',
                    border: '1px solid var(--color-border-subtle)',
                  }
            }
          >
            {row.is_active ? t('pos.adminPinStatusActive') : t('pos.adminPinStatusInactive')}
          </button>
        ),
      },
      {
        key: 'updated',
        header: t('pos.adminPinColUpdated'),
        numeric: true,
        render: (row) => (
          <span className="text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
            {formatJakartaDateTime(row.updated_at, locale)}
          </span>
        ),
      },
      {
        key: 'actions',
        header: t('pos.adminPinColActions'),
        align: 'right',
        render: (row) => (
          <Button
            size="sm"
            variant="subtle"
            aria-label={`${t('common.delete')} ${row.staff_name}`}
            onClick={() => setDeleteTargetPin(row)}
          >
            <Trash2 className="w-4 h-4" style={{ color: 'var(--color-error)' }} aria-hidden="true" />
          </Button>
        ),
      },
    ],
    [handleTogglePin, locale, t, togglingPinId],
  );

  const kasirHref = `${import.meta.env.BASE_URL}kasir/`;

  return (
    <div className="flex flex-col gap-5 min-w-0">
      {/* Header + Shortcut to /kasir */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-[17px] font-extrabold m-0">{t('pos.adminKasirTitle')}</h2>
          <p className="text-[13px] m-0 mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
            {t('pos.adminKasirSubtitle')}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            size="sm"
            variant="outline"
            leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            onClick={() => {
              void loadOutlets();
              void loadPins();
            }}
          >
            {t('common.refresh')}
          </Button>
          <a
            href={kasirHref}
            target="_blank"
            rel="noopener noreferrer"
            className="no-underline"
          >
            <Button
              size="sm"
              variant="primary"
              leftIcon={<Store className="w-4 h-4" aria-hidden="true" />}
              rightIcon={<ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              {t('pos.adminOpenKasirBtn')}
            </Button>
          </a>
        </div>
      </div>

      {/* Section 1: Cross-Branch Regular Schedules */}
      <Card className="flex flex-col gap-3.5">
        <div>
          <h3 className="text-[15px] font-extrabold m-0 flex items-center gap-2">
            <Clock className="w-4 h-4" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
            <span>{t('pos.adminScheduleSectionTitle')}</span>
          </h3>
          <p className="text-[12px] m-0 mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
            {t('pos.adminScheduleSectionDesc')}
          </p>
        </div>

        {outletsLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Skeleton className="h-[132px] w-full" />
            <Skeleton className="h-[132px] w-full" />
            <Skeleton className="h-[132px] w-full" />
          </div>
        ) : outletsError ? (
          <ErrorState
            title={t('common.errorTitle')}
            description={outletsError}
            retryLabel={t('common.retry')}
            onRetry={() => void loadOutlets()}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {outlets.map((outlet) => {
              const overnight = isOvernightSchedule(outlet.open_time, outlet.close_time);
              return (
                <div
                  key={outlet.outlet_id}
                  className="p-3.5 rounded-[var(--radius-element)] flex flex-col justify-between gap-3"
                  style={{
                    backgroundColor: 'var(--color-bg-surface)',
                    border: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <div className="flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <span className="text-[14px] font-extrabold leading-snug">{outlet.name}</span>
                      <OutletStatusBadge outlet={outlet} />
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="ax-tabular text-[13px] font-bold">
                        {outlet.open_time} – {outlet.close_time} WIB
                      </span>
                      <Badge tone={overnight ? 'warning' : 'neutral'}>
                        {overnight
                          ? t('pos.adminScheduleOvernightTag')
                          : t('pos.adminScheduleNormalTag')}
                      </Badge>
                    </div>

                    {outlet.effective_status === 'holiday' && outlet.holiday_reason ? (
                      <div
                        className="text-[12px] font-semibold"
                        style={{ color: 'var(--color-error)' }}
                      >
                        {t('pos.outletHolidayReason', { reason: outlet.holiday_reason })}
                      </div>
                    ) : null}

                    {outlet.updated_at ? (
                      <div
                        className="text-[11px]"
                        style={{ color: 'var(--color-text-secondary)' }}
                      >
                        {t('pos.adminScheduleLastUpdated', {
                          time: formatJakartaDateTime(outlet.updated_at, locale),
                          by: outlet.updated_by || 'system',
                        })}
                      </div>
                    ) : null}
                  </div>

                  <Button
                    size="sm"
                    variant="outline"
                    fullWidth
                    leftIcon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
                    onClick={() => setEditingOutlet(outlet)}
                  >
                    {t('pos.adminScheduleEditBtn')}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Section 2: Cashier PIN Management */}
      <Card className="flex flex-col gap-4">
        <div>
          <h3 className="text-[15px] font-extrabold m-0 flex items-center gap-2">
            <KeyRound
              className="w-4 h-4"
              style={{ color: 'var(--color-text-accent)' }}
              aria-hidden="true"
            />
            <span>{t('pos.adminPinSectionTitle')}</span>
          </h3>
          <p className="text-[12px] m-0 mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
            {t('pos.adminPinSectionDesc')}
          </p>
        </div>

        {!isOwner ? (
          <div
            className="p-3.5 rounded-[var(--radius-element)] flex items-center gap-2.5 text-[13px] font-medium"
            style={{
              backgroundColor: 'var(--color-bg-muted)',
              color: 'var(--color-text-secondary)',
            }}
          >
            <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('pos.adminPinOwnerOnly')}</span>
          </div>
        ) : (
          <>
            {/* Add / Reset Cashier PIN Form */}
            <form
              onSubmit={(e) => void handleSavePin(e)}
              className="p-3.5 rounded-[var(--radius-element)] flex flex-col gap-3"
              style={{
                backgroundColor: 'var(--color-bg-muted)',
                border: '1px solid var(--color-border-subtle)',
              }}
            >
              <div className="text-[13px] font-bold">{t('pos.adminPinAddTitle')}</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field label={t('pos.adminPinBranchLabel')} required>
                  {({ id }) => (
                    <Select
                      id={id}
                      value={pinBranch}
                      onChange={(e) => {
                        setPinBranch(e.target.value);
                        setPinFormError(null);
                      }}
                    >
                      {POS_BRANCH_DIRECTORY.map((b) => (
                        <option key={b.outlet_id} value={b.outlet_id}>
                          {b.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>

                <Field label={t('pos.adminPinStaffLabel')} required>
                  {({ id }) => (
                    <Input
                      id={id}
                      value={pinStaffName}
                      onChange={(e) => {
                        setPinStaffName(e.target.value);
                        setPinFormError(null);
                      }}
                      placeholder={t('pos.adminPinStaffPlaceholder')}
                    />
                  )}
                </Field>

                <Field label={t('pos.adminPinValueLabel')} required>
                  {({ id }) => (
                    <Input
                      id={id}
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={pinValue}
                      onChange={(e) => {
                        setPinValue(e.target.value.replace(/\D+/g, '').slice(0, 6));
                        setPinFormError(null);
                      }}
                      placeholder={t('pos.adminPinValuePlaceholder')}
                    />
                  )}
                </Field>
              </div>

              {pinFormError ? (
                <p
                  role="alert"
                  className="text-[12px] font-semibold m-0"
                  style={{ color: 'var(--color-error)' }}
                >
                  {pinFormError}
                </p>
              ) : null}

              <div className="flex justify-end">
                <Button type="submit" variant="primary" size="sm" loading={savingPin}>
                  {t('pos.adminPinSaveBtn')}
                </Button>
              </div>
            </form>

            {/* Cashier PIN List */}
            {pinsLoading ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : pinsError ? (
              <ErrorState
                title={t('common.errorTitle')}
                description={pinsError}
                retryLabel={t('common.retry')}
                onRetry={() => void loadPins()}
              />
            ) : pins.length === 0 ? (
              <EmptyState
                icon={<KeyRound className="w-5 h-5" aria-hidden="true" />}
                title={t('pos.adminPinEmptyTitle')}
                description={t('pos.adminPinEmptyDesc')}
              />
            ) : (
              <ResponsiveTable
                ariaLabel={t('pos.adminPinSectionTitle')}
                columns={pinColumns}
                rows={pins}
                getRowKey={(r) => r.pin_id}
                renderMobileCard={(row) => (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[14px] font-bold truncate">{row.staff_name}</div>
                        <div
                          className="text-[12px] truncate"
                          style={{ color: 'var(--color-text-secondary)' }}
                        >
                          {row.outlet_name || row.outlet_id}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={togglingPinId === row.pin_id}
                        aria-pressed={row.is_active}
                        onClick={() => void handleTogglePin(row)}
                        className="min-h-[36px] px-2.5 rounded-[var(--radius-full)] text-[12px] font-bold cursor-pointer"
                        style={
                          row.is_active
                            ? {
                                backgroundColor: 'var(--color-success-muted)',
                                color: 'var(--color-success)',
                                border: '1px solid transparent',
                              }
                            : {
                                backgroundColor: 'var(--color-bg-muted)',
                                color: 'var(--color-text-secondary)',
                                border: '1px solid var(--color-border-subtle)',
                              }
                        }
                      >
                        {row.is_active
                          ? t('pos.adminPinStatusActive')
                          : t('pos.adminPinStatusInactive')}
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span style={{ color: 'var(--color-text-secondary)' }}>
                        {formatJakartaDateTime(row.updated_at, locale)}
                      </span>
                      <Button
                        size="sm"
                        variant="subtle"
                        aria-label={`${t('common.delete')} ${row.staff_name}`}
                        onClick={() => setDeleteTargetPin(row)}
                      >
                        <Trash2
                          className="w-4 h-4"
                          style={{ color: 'var(--color-error)' }}
                          aria-hidden="true"
                        />
                      </Button>
                    </div>
                  </div>
                )}
              />
            )}
          </>
        )}
      </Card>

      {/* Edit Regular Schedule Modal */}
      <EditOutletScheduleDialog
        outlet={editingOutlet}
        saving={savingSchedule}
        onClose={() => setEditingOutlet(null)}
        onSave={handleSaveSchedule}
      />

      {/* Delete PIN Confirmation */}
      <Dialog
        open={Boolean(deleteTargetPin)}
        onClose={() => setDeleteTargetPin(null)}
        title={t('pos.adminPinDeleteTitle')}
        closeLabel={t('common.close')}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              onClick={() => setDeleteTargetPin(null)}
              disabled={deletingPin}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              size="md"
              loading={deletingPin}
              onClick={() => void handleConfirmDeletePin()}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
          {t('pos.adminPinDeleteDesc', {
            staff: deleteTargetPin?.staff_name || '',
            branch: deleteTargetPin?.outlet_name || deleteTargetPin?.outlet_id || '',
          })}
        </p>
      </Dialog>
    </div>
  );
}
