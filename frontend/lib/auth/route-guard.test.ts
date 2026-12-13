import { resolveAuthRedirect } from '@/lib/auth/route-guard';

describe('resolveAuthRedirect', () => {
  describe('given pending Terms acceptance', () => {
    const pending = { isAuthenticated: false, isTermsPending: true };

    it.each(['documents', '(tabs)', 'modal', 'signup', 'verify-email'])(
      'when on %s then redirects to /accept-terms',
      (route) => {
        expect(resolveAuthRedirect({ ...pending, route })).toBe('/accept-terms');
      }
    );

    it.each(['accept-terms', 'terms', 'login'])('when on %s then stays', (route) => {
      expect(resolveAuthRedirect({ ...pending, route })).toBeNull();
    });
  });

  describe('given no pending Terms acceptance and logged out', () => {
    const loggedOut = { isAuthenticated: false, isTermsPending: false };

    it('when on accept-terms then redirects to /login', () => {
      expect(resolveAuthRedirect({ ...loggedOut, route: 'accept-terms' })).toBe('/login');
    });

    it('when in the tabs then redirects to /login', () => {
      expect(resolveAuthRedirect({ ...loggedOut, route: '(tabs)' })).toBe('/login');
    });

    it.each(['login', 'signup', 'terms', 'verify-email', 'forgot-password', 'reset-password'])(
      'when on %s then stays',
      (route) => {
        expect(resolveAuthRedirect({ ...loggedOut, route })).toBeNull();
      }
    );
  });

  describe('given logged in', () => {
    const loggedIn = { isAuthenticated: true, isTermsPending: false };

    it.each(['login', 'signup', 'accept-terms'])('when on %s then redirects to the tabs', (route) => {
      expect(resolveAuthRedirect({ ...loggedIn, route })).toBe('/(tabs)');
    });

    it.each(['(tabs)', 'modal', 'terms', 'verify-email', 'forgot-password', 'reset-password'])(
      'when on %s then stays',
      (route) => {
        expect(resolveAuthRedirect({ ...loggedIn, route })).toBeNull();
      }
    );
  });
});
