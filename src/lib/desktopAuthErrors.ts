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
