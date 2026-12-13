export type AuthRedirect = '/login' | '/accept-terms' | '/(tabs)';

export type AuthRouteState = {
  /** First route segment, for example `(tabs)`, `login` or `accept-terms`. */
  route: string | undefined;
  isAuthenticated: boolean;
  isTermsPending: boolean;
};

/** Routes that stay open while a login waits for Terms acceptance. */
const TERMS_PENDING_ROUTES = new Set(['accept-terms', 'terms', 'login']);

/**
 * Email deep links (verify / reset / forgot) stay reachable when a JWT is
 * already stored, so `?token=` is not dropped before the screen can run.
 * Terms is public for everyone: users read it before signup and after login.
 */
const ALWAYS_PUBLIC_ROUTES = new Set(['verify-email', 'forgot-password', 'reset-password', 'terms']);

const PROTECTED_ROUTES = new Set(['(tabs)', 'modal']);

/**
 * Decide where the root layout sends the user. Returns null to stay.
 *
 * Pending Terms acceptance wins: the user has no session until they accept, so
 * only the accept screen, the Terms page and sign in stay open.
 */
export function resolveAuthRedirect({
  route,
  isAuthenticated,
  isTermsPending,
}: AuthRouteState): AuthRedirect | null {
  const segment = route ?? '';

  if (isTermsPending) {
    return TERMS_PENDING_ROUTES.has(segment) ? null : '/accept-terms';
  }

  const isProtected = PROTECTED_ROUTES.has(segment);
  if (!isAuthenticated) {
    return isProtected || segment === 'accept-terms' ? '/login' : null;
  }

  if (isProtected || ALWAYS_PUBLIC_ROUTES.has(segment)) {
    return null;
  }
  return '/(tabs)';
}
