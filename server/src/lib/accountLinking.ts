/**
 * How a Google sign-in joins an existing StudyWorks account.
 *
 * A student who signs up with a password and then picks the same email in
 * Google has to land in the same account, not in a new one.
 *
 * By default Better Auth only links a Google account to an existing local
 * account when that local account's email has been verified — and password
 * sign-ups never are, because `requireEmailVerification` is off. The Google
 * sign-in then fails with "account not linked" and the student ends up in the
 * wrong account.
 *
 * Linking is safe here: it only happens when Google — which has verified the
 * address — reports the same email as the local account, so the student has
 * just proved they own that address.
 *
 * It lives in its own module so it can be tested: the auth module itself is
 * mocked in the test suite.
 */
export interface AccountLinkingOptions {
  enabled:                  boolean;
  requireLocalEmailVerified: boolean;
}

export const ACCOUNT_LINKING_OPTIONS: AccountLinkingOptions = {
  enabled:                  true,
  requireLocalEmailVerified: false,
};
