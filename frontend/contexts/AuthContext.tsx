import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  ReactNode,
  useCallback,
} from 'react';
import { getStoredToken, setStoredToken, clearStoredToken } from '@/lib/auth/storage';
import { apiFetch } from '@/lib/api/client';
import type {
  AcceptTermsRequest,
  LoginRequest,
  LoginResponse,
  SignupRequest,
  SignupResponse,
  TermsAcceptanceRequiredDto,
} from '@/lib/api/types';
import { useTenant } from '@/lib/tenant/TenantContext';

type AuthContextType = {
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<LoginResult>;
  signup: (
    email: string,
    password: string,
    acceptedTermsVersion?: string
  ) => Promise<SignupResult>;
  logout: () => Promise<void>;
  handleUnauthorized: () => Promise<void>;
  /** True while a login waits for Terms acceptance. */
  isTermsPending: boolean;
  /** Terms version from the login 403. Never the credentials. */
  pendingTermsVersion: string | null;
  acceptTerms: (version: string) => Promise<AcceptTermsResult>;
  cancelTermsPending: () => void;
  /** True after accept got 401, until the next login. Login shows "Sign in again.". */
  isSignInAgainRequired: boolean;
};

type LoginResult = {
  success: boolean;
  error?: string;
  /** Login needs Terms acceptance first. The caller opens /accept-terms. */
  termsRequired?: boolean;
};

export type AcceptTermsResult =
  | { status: 'accepted' }
  | { status: 'outdated'; error: string }
  | { status: 'unauthorized' }
  | { status: 'network_error'; error: string }
  | { status: 'server_error'; error: string };

/**
 * Credentials from a login that got the Terms 403. Keep them in React state
 * only: never pass them to storage, console, router params or URLs.
 */
type PendingTermsAcceptance = {
  email: string;
  password: string;
  currentTermsVersion: string;
};

/** Pending credentials expire after this time with no accept. */
export const TERMS_PENDING_TIMEOUT_MS = 10 * 60 * 1000;

const TERMS_REQUIRED_ERROR = 'terms_acceptance_required';
const SERVER_ERROR_MESSAGE = 'Server error. Please try again later.';
const NETWORK_ERROR_MESSAGE = 'Could not connect to server. Please check your connection.';
const OUTDATED_TERMS_MESSAGE =
  'The Terms of Service changed. Reload the page and accept the current version.';

