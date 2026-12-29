import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  Copy,
  ExternalLink,
  MessageCircle,
  ShoppingBag,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AX_DURATION, AX_EASE } from '@/lib/motion-tokens';
import { VoucherField } from '@/components/VoucherField';
import {
  OrderLifecycleTracker,
  isOrderLifecycleActive,
} from '@/components/storefront/OrderLifecycleTracker';
import {
  OutletClosedBanner,
  OutletNotOpenRaceModal,
} from '@/components/storefront/OutletStatusWidgets';
import { StorefrontShell } from '@/components/storefront/StorefrontShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  SegmentedControl,
  Select,
  Stepper,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiError, apiRequest } from '@/lib/api';
import { useCartStore } from '@/lib/cart-store';
import {
  UPGRADE_COMBO_PRICE_IDR,
  formatIdr,
  generateClientOrderId,
  isUpgradeEligibleCategory,
  menuImageSrc,
  normalizePhone,
  validateEmail,
} from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { resolveOutletId } from '@/lib/pos-schedule';
import { useStorefrontData } from '@/lib/storefront-data';
import type {
  OpenOutletSummary,
  OutletOperationalStatus,
  TransactionItem,
} from '@/lib/types';
import { buildWhatsAppOrderMessage, buildWhatsAppUrl } from '@/lib/whatsapp';

function CheckoutSuccessIcon() {
  const prefersReducedMotion = useReducedMotion();

  return (
    <div
      className="relative w-12 h-12 rounded-full flex items-center justify-center shrink-0"
      style={{
        backgroundColor: 'var(--color-success-muted)',
        color: 'var(--color-success)',
      }}
      aria-hidden="true"
    >
      {!prefersReducedMotion ? (
        <motion.span
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{ border: '2px solid var(--color-success)' }}
          initial={{ scale: 0.88, opacity: 0.5 }}
          animate={{ scale: 1.55, opacity: 0 }}
          transition={{ duration: 0.78, ease: AX_EASE.entrance }}
        />
      ) : null}
      <svg
        width="28"
        height="28"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <motion.circle
          cx="14"
          cy="14"
          r="11.5"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          initial={prefersReducedMotion ? false : { pathLength: 0, opacity: 0.25 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: AX_DURATION.medium, ease: AX_EASE.entrance }}
        />
        <motion.path
          d="M9.2 14.3L12.6 17.7L19 10.8"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={prefersReducedMotion ? false : { pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{
            delay: prefersReducedMotion ? 0 : 0.14,
            duration: AX_DURATION.fastMax,
            ease: AX_EASE.entrance,
          }}
        />
      </svg>
    </div>
  );
}

