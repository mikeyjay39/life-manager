import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import type { TermsResponse } from '@/lib/api/types';
import { useTenant } from '@/lib/tenant/TenantContext';
import { fetchTerms } from '@/lib/terms/fetch-terms';

export type TermsState =
  | { status: 'loading' }
  | { status: 'loaded'; terms: TermsResponse }
  | { status: 'error'; message: string };

export type TermsLoader = { state: TermsState; reload: () => Promise<void> };

const LOADING: TermsState = { status: 'loading' };

const TermsContext = createContext<TermsLoader | undefined>(undefined);

/**
 * One shared copy of the server Terms. React state only, never device storage.
 * The state lives here, so a load can end after the screen that started it is gone.
 *
 * ```
 * [Sequence]
 * User -> TermsScreen : visit /terms (new mount)
 * TermsScreen -> TermsProvider : useTermsOnVisit -> reload
 * TermsProvider : request number n, state = loading
 * TermsProvider -> API : GET /auth/terms (no token)
 * API --> TermsProvider : response
 * alt n is not the latest request
 *   TermsProvider : ignore the stale result
 * else 200 with a valid body
 *   TermsProvider --> TermsScreen : loaded (version + text)
 * else failure
 *   TermsProvider --> TermsScreen : error
 *   User -> TermsScreen : Retry
 *   TermsScreen -> TermsProvider : reload
 * end
 * note tenant.hasTerms false: reload sends no request
 * ```
 */
export function TermsProvider({ children }: { children: ReactNode }) {
  const { tenant } = useTenant();
  const [state, setState] = useState<TermsState>(LOADING);
  const latestRequest = useRef(0);

  const reload = useCallback(async () => {
    if (!tenant.hasTerms) return;

    const request = ++latestRequest.current;
    setState(LOADING);
    const result = await fetchTerms();
    if (request !== latestRequest.current) return;

    setState(
      result.success
        ? { status: 'loaded', terms: result.terms }
        : { status: 'error', message: result.error }
    );
  }, [tenant.hasTerms]);

  return (
    <TermsContext.Provider value={{ state, reload }}>{children}</TermsContext.Provider>
  );
}

export function useTerms(): TermsLoader {
  const context = useContext(TermsContext);
  if (context === undefined) {
    throw new Error('useTerms must be used within a TermsProvider');
  }
  return context;
}

/** Like useTerms, but sends a new request one time on each mount. */
export function useTermsOnVisit(): TermsLoader {
  const { state, reload } = useTerms();
  const [isRequested, setIsRequested] = useState(false);

  useEffect(() => {
    void reload();
    setIsRequested(true);
  }, [reload]);

  // The provider can hold the result of an earlier visit until this request starts.
  return { state: isRequested ? state : LOADING, reload };
}