type SignupResult = {
  success: boolean;
  error?: string;
  message?: string;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * Auth state for the tenant: JWT, login, signup and the Terms gate.
 *
 * ```
 * User -> LoginForm -> AuthContext.login -> POST /auth/login
 * alt 403 terms_acceptance_required
 *   AuthContext: pending {email,password,version} (React state only, 10 min)
 *   LoginScreen -> router.replace('/accept-terms')
 *   User -> AcceptTermsScreen "I accept" -> AuthContext.acceptTerms
 *     -> POST /auth/terms/accept {email,password,version}
 *   200 -> setStoredToken + setToken -> clear pending -> /(tabs)
 *   400 -> reload message (keep pending)
 *   401 -> clear pending + isSignInAgainRequired -> /login "Sign in again."
 * else 200
 *   setStoredToken -> /(tabs)
 * end
 * ```
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const { tenant } = useTenant();
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [pendingTerms, setPendingTerms] = useState<PendingTermsAcceptance | null>(null);
  // Context state, not a URL flag: the route guard can replace the URL
  // before the login screen reads it.
  const [isSignInAgainRequired, setIsSignInAgainRequired] = useState(false);
  const acceptInFlight = useRef<Promise<AcceptTermsResult> | null>(null);

  useEffect(() => {
    if (!pendingTerms) return;
    const timer = setTimeout(() => setPendingTerms(null), TERMS_PENDING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [pendingTerms]);

  useEffect(() => {
    let cancelled = false;

    const restoreToken = async () => {
      setIsLoading(true);
      try {
        const storedToken = await getStoredToken(tenant.id);
        if (!cancelled && storedToken) {
          setToken(storedToken);
        } else if (!cancelled) {
          setToken(null);
        }
      } catch (error) {
        console.error('Failed to restore token:', error);
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void restoreToken();

    return () => {
      cancelled = true;
    };
  }, [tenant.id]);

  const clearAuthState = useCallback(async () => {
    setPendingTerms(null);
    await clearStoredToken(tenant.id);
    setToken(null);
  }, [tenant.id]);

  const handleUnauthorized = useCallback(async () => {
    try {
      await clearAuthState();
    } catch (error) {
      console.error('Unauthorized handler error:', error);
    }
  }, [clearAuthState]);

  const login = async (username: string, password: string): Promise<LoginResult> => {
    // A new login replaces any earlier pending login, so a later accept never
    // sends the credentials of a different user. The 403 branch sets it again.
    setPendingTerms(null);
    setIsSignInAgainRequired(false);
    try {
      const body: LoginRequest = { username, password };
      const response = await apiFetch('/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (response.status === 401) {
        return {
          success: false,
          error: 'Invalid username or password',
        };
      }

      if (response.status === 403) {
        const termsBody = await readTermsRequiredBody(response);
        if (termsBody) {
          setPendingTerms({
            email: username,
            password,
            currentTermsVersion: termsBody.current_terms_version,
          });
          return { success: false, termsRequired: true };
        }
      }

      if (!response.ok) {
        return {
          success: false,
          error: SERVER_ERROR_MESSAGE,
        };
      }

      const data = (await response.json()) as LoginResponse;
      const newToken = data.token;

      await setStoredToken(tenant.id, newToken);
      setToken(newToken);

      return { success: true };
    } catch (error) {
      console.error('Login error:', error);
      return {
        success: false,
        error: 'Could not connect to server. Please check your connection.',
      };
    }
  };

  const signup = async (
    email: string,
    password: string,
    acceptedTermsVersion?: string
  ): Promise<SignupResult> => {
    try {
      // Omit the key for a tenant without Terms; the backend ignores it there.
      const body: SignupRequest = {
        email,
        password,
        ...(acceptedTermsVersion ? { accepted_terms_version: acceptedTermsVersion } : {}),
      };
      const response = await apiFetch('/auth/signup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (response.status === 400) {
        const errorBody = (await response.json()) as { message?: string };
        return {
          success: false,
          error: errorBody.message ?? 'Could not create account.',
        };
      }

      if (!response.ok) {
        return {
          success: false,
          error: 'Server error. Please try again later.',
        };
      }

      const data = (await response.json()) as SignupResponse;
      return { success: true, message: data.message };
    } catch (error) {
      console.error('Signup error:', error);
      return {
        success: false,
        error: 'Could not connect to server. Please check your connection.',
      };
    }
  };

  const logout = async () => {
    try {
      await clearAuthState();
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  const sendTermsAcceptance = async (
    pending: PendingTermsAcceptance,
    version: string
  ): Promise<AcceptTermsResult> => {
    try {
      const body: AcceptTermsRequest = {
        email: pending.email,
        password: pending.password,
        version,
      };
      const response = await apiFetch('/auth/terms/accept', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (response.status === 400) {
        const errorBody = (await response.json().catch(() => ({}))) as { message?: string };
        return { status: 'outdated', error: errorBody.message ?? OUTDATED_TERMS_MESSAGE };
      }

      if (response.status === 401) {
        setPendingTerms(null);
        setIsSignInAgainRequired(true);
        return { status: 'unauthorized' };
      }

      if (!response.ok) {
        return { status: 'server_error', error: SERVER_ERROR_MESSAGE };
      }

      const data = (await response.json()) as LoginResponse;
      await setStoredToken(tenant.id, data.token);
      setToken(data.token);
      setPendingTerms(null);
      return { status: 'accepted' };
    } catch {
      // Do not log the error: the request body holds the pending password.
      return { status: 'network_error', error: NETWORK_ERROR_MESSAGE };
    }
  };

  /** A second call while one runs gets the same promise, so one request goes out. */
  const acceptTerms = (version: string): Promise<AcceptTermsResult> => {
    if (acceptInFlight.current) {
      return acceptInFlight.current;
    }
    if (!pendingTerms) {
      return Promise.resolve({ status: 'unauthorized' });
    }
    const request = sendTermsAcceptance(pendingTerms, version).finally(() => {
      acceptInFlight.current = null;
    });
    acceptInFlight.current = request;
    return request;
  };

  const cancelTermsPending = useCallback(() => {
    setPendingTerms(null);
  }, []);

  const value: AuthContextType = {
    token,
    isAuthenticated: !!token,
    isLoading,
    login,
    signup,
    logout,
    handleUnauthorized,
    isTermsPending: pendingTerms !== null,
    pendingTermsVersion: pendingTerms?.currentTermsVersion ?? null,
    acceptTerms,
    cancelTermsPending,
    isSignInAgainRequired,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

async function readTermsRequiredBody(
  response: Response
): Promise<TermsAcceptanceRequiredDto | null> {
  const body = (await response.json().catch(() => null)) as TermsAcceptanceRequiredDto | null;
  if (body?.error !== TERMS_REQUIRED_ERROR || !body.current_terms_version) {
    return null;
  }
  return body;
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
