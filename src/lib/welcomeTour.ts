/**
 * welcomeTour.ts — when the tour is shown.
 *
 * A new account is shown the tour once. The request is written when the
 * account is made and picked up by the app when it mounts, which keeps the
 * decision out of the signup flow and means the tour also appears if the
 * app is closed and reopened straight after signing up.
 */
const KEY = 'studyworks:welcomeTour';

/** Ask for the tour to be shown at the next opportunity. */
export function requestWelcomeTour() {
  try {
    localStorage.setItem(KEY, 'pending');
  } catch {
    // A browser that will not store it simply does not get the tour.
  }
}

/**
 * Take the request, if there is one. The request is cleared as it is
 * taken, so the tour is shown once and not again on the next reload.
 */
export function takeWelcomeTourRequest(): boolean {
  try {
    if (localStorage.getItem(KEY) !== 'pending') return false;
    localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

/** Remember that the tour has been shown, so Settings can offer it again. */
export function markWelcomeTourSeen() {
  try {
    localStorage.setItem(KEY + ':seen', '1');
  } catch {
    // Not being able to remember it is not worth breaking anything over.
  }
}
