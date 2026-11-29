/**
 * Google's sign-in options.
 *
 * The account chooser has to be asked for explicitly. Without it Google
 * silently re-authorises the browser's default account after the first
 * successful sign-in, and the student ends up in the wrong account with no
 * sign that anything went wrong.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { googleProviderOptions } from '../lib/googleProvider.js';

const savedId = process.env.GOOGLE_CLIENT_ID;
const savedSecret = process.env.GOOGLE_CLIENT_SECRET;

describe('Google sign-in options', () => {
  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  });

  afterEach(() => {
    if (savedId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = savedId;
    if (savedSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = savedSecret;
  });

  it('always shows the account chooser', () => {
    expect(googleProviderOptions().prompt).toBe('select_account');
  });

  it('carries the client credentials through', () => {
    const options = googleProviderOptions();
    expect(options.clientId).toBe('test-client-id');
    expect(options.clientSecret).toBe('test-client-secret');
  });

  it('says so plainly when the credentials are missing', () => {
    delete process.env.GOOGLE_CLIENT_ID;
    expect(() => googleProviderOptions()).toThrow(/GOOGLE_CLIENT_ID/);
  });
});
