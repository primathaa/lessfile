import { useNavigate } from 'react-router-dom';
import { ArrowRight, ShoppingBag, Sparkles, Trash2 } from 'lucide-react';
import { VoucherField } from '@/components/VoucherField';
import { Badge, Button, EmptyState, SegmentedControl, Stepper } from '@/components/ui';
import { useCartStore } from '@/lib/cart-store';
import {
  UPGRADE_COMBO_PRICE_IDR,
  formatIdr,
  isUpgradeEligibleCategory,
} from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useStorefrontData } from '@/lib/storefront-data';

export interface CartPanelContentProps {
  onNavigateToCart?: () => void;
}

export function CartPanelContent({ onNavigateToCart }: CartPanelContentProps) {
  const { t, tc } = useI18n();
  const navigate = useNavigate();
  const { announcements, redeemedVoucherCodes, memberToken, allItems, isMaintenance } =
    useStorefrontData();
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
    removeItem,
    clearCart,
    evaluateVoucher,
  } = useCartStore();

  const evaluated = evaluateVoucher(announcements, Boolean(memberToken), redeemedVoucherCodes);
  const discountIdr = evaluated && !evaluated.errorReason ? evaluated.discountIdr : 0;
  const finalTotal = Math.max(0, subtotal - discountIdr);

  const stockByCode = new Map<string, number | null>();
  for (const item of allItems) {
    stockByCode.set(item.code, item.stock);
  }

  const goCheckout = () => {
    onNavigateToCart?.();
    navigate('/cart');
  };

  return (
    <div className="flex flex-col gap-3.5 min-w-0">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <h2
            className="text-[15px] font-extrabold m-0 whitespace-nowrap"
            style={{ color: 'var(--color-text-primary)' }}
          >
            {t('cart.panelTitle')}
          </h2>
          {totalQty > 0 ? (
            <Badge tone="accent" className="shrink-0 whitespace-nowrap">
              {t('cart.itemBadge', { count: totalQty })}
            </Badge>
          ) : null}
        </div>
        {items.length > 0 ? (
          <button
            type="button"
            onClick={clearCart}
            className="inline-flex items-center gap-1 min-h-[40px] px-2 rounded-[var(--radius-element)] text-[12px] font-semibold cursor-pointer shrink-0 whitespace-nowrap bg-transparent border-0"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t('cart.clearCart')}</span>
          </button>
        ) : null}
      </div>

      <SegmentedControl
        ariaLabel={t('cart.orderTypeLabel')}
        fullWidth
        size="sm"
        value={orderType}
        onChange={setOrderType}
        options={[
          { value: 'Take-Away', label: t('cart.takeAway') },
          { value: 'Dine-In', label: t('cart.dineIn') },
        ]}
      />

      {items.length === 0 ? (
        <EmptyState
          compact
          icon={<ShoppingBag className="w-5 h-5" aria-hidden="true" />}
          title={t('cart.emptyTitle')}
          description={t('cart.emptyText')}
        />
      ) : (
        <>
          <div className="flex flex-col gap-2.5">
            {items.map((item) => {
              const canUpgrade = isUpgradeEligibleCategory(item.category);
              const unitWithUpgrade =
                item.unitPrice + (item.upgrade ? UPGRADE_COMBO_PRICE_IDR : 0);
              const lineTotal = unitWithUpgrade * item.qty;
              const stockLimit = stockByCode.get(item.code);

              return (
                <div
                  key={item.key}
                  className="p-3 rounded-[var(--radius-element)] flex flex-col gap-2 min-w-0"
                  style={{
                    backgroundColor: 'var(--color-bg-surface)',
                    border: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div
                        className="text-[13px] font-bold leading-snug break-words"
                        style={{ color: 'var(--color-text-primary)' }}
                      >
                        {tc(item.name)}
                      </div>
                      <div
                        className="text-[11px] mt-0.5 flex items-center gap-1.5 flex-wrap"
                        style={{ color: 'var(--color-text-secondary)' }}
                      >
                        <span>#{item.code}</span>
                        {item.variant ? <span>· {tc(item.variant)}</span> : null}
                      </div>
                    </div>
                    <span
                      className="ax-tabular text-[13px] font-bold shrink-0"
                      style={{ color: 'var(--color-text-primary)' }}
                    >
                      {formatIdr(lineTotal)}
                    </span>
                  </div>

                  {canUpgrade ? (
                    <button
                      type="button"
                      aria-pressed={item.upgrade}
                      onClick={() => toggleItemUpgrade(item.key)}
                      className="inline-flex items-center justify-between gap-2 min-h-[40px] px-2.5 rounded-[var(--radius-element)] text-[12px] font-semibold cursor-pointer text-left"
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
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{t('menu.upgradeShort')}</span>
                      </span>
                      <span>{item.upgrade ? '✓' : '+'}</span>
                    </button>
                  ) : null}

                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="ax-tabular text-[12px]"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {formatIdr(unitWithUpgrade)} / item
                    </span>
                    <div className="flex items-center gap-1">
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
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <VoucherField
            appliedCode={voucherCode}
            evaluated={evaluated}
            announcements={announcements}
            compact
            onApplyCode={setVoucherCode}
            onRemoveCode={() => setVoucherCode('')}
          />

          <div
            className="p-3.5 rounded-[var(--radius-element)] flex flex-col gap-2"
            style={{
              backgroundColor: 'var(--color-bg-surface)',
              border: '1px solid var(--color-border-subtle)',
            }}
          >
            <div className="flex items-center justify-between text-[13px]">
              <span style={{ color: 'var(--color-text-secondary)' }}>
                {t('cart.subtotalItems', { count: totalQty })}
              </span>
              <span className="ax-tabular font-semibold">{formatIdr(subtotal)}</span>
            </div>
            {discountIdr > 0 ? (
              <div
                className="flex items-center justify-between text-[13px]"
                style={{ color: 'var(--color-success)' }}
              >
                <span>
                  {t('voucher.discountLabel')} ({voucherCode})
                </span>
                <span className="ax-tabular font-semibold">-{formatIdr(discountIdr)}</span>
              </div>
            ) : null}
            <div
              className="flex items-center justify-between pt-2.5 mt-1 text-[15px] font-bold"
              style={{ borderTop: '1px solid var(--color-border-subtle)' }}
            >
              <span>{t('cart.total')}</span>
              <span className="ax-tabular" style={{ color: 'var(--color-text-accent)' }}>
                {formatIdr(finalTotal)}
              </span>
            </div>
          </div>

          <div className="pt-1">
            <Button
              variant="primary"
              size="lg"
              fullWidth
              disabled={isMaintenance}
              rightIcon={<ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />}
              onClick={goCheckout}
            >
              {t('shell.checkoutWa')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
