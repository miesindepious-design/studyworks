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
    maxMonthly: 600000,
    maxYearly: 6000000,
    maxStudentMonthly: 450000,
    maxStudentYearly: 4500000,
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

describe('the Free / Pro / Max plans', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('shows all three plans with their own price and no roadmap', async () => {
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

    const text = container.textContent ?? '';
    expect(text).toContain('Free');
    expect(text).toContain('Pro');
    expect(text).toContain('Max');
    // Student monthly: Pro ₦2,000, Max ₦4,500.
    expect(text).toContain('₦2,000');
    expect(text).toContain('₦4,500');
    // The roadmap and the coming-soon list are gone.
    expect(text.toLowerCase()).not.toContain('coming soon');
    expect(text.toLowerCase()).not.toContain('roadmap');
    await act(async () => root.unmount());
  });

  it('tells a Max user that Pro is included in their plan', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(PricingView, {
        currentTier: 'max',
        onCheckoutResult: vi.fn(), addToast: vi.fn(),
      }));
    });
    await act(async () => { await Promise.resolve(); });
    expect(container.textContent).toContain('Included in Max');
    await act(async () => root.unmount());
  });
});
