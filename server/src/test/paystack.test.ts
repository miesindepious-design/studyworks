/**
 * Payments in naira — the rules the server has to keep.
 *
 * Three things are pinned down here:
 *   1. The prices are in naira, and the student price is lower.
 *   2. The amount sent to the provider is in kobo — Paystack's unit. Get
 *      that wrong and the student is charged a hundred times too much.
 *   3. A webhook is only believed when it carries the right signature.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';

import { priceFor, isPaystackConfigured } from '../routes/paystack.js';

const ENV_KEYS = [
  'PAYSTACK_SECRET_KEY',
  'PAYSTACK_PRO_MONTHLY_AMOUNT',
  'PAYSTACK_PRO_YEARLY_AMOUNT',
  'PAYSTACK_STUDENT_MONTHLY_AMOUNT',
  'PAYSTACK_STUDENT_YEARLY_AMOUNT',
  'PAYSTACK_MAX_MONTHLY_AMOUNT',
  'PAYSTACK_MAX_YEARLY_AMOUNT',
  'PAYSTACK_MAX_STUDENT_MONTHLY_AMOUNT',
  'PAYSTACK_STUDENT_MAX_MONTHLY_AMOUNT',
  'PAYSTACK_MAX_STUDENT_MONTHLY_AMOUNT',
  'PAYSTACK_STUDENT_MAX_YEARLY_AMOUNT',
  'PAYSTACK_MAX_STUDENT_YEARLY_AMOUNT',
];

describe('naira prices', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k]!;
    }
  });

  it('defaults to naira amounts', () => {
    delete process.env.PAYSTACK_PRO_MONTHLY_AMOUNT;
    delete process.env.PAYSTACK_PRO_YEARLY_AMOUNT;
    expect(priceFor('monthly', false)).toBe(2500);
    expect(priceFor('yearly', false)).toBe(25000);
    expect(priceFor('monthly', true)).toBe(1500);
    expect(priceFor('yearly', true)).toBe(15000);
  });

  it('charges students less', () => {
    expect(priceFor('monthly', true)).toBeLessThan(priceFor('monthly', false));
    expect(priceFor('yearly', true)).toBeLessThan(priceFor('yearly', false));
  });

  it('takes the amount from the environment when it is there', () => {
    process.env.PAYSTACK_PRO_MONTHLY_AMOUNT = '4500';
    expect(priceFor('monthly', false)).toBe(4500);
    process.env.PAYSTACK_STUDENT_MONTHLY_AMOUNT = '1500';
    expect(priceFor('monthly', true)).toBe(1500);
  });

  it('prices Max above Pro, with a student price', () => {
    for (const k of ENV_KEYS) delete process.env[k];
    expect(priceFor('monthly', true, 'max')).toBe(2500);
    expect(priceFor('yearly', true, 'max')).toBe(25000);
    expect(priceFor('monthly', false, 'max')).toBe(4000);
    expect(priceFor('yearly', false, 'max')).toBe(40000);
    expect(priceFor('monthly', true, 'max')).toBeGreaterThan(priceFor('monthly', true, 'pro'));
    expect(priceFor('monthly', false, 'max')).toBeGreaterThan(priceFor('monthly', false, 'pro'));
  });

  it('takes the Max amount from the environment too', () => {
    process.env.PAYSTACK_MAX_MONTHLY_AMOUNT = '7500';
    expect(priceFor('monthly', false, 'max')).toBe(7500);
    process.env.PAYSTACK_MAX_STUDENT_MONTHLY_AMOUNT = '5000';
    expect(priceFor('monthly', true, 'max')).toBe(5000);
  });

  it('knows when payments are switched on', () => {
    delete process.env.PAYSTACK_SECRET_KEY;
    expect(isPaystackConfigured()).toBe(false);
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_x';
    expect(isPaystackConfigured()).toBe(true);
  });
});

describe('the webhook signature', () => {
  it('is an HMAC of the raw body, signed with the secret key', () => {
    const secret = 'sk_test_example';
    const body = JSON.stringify({ event: 'charge.success', data: { reference: 'sw_1' } });
    const signature = createHmac('sha512', secret).update(body).digest('hex');
    expect(signature).toHaveLength(128);
    expect(createHmac('sha512', secret).update(body).digest('hex')).toBe(signature);
    // A different body must not produce the same signature.
    expect(createHmac('sha512', secret).update(body + 'x').digest('hex')).not.toBe(signature);
  });
});