export function CartPage() {
  const { t, tc } = useI18n();
  const { pushToast } = useToast();
  const {
    business,
    settings,
    isMaintenance,
    announcements,
    redeemedVoucherCodes,
    markVoucherRedeemedOptimistic,
    allItems,
    memberToken,
    memberUser,
    refreshProducts,
    refreshAnnouncements,
    outletsStatus,
    openOutlets,
    selectedBranch,
    setSelectedBranch,
    getOutletStatusForBranch,
    refreshOutletsStatus,
  } = useStorefrontData();

  const {
    items,
    orderType,
    voucherCode,
    totalQty,
    subtotal,
    setOrderType,
    setVoucherCode,
    setItemQty,
    toggleItemUpgrade,
    setItemNote,
    removeItem,
    clearCart,
    evaluateVoucher,
  } = useCartStore();

  if (typeof document !== 'undefined') {
    document.title = t('meta.cartTitle');
  }

  const [branch, setBranch] = useState(() => selectedBranch || '');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'emoney'>('cash');
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [raceModalState, setRaceModalState] = useState<{
    open: boolean;
    branchName: string;
    outletStatus: OutletOperationalStatus;
    holidayReason: string;
    openOutlets: OpenOutletSummary[];
  } | null>(null);
  const [completedOrder, setCompletedOrder] = useState<{
    tx: TransactionItem;
    waUrl: string | null;
    contactUsed: string;
  } | null>(null);

  // Keep Cart branch synced with storefront selectedBranch when chosen from header/home
  useEffect(() => {
    if (selectedBranch) {
      setBranch((prev) => (prev === selectedBranch ? prev : selectedBranch));
    }
  }, [selectedBranch]);

  // Lightweight 7s polling for newly created active order until final status
  const completedOrderId = completedOrder?.tx.id ?? null;
  const completedOrderContact = completedOrder?.contactUsed ?? '';
  const completedOrderActive = completedOrder ? isOrderLifecycleActive(completedOrder.tx) : false;

  useEffect(() => {
    if (!completedOrderId || !completedOrderContact || !completedOrderActive) return;
    let cancelled = false;
    let inFlight = false;

    const timer = window.setInterval(() => {
      if (inFlight || cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      inFlight = true;
      void apiRequest<{ item: TransactionItem }>('/transactions/lookup', {
        method: 'POST',
        authScope: 'public',
        body: { id: completedOrderId, contact: completedOrderContact },
        skipRetry: true,
      })
        .then((res) => {
          if (!cancelled && res.item) {
            setCompletedOrder((prev) => (prev ? { ...prev, tx: res.item } : prev));
          }
        })
        .catch(() => {
          // Keep current state on transient lookup errors
        })
        .finally(() => {
          inFlight = false;
        });
    }, 7000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [completedOrderActive, completedOrderContact, completedOrderId]);

  const hydratedMemberRef = useRef(false);
  useEffect(() => {
    if (!memberUser || hydratedMemberRef.current) return;
    hydratedMemberRef.current = true;
    setCustomerName((prev) => prev || memberUser.name || '');
    setCustomerPhone((prev) => prev || memberUser.phone || '');
    setCustomerEmail(memberUser.email || '');
    if (memberUser.branch && resolveOutletId(memberUser.branch)) {
      setBranch((prev) => prev || memberUser.branch || '');
    }
    const defaultSaved =
      memberUser.saved_addresses.find((a) => a.is_default) ?? memberUser.saved_addresses[0];
    if (defaultSaved) {
      setSelectedAddressId(defaultSaved.id);
      setDeliveryAddress((prev) => prev || defaultSaved.address || '');
      if (defaultSaved.branch && resolveOutletId(defaultSaved.branch)) {
        setBranch((prev) => prev || defaultSaved.branch);
      }
      if (defaultSaved.phone) setCustomerPhone((prev) => prev || defaultSaved.phone);
    } else if (memberUser.address) {
      setDeliveryAddress((prev) => prev || memberUser.address);
    }
  }, [memberUser]);

  // Idempotent client_order_id kept stable for retries on the same cart snapshot
  const cartFingerprint = useMemo(
    () =>
      JSON.stringify({
        items: items.map((i) => ({ k: i.key, q: i.qty })),
        voucher: voucherCode,
      }),
    [items, voucherCode],
  );
  const clientOrderIdRef = useRef<string>(generateClientOrderId());
  const prevFingerprintRef = useRef<string>(cartFingerprint);
  if (prevFingerprintRef.current !== cartFingerprint) {
    prevFingerprintRef.current = cartFingerprint;
    clientOrderIdRef.current = generateClientOrderId();
  }

  const evaluated = evaluateVoucher(announcements, Boolean(memberToken), redeemedVoucherCodes);
  const discountIdr = evaluated && !evaluated.errorReason ? evaluated.discountIdr : 0;
  const finalTotal = Math.max(0, subtotal - discountIdr);

  const stockByCode = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const item of allItems) {
      map.set(item.code, item.stock);
    }
    return map;
  }, [allItems]);

  const branches = useMemo(() => {
    if (business && business.branches.length > 0) {
      return business.branches.map((b) => b.name);
    }
    if (outletsStatus.length > 0) {
      return outletsStatus.map((o) => o.name);
    }
    return ['LessFille 1 – Colomadu', 'LessFille 2 – Kartasura', 'LessFille 3 – Baturan'];
  }, [business, outletsStatus]);

  const selectedOutletStatus = useMemo(
    () => (branch ? getOutletStatusForBranch(branch) : null),
    [branch, getOutletStatusForBranch],
  );
  const isSelectedBranchNotOpen = Boolean(
    selectedOutletStatus && selectedOutletStatus.effective_status !== 'open',
  );

  const handleSwitchBranch = (nextBranch: string) => {
    setBranch(nextBranch);
    setSelectedBranch(nextBranch);
    setSubmitError(null);
    setFieldErrors((prev) => ({ ...prev, branch: '' }));
    pushToast(t('pos.outletSwitchedToast', { branch: nextBranch }), 'success');
  };

  const handleSelectSavedAddress = (addrId: string) => {
    setSelectedAddressId(addrId);
    const found = memberUser?.saved_addresses.find((a) => a.id === addrId);
    if (!found) return;
    setDeliveryAddress(found.address);
    if (found.recipient) setCustomerName(found.recipient);
    if (found.phone) setCustomerPhone(found.phone);
    if (found.branch) setBranch(found.branch);
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (isMaintenance) {
      setSubmitError(t('cart.maintenanceBlocked'));
      return;
    }

    if (isSelectedBranchNotOpen) {
      setSubmitError(t('pos.checkoutLockedNotOpen'));
      return;
    }

    const nextErrors: Record<string, string> = {};
    if (!branch.trim() || !resolveOutletId(branch)) {
      nextErrors.branch = t('cart.validationBranch');
    }
    if (customerName.trim().length < 2) {
      nextErrors.name = t('cart.validationName');
    }
    const cleanPhone = normalizePhone(customerPhone);
    if (!cleanPhone) {
      nextErrors.phone = t('cart.validationPhone');
    }
    const trimmedEmail = customerEmail.trim();
    if (!memberToken && trimmedEmail && !validateEmail(trimmedEmail)) {
      nextErrors.email = t('cart.validationEmail');
    }

    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || !cleanPhone) {
      return;
    }

    setSubmitting(true);
    try {
      const itemNotesMap: Record<string, string> = {};
      for (const it of items) {
        if (it.note.trim()) {
          itemNotesMap[it.key] = it.note.trim();
        }
      }

      const combinedNotes = [
        orderNotes.trim(),
        ...items
          .filter((it) => it.note.trim())
          .map((it) => `${it.name}: ${it.note.trim()}`),
      ]
        .filter(Boolean)
        .join('; ')
        .slice(0, 300);

      const activeVoucher =
        voucherCode && (!evaluated || !evaluated.errorReason) ? voucherCode : '';

      const res = await apiRequest<{ item: TransactionItem }>('/transactions', {
        method: 'POST',
        token: memberToken,
        authScope: memberToken ? 'member' : 'public',
        body: {
          client_order_id: clientOrderIdRef.current,
          voucher_code: activeVoucher,
          items: items.map((it) => ({
            code: it.code,
            qty: it.qty,
            upgrade: it.upgrade,
          })),
          customer: {
            name: customerName.trim(),
            phone: cleanPhone,
            email: memberToken ? memberUser?.email ?? '' : trimmedEmail,
            order_type: orderType,
            branch: branch.trim(),
            address: deliveryAddress.trim(),
            notes: combinedNotes,
          },
        },
      });

      const tx = res.item;
      const waMessage = buildWhatsAppOrderMessage({
        adminPhone: settings.whatsapp_admin,
        transaction: tx,
        customerName: customerName.trim(),
        branch: branch.trim(),
        orderType,
        paymentMethod:
          paymentMethod === 'cash' ? t('cart.paymentCash') : t('cart.paymentEmoney'),
        address: deliveryAddress.trim(),
        notes: orderNotes.trim(),
        itemNotes: itemNotesMap,
        labels: {
          greeting: t('cart.waGreeting'),
          orderId: t('cart.waOrderId'),
          branch: t('cart.waBranch'),
          customer: t('cart.waCustomer'),
          orderType: t('cart.waOrderType'),
          payment: t('cart.waPayment'),
          address: t('cart.waAddress'),
          items: t('cart.waItems'),
          subtotal: t('cart.waSubtotal'),
          discount: t('cart.waDiscount'),
          total: t('cart.waTotal'),
          notes: t('cart.waGeneralNote'),
          upgradeTag: t('cart.waUpgradeTag'),
        },
      });

      const waUrl = buildWhatsAppUrl(settings.whatsapp_admin, waMessage);

      const redeemedCode = (tx.voucher_code || activeVoucher || '').trim().toUpperCase();
      setCompletedOrder({
        tx,
        waUrl,
        contactUsed: cleanPhone,
      });
      clearCart();
      clientOrderIdRef.current = generateClientOrderId();
      if (redeemedCode) {
        markVoucherRedeemedOptimistic(redeemedCode);
        void refreshAnnouncements();
      }
      void refreshProducts();

      if (waUrl) {
        window.open(waUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      // Strictly never open WhatsApp on server error (PRD 8.2, B-06)
      if (err instanceof ApiError) {
        setSubmitError(err.message);
        if (err.code === 409) {
          const details = err.details ?? {};
          const errorCode =
            typeof details.error_code === 'string'
              ? details.error_code
              : typeof (details.meta as Record<string, unknown> | undefined)?.error_code === 'string'
                ? String((details.meta as Record<string, unknown>).error_code)
                : '';
          if (errorCode === 'OUTLET_NOT_OPEN') {
            const rawStatus = String(details.outlet_status || 'closed');
            const parsedStatus: OutletOperationalStatus =
              rawStatus === 'holiday' || rawStatus === 'preparing' || rawStatus === 'open'
                ? rawStatus
                : 'closed';
            const serverOpenOutlets = Array.isArray(details.open_outlets)
              ? (details.open_outlets as OpenOutletSummary[])
              : [];
            setRaceModalState({
              open: true,
              branchName: branch || selectedBranch,
              outletStatus: parsedStatus,
              holidayReason: String(details.holiday_reason || ''),
              openOutlets: serverOpenOutlets,
            });
            void refreshOutletsStatus();
          }
          void refreshProducts();
          void refreshAnnouncements();
        }
      } else {
        setSubmitError(t('common.networkError'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <StorefrontShell>
      <div className="max-w-4xl mx-auto flex flex-col gap-5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 min-h-[40px] text-[13px] font-semibold no-underline mb-1"
              style={{ color: 'var(--color-text-accent)' }}
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>{t('cart.browseMenu')}</span>
            </Link>
            <h1 className="text-[24px] sm:text-[29px] font-extrabold m-0 leading-tight">
              {t('cart.title')}
            </h1>
            <p className="text-[13px] m-0 mt-1" style={{ color: 'var(--color-text-secondary)' }}>
              {t('cart.subtitle')}
            </p>
          </div>
          {items.length > 0 ? (
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
              onClick={clearCart}
            >
              {t('cart.clearCart')}
            </Button>
          ) : null}
        </div>

        {completedOrder ? (
          <motion.div
            key={completedOrder.tx.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: AX_DURATION.fastMax, ease: AX_EASE.entrance }}
          >
            <Card elevated className="flex flex-col gap-4 p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <CheckoutSuccessIcon />
                <div className="min-w-0 flex-1">
                  <h2 className="text-[18px] font-extrabold m-0">
                    {t('cart.orderSuccessTitle')}
                  </h2>
                  <p
                    className="text-[13px] m-0 mt-1"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {t('cart.orderSuccessDesc')}
                  </p>
                </div>
              </div>

            <div
              className="p-3.5 rounded-[var(--radius-element)] flex items-center justify-between gap-2 flex-wrap"
              style={{
                backgroundColor: 'var(--color-bg-muted)',
                border: '1px solid var(--color-border-default)',
              }}
            >
              <div>
                <div className="text-[11px] font-semibold" style={{ color: 'var(--color-text-secondary)' }}>
                  {t('cart.waOrderId')}
                </div>
                <div className="font-mono text-[16px] font-extrabold">
                  {completedOrder.tx.id}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="ax-tabular text-[15px] font-extrabold" style={{ color: 'var(--color-text-accent)' }}>
                  {formatIdr(completedOrder.tx.amount)}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(completedOrder.tx.id);
                      pushToast(t('cart.copiedOrderId'), 'success');
                    } catch {
                      pushToast(completedOrder.tx.id, 'info');
                    }
                  }}
                >
                  {t('cart.copyOrderId')}
                </Button>
              </div>
            </div>

            <OrderLifecycleTracker
              order={completedOrder.tx}
              contact={completedOrder.contactUsed}
              memberToken={memberToken}
              branchWhatsapp={settings.whatsapp_admin}
              isLivePolling={completedOrderActive}
              onOrderUpdated={(nextTx) =>
                setCompletedOrder((prev) => (prev ? { ...prev, tx: nextTx } : prev))
              }
            />

            <div className="flex items-center gap-2.5 flex-wrap">
              {completedOrder.waUrl ? (
                <a
                  href={completedOrder.waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="no-underline"
                >
                  <Button
                    variant="primary"
                    leftIcon={<MessageCircle className="w-4 h-4" aria-hidden="true" />}
                    rightIcon={<ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />}
                  >
                    {t('cart.openWaAgain')}
                  </Button>
                </a>
              ) : null}
              <Link
                to={`/lacak-pesanan?id=${encodeURIComponent(completedOrder.tx.id)}&contact=${encodeURIComponent(completedOrder.contactUsed)}`}
                className="no-underline"
              >
                <Button variant="outline">{t('cart.trackThisOrder')}</Button>
              </Link>
              <Link to="/" className="no-underline">
                <Button variant="subtle">{t('cart.browseMenu')}</Button>
              </Link>
            </div>
          </Card>
          </motion.div>
        ) : null}

        {items.length === 0 && !completedOrder ? (
          <EmptyState
            icon={<ShoppingBag className="w-5 h-5" aria-hidden="true" />}
            title={t('cart.emptyTitle')}
            description={t('cart.emptyText')}
            actionLabel={t('cart.browseMenu')}
            onAction={() => {
              window.location.assign(`${import.meta.env.BASE_URL}`);
            }}
          />
        ) : null}

        {items.length > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left: Selected Items & Voucher */}
            <div className="lg:col-span-7 flex flex-col gap-4 min-w-0">
              <Card className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[16px] font-bold m-0">{t('cart.itemsTitle')}</h2>
                  <Badge tone="accent">{t('cart.itemBadge', { count: totalQty })}</Badge>
                </div>

                <div className="flex flex-col gap-3">
                  {items.map((item) => {
                    const canUpgrade = isUpgradeEligibleCategory(item.category);
                    const unitWithUpgrade =
                      item.unitPrice + (item.upgrade ? UPGRADE_COMBO_PRICE_IDR : 0);
                    const lineTotal = unitWithUpgrade * item.qty;
                    const stockLimit = stockByCode.get(item.code);

                    return (
                      <div
                        key={item.key}
                        className="p-3 rounded-[var(--radius-element)] flex flex-col gap-2.5 min-w-0"
                        style={{
                          backgroundColor: 'var(--color-bg-surface)',
                          border: '1px solid var(--color-border-subtle)',
                        }}
                      >
                        <div className="flex items-start gap-3">
                          <img
                            src={menuImageSrc(item.code)}
                            alt={tc(item.name)}
                            width={56}
                            height={56}
                            loading="lazy"
                            className="w-14 h-14 rounded-[var(--radius-element)] object-cover shrink-0"
                            style={{ backgroundColor: 'var(--color-bg-muted)' }}
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <h3 className="text-[14px] font-bold m-0 leading-snug break-words">
                                  {tc(item.name)}
                                </h3>
                                <div
                                  className="text-[12px] mt-0.5"
                                  style={{ color: 'var(--color-text-secondary)' }}
                                >
                                  #{item.code}
                                  {item.variant ? ` · ${tc(item.variant)}` : ''}
                                </div>
                              </div>
                              <span className="ax-tabular text-[14px] font-extrabold shrink-0">
                                {formatIdr(lineTotal)}
                              </span>
                            </div>

                            <div className="mt-2.5 flex items-center justify-between gap-2 flex-wrap">
                              <Stepper
                                value={item.qty}
                                min={0}
                                max={typeof stockLimit === 'number' ? stockLimit : 99}
                                onDecrement={() =>
                                  item.qty <= 1
                                    ? removeItem(item.key)
                                    : setItemQty(
                                        item.key,
                                        item.qty - 1,
                                        typeof stockLimit === 'number' ? stockLimit : undefined,
                                      )
                                }
                                onIncrement={() =>
                                  setItemQty(
                                    item.key,
                                    item.qty + 1,
                                    typeof stockLimit === 'number' ? stockLimit : undefined,
                                  )
                                }
                                decrementLabel={t('menu.decreaseQty', { name: tc(item.name) })}
                                incrementLabel={t('menu.increaseQty', { name: tc(item.name) })}
                                disabledIncrement={
                                  typeof stockLimit === 'number' && item.qty >= stockLimit
                                }
                              />
                              <button
                                type="button"
                                onClick={() => removeItem(item.key)}
                                className="inline-flex items-center gap-1 min-h-[40px] px-2.5 rounded-[var(--radius-element)] text-[12px] font-semibold cursor-pointer"
                                style={{ color: 'var(--color-error)' }}
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('cart.removeItem')}</span>
                              </button>
                            </div>
                          </div>
                        </div>

                        {canUpgrade ? (
                          <button
                            type="button"
                            aria-pressed={item.upgrade}
                            onClick={() => toggleItemUpgrade(item.key)}
                            className="inline-flex items-center justify-between gap-2 min-h-[40px] px-3 rounded-[var(--radius-element)] text-[12px] font-semibold cursor-pointer"
                            style={
                              item.upgrade
                                ? {
                                    backgroundColor: 'var(--color-accent-muted)',
                                    color: 'var(--color-text-accent)',
                                    border: '1px solid var(--color-accent)',
                                  }
                                : {
                                    backgroundColor: 'var(--color-bg-muted)',
                                    color: 'var(--color-text-secondary)',
                                    border: '1px solid var(--color-border-subtle)',
                                  }
                            }
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{t('menu.upgradeToggle')}</span>
                            </span>
                            <span>{item.upgrade ? '✓' : '+'}</span>
                          </button>
                        ) : null}

                        <Input
                          aria-label={`${t('cart.itemNoteLabel')} ${tc(item.name)}`}
                          value={item.note}
                          onChange={(e) => setItemNote(item.key, e.target.value)}
                          placeholder={t('cart.itemNotePlaceholder')}
                        />
                      </div>
                    );
                  })}
                </div>
              </Card>

              <VoucherField
                appliedCode={voucherCode}
                evaluated={evaluated}
                announcements={announcements}
                onApplyCode={setVoucherCode}
                onRemoveCode={() => setVoucherCode('')}
              />
            </div>

            {/* Right: Customer Details & Checkout Form */}
            <form
              onSubmit={(e) => void handleCheckoutSubmit(e)}
              noValidate
              className="lg:col-span-5 flex flex-col gap-4 min-w-0"
            >
              <Card className="p-5 flex flex-col gap-4">
                <h2 className="text-[16px] font-bold m-0">{t('cart.checkoutTitle')}</h2>

                {memberUser && memberUser.saved_addresses.length > 0 ? (
                  <Field label={t('cart.savedAddressLabel')}>
                    {({ id }) => (
                      <Select
                        id={id}
                        value={selectedAddressId}
                        onChange={(e) => handleSelectSavedAddress(e.target.value)}
                      >
                        <option value="">{t('cart.savedAddressPlaceholder')}</option>
                        {memberUser.saved_addresses.map((addr) => (
                          <option key={addr.id} value={addr.id}>
                            {addr.label} — {addr.address.slice(0, 42)}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                ) : null}

                <Field label={t('cart.branchLabel')} required error={fieldErrors.branch}>
                  {({ id, describedBy, invalid }) => (
                    <Select
                      id={id}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      value={branch}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setBranch(nextVal);
                        if (nextVal) setSelectedBranch(nextVal);
                        setSubmitError(null);
                        setFieldErrors((prev) => ({ ...prev, branch: '' }));
                      }}
                    >
                      <option value="">{t('cart.branchPlaceholder')}</option>
                      {branches.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>

                <Field label={t('cart.nameLabel')} required error={fieldErrors.name}>
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      autoComplete="name"
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        setFieldErrors((prev) => ({ ...prev, name: '' }));
                      }}
                      placeholder={t('cart.namePlaceholder')}
                    />
                  )}
                </Field>

                <Field label={t('cart.phoneLabel')} required error={fieldErrors.phone}>
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      aria-describedby={describedBy}
                      invalid={invalid}
                      value={customerPhone}
                      onChange={(e) => {
                        setCustomerPhone(e.target.value);
                        setFieldErrors((prev) => ({ ...prev, phone: '' }));
                      }}
                      placeholder={t('cart.phonePlaceholder')}
                    />
                  )}
                </Field>

                <Field label={t('cart.emailLabel')} error={fieldErrors.email}>
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      type="email"
                      autoComplete="email"
                      aria-describedby={describedBy}
                      invalid={invalid}
                      disabled={Boolean(memberToken && memberUser?.email)}
                      value={memberToken && memberUser?.email ? memberUser.email : customerEmail}
                      onChange={(e) => {
                        setCustomerEmail(e.target.value);
                        setFieldErrors((prev) => ({ ...prev, email: '' }));
                      }}
                      placeholder={t('cart.emailPlaceholder')}
                    />
                  )}
                </Field>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-semibold">{t('cart.orderTypeLabel')}</span>
                  <SegmentedControl
                    ariaLabel={t('cart.orderTypeLabel')}
                    fullWidth
                    value={orderType}
                    onChange={setOrderType}
                    options={[
                      { value: 'Take-Away', label: t('cart.takeAway') },
                      { value: 'Dine-In', label: t('cart.dineIn') },
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-semibold">{t('cart.paymentLabel')}</span>
                  <SegmentedControl<'cash' | 'emoney'>
                    ariaLabel={t('cart.paymentLabel')}
                    fullWidth
                    value={paymentMethod}
                    onChange={setPaymentMethod}
                    options={[
                      { value: 'cash', label: t('cart.paymentCash') },
                      { value: 'emoney', label: t('cart.paymentEmoney') },
                    ]}
                  />
                </div>

                <Field label={t('cart.deliveryAddressLabel')}>
                  {({ id }) => (
                    <Textarea
                      id={id}
                      rows={2}
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      placeholder={t('cart.deliveryAddressPlaceholder')}
                    />
                  )}
                </Field>

                <Field label={t('cart.orderNotesLabel')}>
                  {({ id }) => (
                    <Textarea
                      id={id}
                      rows={2}
                      value={orderNotes}
                      onChange={(e) => setOrderNotes(e.target.value)}
                      placeholder={t('cart.orderNotesPlaceholder')}
                    />
                  )}
                </Field>

                <div
                  className="p-4 rounded-[var(--radius-element)] flex flex-col gap-2"
                  style={{
                    backgroundColor: 'var(--color-bg-muted)',
                    border: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span style={{ color: 'var(--color-text-secondary)' }}>
                      {t('cart.subtotalItems', { count: totalQty })}
                    </span>
                    <span className="ax-tabular font-semibold whitespace-nowrap shrink-0">{formatIdr(subtotal)}</span>
                  </div>
                  {discountIdr > 0 ? (
                    <div
                      className="flex items-center justify-between gap-2 text-[13px]"
                      style={{ color: 'var(--color-success)' }}
                    >
                      <span className="min-w-0 truncate">
                        {t('voucher.discountLabel')} ({voucherCode})
                      </span>
                      <span className="ax-tabular font-semibold whitespace-nowrap shrink-0">-{formatIdr(discountIdr)}</span>
                    </div>
                  ) : null}
                  <div
                    className="flex items-center justify-between gap-2 pt-2.5 mt-1 text-[16px] font-extrabold"
                    style={{ borderTop: '1px solid var(--color-border-default)' }}
                  >
                    <span>{t('cart.total')}</span>
                    <span className="ax-tabular whitespace-nowrap shrink-0" style={{ color: 'var(--color-text-accent)' }}>
                      {formatIdr(finalTotal)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-4 pt-1">
                  {selectedOutletStatus && isSelectedBranchNotOpen ? (
                    <OutletClosedBanner
                      outlet={selectedOutletStatus}
                      openOutlets={openOutlets}
                      allOutlets={outletsStatus}
                      onSwitchBranch={handleSwitchBranch}
                      compact
                    />
                  ) : null}

                  {submitError || isMaintenance ? (
                    <div
                      role="alert"
                      className="p-3.5 rounded-[var(--radius-element)] flex items-start gap-2.5 text-[13px] font-medium leading-snug"
                      style={{
                        backgroundColor: 'var(--color-error-muted)',
                        color: 'var(--color-error)',
                        border: '1px solid var(--color-error)',
                      }}
                    >
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{submitError || t('cart.maintenanceBlocked')}</span>
                    </div>
                  ) : null}

                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    fullWidth
                    loading={submitting}
                    disabled={isMaintenance || isSelectedBranchNotOpen}
                    leftIcon={<MessageCircle className="w-4 h-4" aria-hidden="true" />}
                  >
                    {submitting
                      ? t('cart.submittingOrder')
                      : isSelectedBranchNotOpen
                        ? t('pos.checkoutLockedNotOpen')
                        : t('cart.sendWhatsApp')}
                  </Button>

                  <p
                    className="text-[12px] m-0 px-1 text-center leading-relaxed"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {t('cart.paymentNote')}
                  </p>
                </div>
              </Card>
            </form>
          </div>
        ) : null}
      </div>

      {raceModalState ? (
        <OutletNotOpenRaceModal
          open={raceModalState.open}
          branchName={raceModalState.branchName}
          outletStatus={raceModalState.outletStatus}
          holidayReason={raceModalState.holidayReason}
          openOutlets={raceModalState.openOutlets}
          onClose={() => setRaceModalState(null)}
          onSwitchBranch={handleSwitchBranch}
        />
      ) : null}
    </StorefrontShell>
  );
}
