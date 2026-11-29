import { describe, it, expect } from 'vitest';
import { describeGoogleSignInFailure } from './desktopAuthErrors';

describe('describeGoogleSignInFailure', () => {
  it('says nothing when the sign-in worked', () => {
    expect(describeGoogleSignInFailure(new URLSearchParams())).toBeNull();
    expect(describeGoogleSignInFailure(new URLSearchParams('code=abc'))).toBeNull();
  });

  it('reports a failed link instead of passing silently', () => {
    const failure = describeGoogleSignInFailure(
      new URLSearchParams('authError=google&error=account_not_linked'),
    );
    expect(failure).not.toBeNull();
    expect(failure!.code).toBe('account_not_linked');
    expect(failure!.title).toMatch(/could not be linked/i);
  });

  it('reports a Google sign-in that was cancelled', () => {
    const failure = describeGoogleSignInFailure(new URLSearchParams('error=access_denied'));
    expect(failure!.title).toMatch(/cancelled/i);
  });

  it('explains a lost state cookie', () => {
    const failure = describeGoogleSignInFailure(new URLSearchParams('error=state_mismatch'));
    expect(failure!.title).toMatch(/lost track/i);
    expect(failure!.detail).toMatch(/cookies/i);
  });

  it('explains a server-side failure', () => {
    const failure = describeGoogleSignInFailure(new URLSearchParams('error=internal_server_error'));
    expect(failure!.title).toMatch(/server/i);
  });

  it('falls back to the description Google sent', () => {
    const failure = describeGoogleSignInFailure(
      new URLSearchParams('error=some_new_code&error_description=Something+specific+went+wrong'),
    );
    expect(failure!.detail).toBe('Something specific went wrong');
    expect(failure!.code).toBe('some_new_code');
  });

  it('still reports something when only our own marker is there', () => {
    const failure = describeGoogleSignInFailure(new URLSearchParams('authError=google'));
    expect(failure).not.toBeNull();
    expect(failure!.title).toMatch(/did not complete/i);
  });
});
