/**
 * Account linking rules.
 *
 * The rule that matters: a student who signs up with a password and then
 * picks the same email in Google must land in the same account. Better Auth
 * refuses that by default (the password account's email was never verified),
 * which made the Google sign-in fail with "account not linked".
 */
import { describe, it, expect } from 'vitest';
import { ACCOUNT_LINKING_OPTIONS } from '../lib/accountLinking.js';

describe('account linking', () => {
  it('is on', () => {
    expect(ACCOUNT_LINKING_OPTIONS.enabled).toBe(true);
  });

  it('does not demand a verified local email, so Google can join the account', () => {
    expect(ACCOUNT_LINKING_OPTIONS.requireLocalEmailVerified).toBe(false);
  });
});
