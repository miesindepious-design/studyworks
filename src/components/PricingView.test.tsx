/** Pricing controls must be understandable without seeing the icons. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

import PricingView from './PricingView';

vi.mock('../api/billing', () => ({
  getPrices: vi.fn().mockResolvedValue({
    configured: true,
    monthly: 500000,
    yearly: 2900000,
    studentMonthly: 200000,
    studentYearly: 1000000,
  }),
  createPaystackCheckout: vi.fn(),
  verifyPaystackPayment: vi.fn(),
  formatNaira: (kobo: number) => `₦${(kobo / 100).toLocaleString('en-NG')}`,
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('the yearly discount', () => {
  it('is calculated separately for student and regular prices', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(PricingView, {
        currentTier: 'free',
        onCheckoutResult: vi.fn(), addToast: vi.fn(),
      }));
    });
    await act(async () => { await Promise.resolve(); });
    // Student: ₦2,000/mo or ₦10,000/yr → 58% saved. Regular: ₦5,000/mo
    // or ₦29,000/yr → 52% saved. The hardcoded 52% cannot describe both.
    expect(container.textContent).toContain('Yearly −58%');
    const regular = container.querySelector('button[aria-label="Regular pricing"]') as HTMLButtonElement;
    await act(async () => { regular.click(); });
    expect(container.textContent).toContain('Yearly −52%');
    expect(container.textContent).not.toContain('Yearly −58%');
    await act(async () => root.unmount());
  });
});

describe('the Pro account state', () => {
  it('does not offer a downgrade that only changes local storage', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(PricingView, {
        currentTier: 'pro',
        onCheckoutResult: vi.fn(), addToast: vi.fn(),
      }));
    });
    expect(container.textContent).not.toContain('Downgrade to Free');
    await act(async () => root.unmount());
  });
});

describe('the pricing audience switch', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('names the student and regular choices for screen-reader users', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(PricingView, {
        currentTier: 'free',
        onCheckoutResult: vi.fn(),
        addToast: vi.fn(),
      }));
    });
    await act(async () => { await Promise.resolve(); });

    const labels = Array.from(container.querySelectorAll('button')).map(b => b.getAttribute('aria-label'));
    expect(labels).toContain('Student pricing');
    expect(labels).toContain('Regular pricing');
    await act(async () => root.unmount());
  });
});
