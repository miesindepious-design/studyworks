/**
 * A Google sign-in must land in an account that already exists.
 *
 * A student who signs up with a password and then picks the same email in
 * Google has to land in the same account, not in a new one — and the sign-in
 * must not fail.
 *
 * Better Auth refuses to link a Google account to a local account whose
 * email was never verified, and password sign-ups never are (email
 * verification is off). That made the sign-in fail with "account not
 * linked", which the confirmation page then hid by handing over the
 * browser's old session — so the student ended up in the wrong account with
 * no sign that anything had gone wrong.
 *
 * This drives the library's real linking function with the server's real
 * options, so it fails if that behaviour ever changes.
 */
import { describe, it, expect } from 'vitest';
import { handleOAuthUserInfo } from 'better-auth/oauth2';
import { ACCOUNT_LINKING_OPTIONS } from '../lib/accountLinking.js';

const EXISTING_EMAIL = 'student@example.com';

function makeContext(options: Record<string, unknown>) {
  const localUser = {
    id: 'existing-user-1',
    email: EXISTING_EMAIL,
    emailVerified: false,   // password sign-up: never verified
    name: 'Student',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const linkedAccounts: unknown[] = [];
  let createOAuthUserCalled = false;

  const context = {
    context: {
      options,
      trustedProviders: ['google'],
      logger: { error: () => {}, warn: () => {} },
      internalAdapter: {
        findOAuthUser: async () => ({
          user: localUser,
          accounts: [],
          linkedAccount: null,
        }),
        linkAccount: async (data: unknown) => {
          linkedAccounts.push(data);
          return { id: 'linked-account-1', ...(data as object) };
        },
        updateUser: async (_id: string, data: Record<string, unknown>) => ({
          ...localUser,
          ...data,
        }),
        createOAuthUser: async (user: unknown, account: unknown) => {
          createOAuthUserCalled = true;
          return { user, account };
        },
        createSession: async (userId: string) => ({
          id: 'session-1',
          userId,
          token: 'token',
          expiresAt: new Date(Date.now() + 86_400_000),
        }),
      },
    },
  };

  return { context, linkedAccounts, wasCreateCalled: () => createOAuthUserCalled };
}

describe('signing in with Google for an account that already exists', () => {
  it('links to the existing account instead of failing', async () => {
    const { context, linkedAccounts } = makeContext({
      account: { accountLinking: ACCOUNT_LINKING_OPTIONS },
    });

    const result = await handleOAuthUserInfo(context as never, {
      userInfo: {
        id: 'google-user-1',
        email: EXISTING_EMAIL,
        emailVerified: true,   // Google has verified the address
        name: 'Student',
        image: null,
      },
      account: {
        providerId: 'google',
        accountId: 'google-user-1',
        accessToken: 'token',
        scope: 'email profile',
      },
      callbackURL: 'https://studyworks-seven.vercel.app/desktop-auth',
      disableSignUp: false,
    } as never);

    expect(result?.error).toBeFalsy();
    expect(linkedAccounts).toHaveLength(1);
  });

  it('does not create a second account for the same email', async () => {
    const { context, wasCreateCalled } = makeContext({
      account: { accountLinking: ACCOUNT_LINKING_OPTIONS },
    });

    await handleOAuthUserInfo(context as never, {
      userInfo: {
        id: 'google-user-2',
        email: EXISTING_EMAIL,
        emailVerified: true,
        name: 'Student',
        image: null,
      },
      account: {
        providerId: 'google',
        accountId: 'google-user-2',
        accessToken: 'token',
        scope: 'email profile',
      },
      callbackURL: 'https://studyworks-seven.vercel.app/desktop-auth',
      disableSignUp: false,
    } as never);

    expect(wasCreateCalled()).toBe(false);
  });
});
