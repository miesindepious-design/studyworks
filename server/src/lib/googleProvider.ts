/**
 * Google's sign-in options.
 *
 * `prompt: 'select_account'` is the important one. Once the app has been
 * authorised, Google otherwise re-authorises the browser's default account
 * without showing the chooser — so picking a different Google account lands
 * you in the previous account, with no sign that anything went wrong.
 *
 * It lives in its own module so it can be tested: the auth module itself is
 * mocked in the test suite.
 */
export interface GoogleProviderOptions {
  clientId:     string;
  clientSecret: string;
  prompt:       'select_account';
}

/** The options, read from the environment at the moment they are needed. */
export function googleProviderOptions(): GoogleProviderOptions {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must both be set');
  }
  return {
    clientId,
    clientSecret,
    /** Always ask which Google account to use. */
    prompt: 'select_account',
  };
}
