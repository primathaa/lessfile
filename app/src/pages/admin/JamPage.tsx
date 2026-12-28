import React, { Suspense, useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, KeyRound, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  DatePickerInput,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  MiniCalendar,
  ResponsiveTable,
  Select,
  Skeleton,
  useToast,
  type TableColumn,
} from '@/components/ui';

const AdminKasirOpsTab = React.lazy(() => import('@/components/admin/AdminKasirOpsTab'));
import { useAdminAuth } from '@/lib/admin-auth-context';
import { ApiError, apiRequest } from '@/lib/api';
import { formatJakartaDate, todayJakartaYmd } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { SWR_POLICIES, useSwrQuery } from '@/lib/swr';
import type { ScheduleItem } from '@/lib/types';

const BRANCH_OPTIONS = [
  'Solo Baru / Pabelan',
  'UNS / Kentingan',
  'Kota Barat / Manahan',
];

function computeDuration(startHm: string, endHm: string): number {
  const m1 = /^(\d{2}):(\d{2})$/.exec(startHm);
  const m2 = /^(\d{2}):(\d{2})$/.exec(endHm);
  if (!m1 || !m2) return 0;
  const s = Number.parseInt(m1[1], 10) * 60 + Number.parseInt(m1[2], 10);
  const e = Number.parseInt(m2[1], 10) * 60 + Number.parseInt(m2[2], 10);
  if (e <= s) return 0;
  return Math.round(((e - s) / 60) * 10) / 10;
}

