
/**
 * Billing client — talks to the server's payment endpoints.
 *
 * Payments are in naira, through Paystack. The server owns the prices, the
 * provider keys and the tier changes; the client starts a payment and shows
 * what it costs.
 *
 * The Stripe path is still here for the accounts that were set up before the
 * switch, and for a server that has not been given a Paystack key yet.
 */

import { apiGet, apiPost } from './client';

export interface CheckoutResponse {
  url: string;
}

export interface NairaPrices {
  currency: 'NGN';
  configured: boolean;
  // Pro
  monthly: number;
  yearly: number;
  studentMonthly: number;
  studentYearly: number;
  // Max
  maxMonthly: number;
  maxYearly: number;
  maxStudentMonthly: number;
  maxStudentYearly: number;
}

/** The prices, in naira. */
export async function getPrices(): Promise<NairaPrices> {
  return apiGet<NairaPrices>('/api/paystack/prices');
}

/**
 * Start a payment and return the hosted page to send the student to.
 * The student pays there, by card, bank transfer or USSD.
 */
export async function createPaystackCheckout(
  plan: 'monthly' | 'yearly',
  student = false,
  tier: 'pro' | 'max' = 'pro',
): Promise<string> {
  const res = await apiPost<CheckoutResponse & { reference?: string }>('/api/paystack/checkout', { plan, student, tier });
  if (!res.url) throw new Error('The payment provider did not return a checkout URL');
  return res.url;
}

/**
 * Check that a payment really went through. Called when the student comes
 * back from the payment page.
 */
export async function verifyPaystackPayment(reference: string): Promise<{ ok: boolean; amount?: number }> {
  return apiGet<{ ok: boolean; amount?: number }>(`/api/paystack/verify?reference=${encodeURIComponent(reference)}`);
}

/** Create a Stripe Checkout session (the older path). */
export async function createCheckoutSession(priceId: string): Promise<string> {
  const res = await apiPost<CheckoutResponse>('/api/stripe/checkout', { priceId });
  if (!res.url) throw new Error('Stripe did not return a checkout URL');
  return res.url;
}

/** Open the Stripe customer portal. */
export async function openBillingPortal(): Promise<string> {
  const res = await apiPost<CheckoutResponse>('/api/stripe/portal');
  if (!res.url) throw new Error('Stripe did not return a portal URL');
  return res.url;
}

/** Price IDs for the older path. */
export async function getPriceIds(): Promise<{ monthly: string; yearly: string }> {
  return apiGet<{ monthly: string; yearly: string }>('/api/stripe/prices');
}

/** Naira, formatted the way Nigeria writes it. */
export function formatNaira(amount: number): string {
  return `\u20a6${amount.toLocaleString('en-NG', { maximumFractionDigits: 0 })}`;
}
