/**
 * What went wrong with a Google sign-in, in words a student can act on.
 *
 * When a Google sign-in fails, Better Auth sends the browser back to the
 * confirmation page with `?error=…` and `?error_description=…` on the URL.
 * The page has to say so. Ignoring it is how a failed sign-in ends up
 * handing the desktop app the account the browser was signed into *before* —
 * which looks exactly like the sign-in working, but with the wrong account.
 */

export interface DesktopAuthFailure {
  /** Short line for the heading. */
  title: string;
  /** What the student can do about it. */
  detail: string;
  /** The raw code, for the record. */
  code: string;
}

/** Known failures, in the words we want the student to read. */
const MESSAGES: Record<string, { title: string; detail: string }> = {
  account_not_linked: {
    title: 'That Google account could not be linked',
    detail:
      'This email already has a StudyWorks account, and the two accounts could not be joined. ' +
      'Sign in with your password instead, or pick a different Google account.',
  },
  unable_to_link_account: {
    title: 'That Google account could not be linked',
    detail:
      'This email already has a StudyWorks account, and the two accounts could not be joined. ' +
      'Sign in with your password instead, or pick a different Google account.',
  },
  account_already_linked_to_different_user: {
    title: 'That Google account belongs to a different StudyWorks account',
    detail:
      'This Google account is already joined to another StudyWorks account. ' +
      'Sign in with the password for that account, or pick a different Google account.',
  },
  unable_to_get_user_info: {
    title: 'Google did not share your account details',
    detail:
      'The sign-in came back without the information StudyWorks needs. ' +
      'Please try again, and if it keeps happening use your password instead.',
  },
  invalid_code: {
    title: 'That sign-in link has expired',
    detail: 'Please start the sign-in again from the desktop app.',
  },
  no_code: {
    title: 'That sign-in did not finish',
    detail: 'Please start the sign-in again from the desktop app.',
  },
  access_denied: {
    title: 'The sign-in was cancelled',
    detail: 'Nothing was changed. Please try again when you are ready.',
  },
  invalid_callback_request: {
    title: 'That sign-in link could not be used',
    detail: 'Please start the sign-in again from the desktop app.',
  },
  email_doesnt_match: {
    title: 'Google used a different email address',
    detail:
      'Google signed in with an address that does not match the account being linked. ' +
      'Please try again, or sign in with your password.',
  },
  // Better Auth puts the apostrophe in the code itself.
  "email_doesn't_match": {
    title: 'Google used a different email address',
    detail:
      'Google signed in with an address that does not match the account being linked. ' +
      'Please try again, or sign in with your password.',
  },
  user_info_is_missing: {
    title: 'Google did not share your account details',
    detail:
      'The sign-in came back without the information StudyWorks needs. ' +
      'Please try again, and if it keeps happening use your password instead.',
  },
  oauth_code_verification_failed: {
    title: 'Google would not confirm the sign-in',
    detail:
      'The sign-in code from Google could not be checked. ' +
      'Please try again — and if it keeps happening, sign in with your password.',
  },
  state_mismatch: {
    title: 'The browser lost track of the sign-in',
    detail:
      'StudyWorks could not match this sign-in to the one it started. ' +
      'This usually means cookies are blocked for this site, or the sign-in was started in a different browser. ' +
      'Allow cookies for StudyWorks and try again.',
  },
  payload_expired: {
    title: 'That sign-in link has expired',
    detail: 'Please start the sign-in again from the desktop app.',
  },
  invalid_payload: {
    title: 'That sign-in link could not be read',
    detail: 'Please start the sign-in again from the desktop app.',
  },
  user_creation_failed: {
    title: 'The account could not be created',
    detail:
      'StudyWorks could not finish setting up the account for this Google address. ' +
      'Please try again, or sign in with your password.',
  },
  email_is_missing: {
    title: 'Google did not share an email address',
    detail:
      'StudyWorks needs an email address to make an account. ' +
      'Check that your Google account has one, and try again.',
  },
  email_not_found: {
    title: 'Google did not share an email address',
    detail:
      'StudyWorks needs an email address to make an account. ' +
      'Check that your Google account has one, and try again.',
  },
  id_is_missing: {
    title: 'Google did not share an account ID',
    detail: 'Please try again, or sign in with your password.',
  },
  name_is_missing: {
    title: 'Google did not share a name',
    detail: 'Please try again, or sign in with your password.',
  },
  missing_profile: {
    title: 'Google did not share your profile',
    detail: 'Please try again, or sign in with your password.',
  },
  invalid_profile: {
    title: 'Google shared a profile StudyWorks could not read',
    detail: 'Please try again, or sign in with your password.',
  },
  issuer_mismatch: {
    title: 'That sign-in came from somewhere unexpected',
    detail: 'Please start the sign-in again from the desktop app.',
  },
  issuer_missing: {
    title: 'That sign-in came from somewhere unexpected',
    detail: 'Please start the sign-in again from the desktop app.',
  },
  no_callback_url: {
    title: 'The sign-in did not know where to return to',
    detail: 'Please start the sign-in again from the desktop app.',
  },
  oauth_provider_not_found: {
    title: 'Google sign-in is not available right now',
    detail: 'Please try again later, or sign in with your password.',
  },
  internal_server_error: {
    title: 'Something went wrong on the server',
    detail:
      'The sign-in could not be completed because of a problem on our side. ' +
      'Please try again — and if it keeps happening, sign in with your password.',
  },
  signup_disabled: {
    title: 'New accounts cannot be made with Google right now',
    detail: 'Please sign in with your password instead.',
  },
};

/**
 * Read the failure out of the URL, if there is one.
 *
 * `authError` is our own marker: we put it on the error callback URL so we
 * can tell "Google failed" from "Google was never tried".
 */
export function describeGoogleSignInFailure(params: URLSearchParams): DesktopAuthFailure | null {
  const code = (params.get('error') || '').trim();
  const authError = params.get('authError');
  if (!code && !authError) return null;

  const known = MESSAGES[code];
  if (known) {
    return { ...known, code: code || authError || 'unknown' };
  }

  const description = params.get('error_description');
  return {
    title: 'The Google sign-in did not complete',
    detail:
      description ||
      'Google did not finish signing you in. Please try again, or sign in with your password.',
    code: code || authError || 'unknown',
  };
}