export default function JamPage() {
  const { t, locale } = useI18n();
  const { pushToast } = useToast();
  const { token } = useAdminAuth();

  if (typeof document !== 'undefined') {
    document.title = `${t('admin.jam.title')} — ${t('admin.brandTitle')}`;
  }

  const schedulesQuery = useSwrQuery<ScheduleItem[]>(
    token ? 'admin:schedules' : null,
    async () => {
      const res = await apiRequest<{ items: ScheduleItem[] }>('/schedules', {
        method: 'GET',
        token,
        authScope: 'admin',
      });
      return res.items ?? [];
    },
    SWR_POLICIES.adminSchedules,
  );

  const [activeTab, setActiveTab] = useState<'shift' | 'kasir'>('shift');
  const [selectedDate, setSelectedDate] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');

  // Add/Edit Shift Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduleItem | null>(null);
  const [date, setDate] = useState(todayJakartaYmd);
  const [shiftName, setShiftName] = useState('Pagi');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('15:00');
  const [staff, setStaff] = useState('');
  const [branch, setBranch] = useState(BRANCH_OPTIONS[0]);
  const [active, setActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ScheduleItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const schedules = useMemo(() => schedulesQuery.data ?? [], [schedulesQuery.data]);

  const highlightedDates = useMemo(() => {
    const set = new Set<string>();
    for (const s of schedules) {
      if (s.active && s.date) set.add(s.date);
    }
    return set;
  }, [schedules]);

  const branches = useMemo(() => {
    const set = new Set<string>(BRANCH_OPTIONS);
    for (const s of schedules) {
      if (s.branch) set.add(s.branch);
    }
    return Array.from(set);
  }, [schedules]);

  const filtered = useMemo(() => {
    return schedules.filter((s) => {
      if (selectedDate && s.date !== selectedDate) return false;
      if (branchFilter !== 'ALL' && s.branch !== branchFilter) return false;
      return true;
    });
  }, [branchFilter, schedules, selectedDate]);

  const hasStaffConflict = useMemo(() => {
    const cleanStaff = staff.trim().toLowerCase();
    if (!cleanStaff || !date) return false;
    return schedules.some(
      (s) =>
        s.active &&
        s.date === date &&
        s.id !== editing?.id &&
        s.staff.trim().toLowerCase() === cleanStaff,
    );
  }, [date, editing?.id, schedules, staff]);

  const openAdd = () => {
    setEditing(null);
    setDate(selectedDate || todayJakartaYmd());
    setShiftName('Pagi');
    setStartTime('09:00');
    setEndTime('15:00');
    setStaff('');
    setBranch(branches[0] ?? BRANCH_OPTIONS[0]);
    setActive(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (item: ScheduleItem) => {
    setEditing(item);
    setDate(item.date);
    setShiftName(item.shift);
    setStartTime(item.start_time);
    setEndTime(item.end_time);
    setStaff(item.staff);
    setBranch(item.branch || branches[0]);
    setActive(item.active);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setFormError(null);

    const dur = computeDuration(startTime, endTime);
    if (!date || !staff.trim() || !shiftName.trim() || dur <= 0) {
      setFormError(t('account.errRequired'));
      return;
    }

    const payload = {
      date,
      shift: shiftName.trim(),
      start_time: startTime,
      end_time: endTime,
      staff: staff.trim(),
      branch: branch.trim(),
      active,
    };

    const snapshot = schedules;
    setSaving(true);
    try {
      if (editing) {
        const opt: ScheduleItem = { ...editing, ...payload, duration_hours: dur };
        schedulesQuery.mutate(schedules.map((s) => (s.id === editing.id ? opt : s)));
        const res = await apiRequest<{ item: ScheduleItem }>(
          `/schedules/${encodeURIComponent(editing.id)}`,
          {
            method: 'PUT',
            token,
            authScope: 'admin',
            body: payload,
          },
        );
        schedulesQuery.mutate(snapshot.map((s) => (s.id === editing.id ? res.item : s)));
      } else {
        const res = await apiRequest<{ item: ScheduleItem }>('/schedules', {
          method: 'POST',
          token,
          authScope: 'admin',
          body: payload,
        });
        schedulesQuery.mutate([res.item, ...snapshot]);
      }
      pushToast(t('admin.jam.savedToast'), 'success');
      setModalOpen(false);
    } catch (err) {
      schedulesQuery.mutate(snapshot);
      const msg = err instanceof ApiError ? err.message : t('common.networkError');
      setFormError(msg);
      pushToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: ScheduleItem) => {
    if (!token) return;
    const snapshot = schedules;
    const nextActive = !item.active;
    schedulesQuery.mutate(
      schedules.map((s) => (s.id === item.id ? { ...s, active: nextActive } : s)),
    );
    try {
      const res = await apiRequest<{ item: ScheduleItem }>(
        `/schedules/${encodeURIComponent(item.id)}`,
        {
          method: 'PUT',
          token,
          authScope: 'admin',
          body: { active: nextActive },
        },
      );
      schedulesQuery.mutate(snapshot.map((s) => (s.id === item.id ? res.item : s)));
    } catch (err) {
      schedulesQuery.mutate(snapshot);
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!token || !deleteTarget) return;
    const target = deleteTarget;
    const snapshot = schedules;
    setDeleting(true);
    schedulesQuery.mutate(schedules.filter((s) => s.id !== target.id));
    try {
      await apiRequest(`/schedules/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        token,
        authScope: 'admin',
      });
      setDeleteTarget(null);
      pushToast(t('admin.jam.deletedToast'), 'success');
    } catch (err) {
      schedulesQuery.mutate(snapshot);
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const columns = useMemo<TableColumn<ScheduleItem>[]>(
    () => [
      {
        key: 'date',
        header: t('admin.jam.colDate'),
        numeric: true,
        render: (r) => <span className="font-semibold">{formatJakartaDate(r.date, locale)}</span>,
      },
      {
        key: 'shift',
        header: t('admin.jam.colShift'),
        render: (r) => <Badge tone="accent">{r.shift}</Badge>,
      },
      {
        key: 'hours',
        header: t('admin.jam.colHours'),
        numeric: true,
        render: (r) => `${r.start_time} – ${r.end_time}`,
      },
      {
        key: 'duration',
        header: t('admin.jam.colDuration'),
        numeric: true,
        render: (r) => t('admin.jam.durationUnit', { hours: r.duration_hours }),
      },
      {
        key: 'staff',
        header: t('admin.jam.colStaff'),
        render: (r) => <span className="font-bold">{r.staff}</span>,
      },
      {
        key: 'branch',
        header: t('admin.jam.colBranch'),
        render: (r) => r.branch || '—',
      },
      {
        key: 'status',
        header: t('admin.jam.colStatus'),
        render: (r) => (
          <button
            type="button"
            aria-pressed={r.active}
            onClick={() => void handleToggleActive(r)}
            className="min-h-[40px] px-2.5 rounded-[var(--radius-full)] text-[12px] font-bold cursor-pointer"
            style={
              r.active
                ? {
                    backgroundColor: 'var(--color-success-muted)',
                    color: 'var(--color-success)',
                  }
                : {
                    backgroundColor: 'var(--color-bg-muted)',
                    color: 'var(--color-text-secondary)',
                  }
            }
          >
            {r.active ? t('admin.jam.activeLabel') : t('admin.jam.inactiveLabel')}
          </button>
        ),
      },
      {
        key: 'actions',
        header: t('admin.jam.colActions'),
        align: 'right',
        render: (r) => (
          <div className="inline-flex items-center justify-end gap-1.5">
            <Button
              size="sm"
              variant="outline"
              leftIcon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={() => openEdit(r)}
            >
              {t('common.edit')}
            </Button>
            <Button
              size="sm"
              variant="subtle"
              aria-label={`${t('common.delete')} ${r.staff}`}
              onClick={() => setDeleteTarget(r)}
            >
              <Trash2 className="w-4 h-4" style={{ color: 'var(--color-error)' }} aria-hidden="true" />
            </Button>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale, t, schedules],
  );

  return (
    <div className="flex flex-col gap-4 min-w-0">
      {/* Mode Switcher: Shift Schedule | Lazy-Loaded Kasir & Operasional */}
      <div
        role="tablist"
        aria-label={t('admin.jam.title')}
        className="flex items-center gap-2 flex-wrap"
      >
        <Button
          role="tab"
          aria-selected={activeTab === 'shift'}
          size="sm"
          variant={activeTab === 'shift' ? 'primary' : 'outline'}
          leftIcon={<CalendarClock className="w-4 h-4" aria-hidden="true" />}
          onClick={() => setActiveTab('shift')}
        >
          {t('pos.adminTabShift')}
        </Button>
        <Button
          role="tab"
          aria-selected={activeTab === 'kasir'}
          size="sm"
          variant={activeTab === 'kasir' ? 'primary' : 'outline'}
          leftIcon={<KeyRound className="w-4 h-4" aria-hidden="true" />}
          onClick={() => setActiveTab('kasir')}
        >
          {t('pos.adminTabKasirOps')}
        </Button>
      </div>

      {activeTab === 'kasir' ? (
        <Suspense
          fallback={
            <div className="flex flex-col gap-3">
              <Skeleton className="h-[140px] w-full" />
              <Skeleton className="h-[220px] w-full" />
            </div>
          }
        >
          <AdminKasirOpsTab />
        </Suspense>
      ) : (
        <>
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
              {t('admin.jam.subtitle')}
            </p>
            <Button
              size="sm"
              variant="primary"
              leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
              onClick={openAdd}
            >
              {t('admin.jam.addBtn')}
            </Button>
          </div>

      {/* Stacked <1280px so 960px calendar spans comfortable full width; 340px + 1fr >=1280px (D-08) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-4 flex flex-col gap-3 min-w-0">
          <MiniCalendar
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            highlightedDates={highlightedDates}
            locale={locale}
            prevMonthLabel={t('admin.jam.prevMonth')}
            nextMonthLabel={t('admin.jam.nextMonth')}
            clearLabel={t('admin.jam.clearDate')}
          />

          <Card className="flex flex-col gap-2">
            <Select
              aria-label={t('admin.jam.colBranch')}
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
            >
              <option value="ALL">{t('admin.jam.allBranches')}</option>
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </Select>
          </Card>
        </div>

        <div className="xl:col-span-8 flex flex-col gap-3 min-w-0">
          {schedulesQuery.isLoading ? (
            <div className="flex flex-col gap-2.5">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : schedulesQuery.error ? (
            <ErrorState
              title={t('common.errorTitle')}
              description={schedulesQuery.error.message}
              retryLabel={t('common.retry')}
              onRetry={() => void schedulesQuery.refresh(true)}
            />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<CalendarClock className="w-5 h-5" aria-hidden="true" />}
              title={t('admin.jam.emptyTitle')}
              description={t('admin.jam.emptyDesc')}
              actionLabel={t('admin.jam.addBtn')}
              onAction={openAdd}
            />
          ) : (
            <ResponsiveTable
              ariaLabel={t('admin.jam.title')}
              columns={columns}
              rows={filtered}
              getRowKey={(r) => r.id}
              renderMobileCard={(r) => (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[14px]">{r.staff}</span>
                    <Badge tone="accent">{r.shift}</Badge>
                  </div>
                  <div className="ax-tabular text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                    {formatJakartaDate(r.date, locale)} · {r.start_time}–{r.end_time} (
                    {t('admin.jam.durationUnit', { hours: r.duration_hours })})
                  </div>
                  {r.branch ? (
                    <div className="text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                      {r.branch}
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--color-border-subtle)]">
                    <button
                      type="button"
                      aria-pressed={r.active}
                      onClick={() => void handleToggleActive(r)}
                      className="min-h-[40px] px-3 rounded-[var(--radius-full)] text-[12px] font-bold cursor-pointer"
                      style={
                        r.active
                          ? {
                              backgroundColor: 'var(--color-success-muted)',
                              color: 'var(--color-success)',
                            }
                          : {
                              backgroundColor: 'var(--color-bg-muted)',
                              color: 'var(--color-text-secondary)',
                            }
                      }
                    >
                      {r.active ? t('admin.jam.activeLabel') : t('admin.jam.inactiveLabel')}
                    </button>
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => openEdit(r)}>
                        {t('common.edit')}
                      </Button>
                      <Button
                        size="sm"
                        variant="subtle"
                        aria-label={`${t('common.delete')} ${r.staff}`}
                        className="min-w-[40px]"
                        onClick={() => setDeleteTarget(r)}
                      >
                        <Trash2 className="w-4 h-4" style={{ color: 'var(--color-error)' }} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            />
          )}
        </div>
      </div>

      {/* Add/Edit Shift Dialog */}
      <Dialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? t('admin.jam.modalEdit') : t('admin.jam.modalAdd')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={saving}
              onClick={(e) => void handleSave(e as unknown as React.FormEvent)}
            >
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleSave(e)} className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t('admin.jam.fieldDate')} required>
              {({ id }) => (
                <DatePickerInput
                  id={id}
                  value={date}
                  onChange={setDate}
                  placeholder="YYYY-MM-DD"
                  locale={locale}
                  prevMonthLabel={t('admin.jam.prevMonth')}
                  nextMonthLabel={t('admin.jam.nextMonth')}
                  clearLabel={t('common.reset')}
                />
              )}
            </Field>

            <Field label={t('admin.jam.fieldShift')} required>
              {({ id }) => (
                <Select id={id} value={shiftName} onChange={(e) => setShiftName(e.target.value)}>
                  <option value="Pagi">{t('admin.jam.shiftPagi')}</option>
                  <option value="Siang">{t('admin.jam.shiftSiang')}</option>
                  <option value="Malam">{t('admin.jam.shiftMalam')}</option>
                </Select>
              )}
            </Field>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t('admin.jam.fieldStart')} required>
              {({ id }) => (
                <Input
                  id={id}
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                />
              )}
            </Field>
            <Field label={t('admin.jam.fieldEnd')} required>
              {({ id }) => (
                <Input
                  id={id}
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                />
              )}
            </Field>
          </div>

          <Field label={t('admin.jam.fieldStaff')} required>
            {({ id }) => (
              <Input
                id={id}
                value={staff}
                onChange={(e) => setStaff(e.target.value)}
                placeholder="Andi"
              />
            )}
          </Field>

          {hasStaffConflict ? (
            <div
              className="p-2.5 rounded-[var(--radius-element)] flex items-start gap-2 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--color-warning-muted)',
                color: 'var(--color-warning)',
              }}
            >
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{t('admin.jam.conflictWarn')}</span>
            </div>
          ) : null}

          <Field label={t('admin.jam.fieldBranch')}>
            {({ id }) => (
              <Select id={id} value={branch} onChange={(e) => setBranch(e.target.value)}>
                {branches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <label className="inline-flex items-center gap-2 min-h-[40px] text-[13px] font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="w-4 h-4"
            />
            <span>{t('admin.jam.fieldActive')}</span>
          </label>

          {formError ? (
            <p role="alert" className="text-[12px] font-medium m-0" style={{ color: 'var(--color-error)' }}>
              {formError}
            </p>
          ) : null}
        </form>
      </Dialog>

      {/* Delete Shift Confirmation */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={t('admin.confirmDeleteTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {t('admin.confirmProceed')}
            </Button>
          </>
        }
      >
        <p className="text-[14px] m-0">
          {deleteTarget
            ? t('admin.jam.deleteConfirm', {
                staff: deleteTarget.staff,
                date: deleteTarget.date,
              })
            : ''}
        </p>
      </Dialog>
        </>
      )}
    </div>
  );
}
