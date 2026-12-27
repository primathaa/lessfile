import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog, Field, Input, Sheet, ThemeProvider, ToastProvider } from '@/components/ui';
import {
  resetRateLimiterForTesting,
  setApiUrlForTesting,
  setRateLimitMsForTesting,
  setRetryScaleForTesting,
} from '@/lib/api';
import { saveMemberSession } from '@/lib/auth';
import { CartProvider } from '@/lib/cart-store';
import { I18nProvider } from '@/lib/i18n';
import { StorefrontDataProvider } from '@/lib/storefront-data';
import { clearSwrCaches } from '@/lib/swr';
import { MemberProfilePage } from '@/pages/storefront/MemberPortalPages';

function SheetInlineOnCloseHarness() {
  const [open, setOpen] = useState(true);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  return (
    <Sheet open={open} onClose={() => setOpen(false)} side="bottom" title="Edit Profil">
      <form className="flex flex-col gap-3">
        <Field label="Nama Lengkap">
          {({ id }) => (
            <Input
              id={id}
              data-testid="sheet-name"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Field label="Nomor WhatsApp / HP">
          {({ id }) => (
            <Input
              id={id}
              data-testid="sheet-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          )}
        </Field>
      </form>
    </Sheet>
  );
}

function DialogInlineOnCloseHarness() {
  const [open, setOpen] = useState(true);
  const [label, setLabel] = useState('');
  const [phone, setPhone] = useState('');

  return (
    <Dialog open={open} onClose={() => setOpen(false)} title="Tambah Alamat">
      <form className="flex flex-col gap-3">
        <Field label="Label Alamat">
          {({ id }) => (
            <Input
              id={id}
              data-testid="dialog-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          )}
        </Field>
        <Field label="Nomor HP">
          {({ id }) => (
            <Input
              id={id}
              data-testid="dialog-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          )}
        </Field>
      </form>
    </Dialog>
  );
}

async function typeCharByCharAndAssertFocus(
  getInput: () => HTMLInputElement,
  text: string,
) {
  const initialNode = getInput();
  act(() => {
    initialNode.focus();
  });
  expect(document.activeElement).toBe(initialNode);

  let current = initialNode.value;
  for (const ch of text) {
    current += ch;
    act(() => {
      fireEvent.change(initialNode, { target: { value: current } });
    });
    // Wait past useModalAccessibility's 10ms focusTimer to catch delayed focus hijacks
    await act(async () => {
      await new Promise((r) => setTimeout(r, 18));
    });

    const latestNode = getInput();
    expect(latestNode).toBe(initialNode);
    expect(document.activeElement).toBe(initialNode);
    expect(latestNode.value).toBe(current);
  }
}

describe('Account & modal input focus stability while typing', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearSwrCaches('all');
    resetRateLimiterForTesting();
    setApiUrlForTesting('https://mock.lessfille.test/exec');
    setRateLimitMsForTesting(0);
    setRetryScaleForTesting(0.01);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setApiUrlForTesting(null);
    setRateLimitMsForTesting(null);
    setRetryScaleForTesting(null);
  });

  it('keeps DOM node identity and focus on every keystroke inside Sheet with inline onClose', async () => {
    const view = render(<SheetInlineOnCloseHarness />);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    await typeCharByCharAndAssertFocus(
      () => view.getByTestId('sheet-name') as HTMLInputElement,
      'Prabu',
    );
    await typeCharByCharAndAssertFocus(
      () => view.getByTestId('sheet-phone') as HTMLInputElement,
      '08123456789',
    );
  });

  it('keeps DOM node identity and focus on every keystroke inside Dialog with inline onClose', async () => {
    const view = render(<DialogInlineOnCloseHarness />);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    await typeCharByCharAndAssertFocus(
      () => view.getByTestId('dialog-label') as HTMLInputElement,
      'Rumah',
    );
    await typeCharByCharAndAssertFocus(
      () => view.getByTestId('dialog-phone') as HTMLInputElement,
      '08123456789',
    );
  });

  it('keeps DOM node identity and focus while typing name & phone in MemberProfilePage Edit Profil sheet', async () => {
    saveMemberSession({
      token: 'lfs_focus_test.sig',
      expires_at: '2099-01-01T00:00:00.000Z',
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      let endpoint = '';
      if (typeof init?.body === 'string') {
        try {
          endpoint = String((JSON.parse(init.body) as { endpoint?: string }).endpoint ?? '');
        } catch {
          endpoint = '';
        }
      }
      if (endpoint === '/auth/user/profile') {
        return new Response(
          JSON.stringify({
            ok: true,
            code: 200,
            user: {
              id: 'USR-FOCUS',
              name: 'Prabu',
              username: 'prabusolo',
              email: 'prabu@example.test',
              phone: '',
              address: '',
              saved_addresses: [],
              branch: '',
              status: 'Aktif',
              last_login: '2026-12-27T00:00:00.000Z',
              auth_provider: 'google',
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ ok: true, code: 200, items: [], settings: {} }),
        { status: 200 },
      );
    });

    const view = render(
      <MemoryRouter initialEntries={['/akun']}>
        <ThemeProvider>
          <I18nProvider>
            <ToastProvider>
              <CartProvider>
                <StorefrontDataProvider>
                  <MemberProfilePage />
                </StorefrontDataProvider>
              </CartProvider>
            </ToastProvider>
          </I18nProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    const editBtn = await view.findByRole('button', { name: /Edit Profil/i });
    act(() => {
      fireEvent.click(editBtn);
    });

    const dialog = await waitFor(() => {
      const el = view.getByRole('dialog');
      expect(el).toBeTruthy();
      return el;
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    const getNameInput = () => {
      const el = dialog.querySelector('input[autocomplete="name"]');
      expect(el).toBeInstanceOf(HTMLInputElement);
      return el as HTMLInputElement;
    };
    const getPhoneInput = () => {
      const el = dialog.querySelector('input[type="tel"]');
      expect(el).toBeInstanceOf(HTMLInputElement);
      return el as HTMLInputElement;
    };

    const phoneEl = getPhoneInput();
    expect(phoneEl.getAttribute('type')).toBe('tel');
    expect(phoneEl.getAttribute('inputmode')).toBe('tel');
    expect(phoneEl.getAttribute('autocomplete')).toBe('tel');

    await typeCharByCharAndAssertFocus(getNameInput, ' Solo');
    await typeCharByCharAndAssertFocus(getPhoneInput, '08123456789');
  });
});
