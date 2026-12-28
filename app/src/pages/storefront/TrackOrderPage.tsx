import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, PackageSearch, Search } from 'lucide-react';
import {
  OrderLifecycleTracker,
  getLifecycleBadgeTone,
  getLifecycleLabelKey,
  isOrderLifecycleActive,
} from '@/components/storefront/OrderLifecycleTracker';
import { StorefrontShell } from '@/components/storefront/StorefrontShell';
import { Badge, Button, Card, EmptyState, Field, Input } from '@/components/ui';
import { ApiError, apiRequest } from '@/lib/api';
import { formatIdr, formatJakartaDateTime } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { getOrderLifecycleStatus } from '@/lib/pos-receipt';
import { useStorefrontData } from '@/lib/storefront-data';
import type { TransactionItem } from '@/lib/types';

export function TrackOrderPage() {
  const { t, tc, locale } = useI18n();
  const { settings, memberToken } = useStorefrontData();
  const [searchParams] = useSearchParams();

  if (typeof document !== 'undefined') {
    document.title = t('meta.trackTitle');
  }

  const [orderId, setOrderId] = useState(() => searchParams.get('id') ?? '');
  const [contact, setContact] = useState(() => searchParams.get('contact') ?? '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TransactionItem | null>(null);
  const [activeLookup, setActiveLookup] = useState<{ id: string; contact: string } | null>(null);
  const autoLookedUpRef = useRef(false);

  const performLookup = useCallback(
    async (cleanId: string, cleanContact: string, silent = false) => {
      if (!silent) {
        setError(null);
        setLoading(true);
      }
      try {
        const res = await apiRequest<{ item: TransactionItem }>('/transactions/lookup', {
          method: 'POST',
          authScope: 'public',
          body: {
            id: cleanId,
            contact: cleanContact,
          },
          skipRetry: silent,
        });
        setResult(res.item);
        setActiveLookup({ id: cleanId, contact: cleanContact });
      } catch (err) {
        if (!silent) {
          setResult(null);
          setActiveLookup(null);
          if (err instanceof ApiError) {
            setError(err.message);
          } else {
            setError(t('common.networkError'));
          }
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [t],
  );

  // Auto-lookup on mount if deep-linked with ?id=...&contact=...
  useEffect(() => {
    if (autoLookedUpRef.current) return;
    const initId = (searchParams.get('id') ?? '').trim();
    const initContact = (searchParams.get('contact') ?? '').trim();
    if (initId && initContact) {
      autoLookedUpRef.current = true;
      void performLookup(initId, initContact, false);
    }
  }, [performLookup, searchParams]);

  // Lightweight 7s polling ONLY while displayed order is active (pending/confirmed/cooking/ready)
  const isResultActive = result ? isOrderLifecycleActive(result) : false;
  useEffect(() => {
    if (!activeLookup || !isResultActive) return;
    let inFlight = false;
    const timer = window.setInterval(() => {
      if (inFlight) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      inFlight = true;
      void performLookup(activeLookup.id, activeLookup.contact, true).finally(() => {
        inFlight = false;
      });
    }, 7000);
    return () => {
      window.clearInterval(timer);
    };
  }, [activeLookup, isResultActive, performLookup]);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanId = orderId.trim();
    const cleanContact = contact.trim();
    if (!cleanId || !cleanContact) {
      setError(t('track.validationRequired'));
      return;
    }
    await performLookup(cleanId, cleanContact, false);
  };

  const resultLifecycle = result ? getOrderLifecycleStatus(result) : null;

  return (
    <StorefrontShell>
      <div className="max-w-2xl mx-auto flex flex-col gap-5">
        <div>
          <div
            className="text-[12px] font-bold uppercase tracking-wider"
            style={{ color: 'var(--color-text-accent)' }}
          >
            {t('track.eyebrow')}
          </div>
          <h1 className="text-[24px] sm:text-[29px] font-extrabold m-0 leading-tight">
            {t('track.title')}
          </h1>
          <p className="text-[13px] m-0 mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            {t('track.subtitle')}
          </p>
        </div>

        <Card>
          <form onSubmit={(e) => void handleLookup(e)} noValidate className="flex flex-col gap-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <Field label={t('track.orderIdLabel')} required>
                {({ id }) => (
                  <Input
                    id={id}
                    value={orderId}
                    onChange={(e) => setOrderId(e.target.value)}
                    placeholder={t('track.orderIdPlaceholder')}
                    className="font-mono"
                  />
                )}
              </Field>

              <Field label={t('track.contactLabel')} required>
                {({ id }) => (
                  <Input
                    id={id}
                    value={contact}
                    onChange={(e) => setContact(e.target.value)}
                    placeholder={t('track.contactPlaceholder')}
                  />
                )}
              </Field>
            </div>

            {error ? (
              <div
                role="alert"
                className="p-3 rounded-[var(--radius-element)] flex items-start gap-2 text-[13px] font-medium"
                style={{
                  backgroundColor: 'var(--color-error-muted)',
                  color: 'var(--color-error)',
                  border: '1px solid var(--color-error)',
                }}
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                loading={loading}
                leftIcon={<Search className="w-4 h-4" aria-hidden="true" />}
              >
                {t('track.submitBtn')}
              </Button>
            </div>
          </form>
        </Card>

        {result ? (
          <Card elevated className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h2 className="text-[17px] font-bold m-0">{t('track.resultTitle')}</h2>
                <div className="font-mono text-[13px] mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
                  {result.id}
                </div>
              </div>
              <Badge tone={resultLifecycle ? getLifecycleBadgeTone(resultLifecycle) : 'warning'}>
                {resultLifecycle ? t(getLifecycleLabelKey(resultLifecycle)) : result.status}
              </Badge>
            </div>

            <OrderLifecycleTracker
              order={result}
              contact={activeLookup?.contact || contact}
              memberToken={memberToken}
              branchWhatsapp={settings.whatsapp_admin}
              isLivePolling={isResultActive}
              onOrderUpdated={(nextTx) => setResult(nextTx)}
            />

            <div
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-[var(--radius-element)] text-[13px]"
              style={{ backgroundColor: 'var(--color-bg-muted)' }}
            >
              <div>
                <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                  {t('track.customerLabel')}
                </div>
                <div className="font-bold">{result.user_name}</div>
              </div>
              <div>
                <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                  {t('track.branchLabel')}
                </div>
                <div className="font-bold">{result.branch || '—'}</div>
              </div>
              <div>
                <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                  {t('track.dateLabel')}
                </div>
                <div className="ax-tabular font-bold">
                  {formatJakartaDateTime(result.timestamp, locale)}
                </div>
              </div>
            </div>

            {result.items && result.items.length > 0 ? (
              <div className="flex flex-col gap-2">
                <h3 className="text-[13px] font-bold m-0">{t('track.itemsLabel')}</h3>
                <div className="flex flex-col gap-1.5">
                  {result.items.map((line, idx) => (
                    <div
                      key={`${line.code}-${idx}`}
                      className="flex items-center justify-between gap-2 text-[13px] py-1.5"
                      style={{ borderBottom: '1px solid var(--color-border-subtle)' }}
                    >
                      <span className="min-w-0 break-words">
                        <strong className="ax-tabular">{line.qty}x</strong> {tc(line.name)}
                        {line.variant ? ` (${tc(line.variant)})` : ''}
                        {line.upgrade ? ` · +Paket` : ''}
                      </span>
                      <span className="ax-tabular font-semibold shrink-0">
                        {formatIdr(line.line_total)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="flex flex-col gap-1 pt-2" style={{ borderTop: '1px solid var(--color-border-default)' }}>
              {result.discount_idr > 0 ? (
                <>
                  <div className="flex items-center justify-between text-[13px]">
                    <span style={{ color: 'var(--color-text-secondary)' }}>{t('cart.subtotal')}</span>
                    <span className="ax-tabular">{formatIdr(result.subtotal)}</span>
                  </div>
                  <div
                    className="flex items-center justify-between text-[13px]"
                    style={{ color: 'var(--color-success)' }}
                  >
                    <span>
                      {t('voucher.discountLabel')}
                      {result.voucher_code ? ` (${result.voucher_code})` : ''}
                    </span>
                    <span className="ax-tabular">-{formatIdr(result.discount_idr)}</span>
                  </div>
                </>
              ) : null}
              <div className="flex items-center justify-between text-[16px] font-extrabold">
                <span>{t('cart.total')}</span>
                <span className="ax-tabular" style={{ color: 'var(--color-text-accent)' }}>
                  {formatIdr(result.amount)}
                </span>
              </div>
            </div>
          </Card>
        ) : (
          <EmptyState
            compact
            icon={<PackageSearch className="w-5 h-5" aria-hidden="true" />}
            title={t('track.title')}
            description={t('track.emptyHint')}
          />
        )}
      </div>
    </StorefrontShell>
  );
}
