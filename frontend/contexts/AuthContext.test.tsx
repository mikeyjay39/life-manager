import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { AuthProvider, TERMS_PENDING_TIMEOUT_MS, useAuth } from '@/contexts/AuthContext';
import { apiFetch, resolveApiUrl, resetApiClientConfig, configureApiClient } from '@/lib/api/client';
import { clearStoredToken, getStoredToken, setStoredToken } from '@/lib/auth/storage';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import type { TenantModule } from '@/lib/tenant/types';

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    apiFetch: vi.fn(),
  };
});

vi.mock('@/lib/auth/storage', () => ({
  getStoredToken: vi.fn(),
  setStoredToken: vi.fn(),
  clearStoredToken: vi.fn(),
}));

const mockApiFetch = vi.mocked(apiFetch);
const mockGetStoredToken = vi.mocked(getStoredToken);
const mockSetStoredToken = vi.mocked(setStoredToken);
const mockClearStoredToken = vi.mocked(clearStoredToken);

const testTenant: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: { Home: () => null },
  hasTerms: false,
};

function LoginProbe() {
  const { login } = useAuth();

  React.useEffect(() => {
    void login('admin', 'password');
  }, [login]);

  return null;
}

function LogoutProbe() {
  const { logout } = useAuth();

  React.useEffect(() => {
    void logout();
  }, [logout]);

  return null;
}

describe('AuthContext login', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetApiClientConfig();
    configureApiClient({ apiV1Prefix: testTenant.apiV1Prefix });
    mockGetStoredToken.mockResolvedValue(null);
    mockSetStoredToken.mockResolvedValue(undefined);
    mockClearStoredToken.mockResolvedValue(undefined);
    mockApiFetch.mockResolvedValue(
      new Response(JSON.stringify({ token: 'jwt-token' }), { status: 200 })
    );
  });

  it('posts to the tenant-scoped login endpoint', async () => {
    render(
      <TenantTestProvider tenant={testTenant}>
        <AuthProvider>
          <LoginProbe />
        </AuthProvider>
      </TenantTestProvider>
    );

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalled();
    });

    expect(mockApiFetch).toHaveBeenCalledWith(
      '/auth/login',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'password' }),
      })
    );
    expect(resolveApiUrl('/auth/login')).toBe(
      'http://localhost:3000/lifemancloud/api/v1/auth/login'
    );
    expect(mockSetStoredToken).toHaveBeenCalledWith('lifemancloud', 'jwt-token');
  });

  it('clears the tenant-scoped stored token on logout', async () => {
    mockGetStoredToken.mockResolvedValue('existing-token');

    render(
      <TenantTestProvider tenant={testTenant}>
        <AuthProvider>
          <LogoutProbe />
        </AuthProvider>
      </TenantTestProvider>
    );

    await waitFor(() => {
      expect(mockClearStoredToken).toHaveBeenCalledWith('lifemancloud');
    });
  });
});

function SignupProbe({ acceptedTermsVersion }: { acceptedTermsVersion?: string }) {
  const { signup } = useAuth();

  React.useEffect(() => {
    void signup('user@example.com', 'password123', acceptedTermsVersion);
  }, [signup, acceptedTermsVersion]);

  return null;
}

function renderSignupProbe(acceptedTermsVersion?: string) {
  render(
    <TenantTestProvider tenant={testTenant}>
      <AuthProvider>
        <SignupProbe acceptedTermsVersion={acceptedTermsVersion} />
      </AuthProvider>
    </TenantTestProvider>
  );
}

function signupRequestBody(): Record<string, unknown> {
  const signupCall = mockApiFetch.mock.calls.find(([path]) => path === '/auth/signup');
  if (!signupCall) {
    throw new Error('No POST /auth/signup call');
  }
  return JSON.parse(String(signupCall[1]?.body)) as Record<string, unknown>;
}

describe('AuthContext signup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetApiClientConfig();
    configureApiClient({ apiV1Prefix: testTenant.apiV1Prefix });
    mockGetStoredToken.mockResolvedValue(null);
    // A new Response each call: the probe effect can run more than once.
    mockApiFetch.mockImplementation(async () =>
      new Response(JSON.stringify({ message: 'Check your email.' }), { status: 201 })
    );
  });

  it('given a terms version when signing up then sends accepted_terms_version', async () => {
    // When
    renderSignupProbe('2026-12-01');

    // Then
    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/auth/signup', expect.anything());
    });
    expect(signupRequestBody()).toEqual({
      email: 'user@example.com',
      password: 'password123',
      accepted_terms_version: '2026-12-01',
    });
  });

  it('given no terms version when signing up then sends no accepted_terms_version key', async () => {
    // When
    renderSignupProbe();

    // Then
    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith('/auth/signup', expect.anything());
    });
    expect(signupRequestBody()).not.toHaveProperty('accepted_terms_version');
  });
});

type AuthContextValue = ReturnType<typeof useAuth>;

const TERMS_OUTDATED_BODY = {
  error: 'terms_outdated',
  message: 'The Terms of Service changed. Read and accept the current version.',
};

const TERMS_TOKEN = 'terms-acceptance-token';

const TERMS_403_BODY = {
  error: 'terms_acceptance_required',
  message: 'Accept the current Terms of Service to continue.',
  current_terms_version: '2026-12-01',
  terms_token: TERMS_TOKEN,
};

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status });
}

function renderAuthCapture(): { current: () => AuthContextValue } {
  let latest: AuthContextValue | undefined;
  function Capture() {
    latest = useAuth();
    return null;
  }
  render(
    <TenantTestProvider tenant={testTenant}>
      <AuthProvider>
        <Capture />
      </AuthProvider>
    </TenantTestProvider>
  );
  return {
    current: () => {
      if (!latest) throw new Error('AuthProvider did not render');
      return latest;
    },
  };
}

async function loginWithTermsRequired(auth: { current: () => AuthContextValue }) {
  await waitFor(() => expect(auth.current().isLoading).toBe(false));
  mockApiFetch.mockResolvedValueOnce(jsonResponse(TERMS_403_BODY, 403));
  let result: Awaited<ReturnType<AuthContextValue['login']>> | undefined;
  await act(async () => {
    result = await auth.current().login('user@example.com', 'secret-password');
  });
  return result;
}

function acceptRequest(): RequestInit {
  const acceptCall = mockApiFetch.mock.calls.find(([path]) => path === '/auth/terms/accept');
  if (!acceptCall?.[1]) {
    throw new Error('No POST /auth/terms/accept call');
  }
  return acceptCall[1];
}

describe('AuthContext Terms gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    resetApiClientConfig();
    configureApiClient({ apiV1Prefix: testTenant.apiV1Prefix });
    mockGetStoredToken.mockResolvedValue(null);
    mockSetStoredToken.mockResolvedValue(undefined);
    mockClearStoredToken.mockResolvedValue(undefined);
  });

  it('given a 403 terms_acceptance_required when logging in then keeps pending state with no error', async () => {
    // Given
    const auth = renderAuthCapture();

    // When
    const result = await loginWithTermsRequired(auth);

    // Then
    expect(result).toEqual({ success: false, termsRequired: true });
    expect(auth.current().isTermsPending).toBe(true);
    expect(auth.current().isAuthenticated).toBe(false);
    expect(mockSetStoredToken).not.toHaveBeenCalled();
  });

  it('given another 403 when logging in then returns a server error and no pending state', async () => {
    // Given
    const auth = renderAuthCapture();
    await waitFor(() => expect(auth.current().isLoading).toBe(false));
    mockApiFetch.mockResolvedValueOnce(jsonResponse({ error: 'forbidden' }, 403));

    // When
    let result: Awaited<ReturnType<AuthContextValue['login']>> | undefined;
    await act(async () => {
      result = await auth.current().login('user@example.com', 'secret-password');
    });

    // Then
    expect(result).toEqual({ success: false, error: 'Server error. Please try again later.' });
    expect(auth.current().isTermsPending).toBe(false);
  });

  it('given a Terms 403 without terms_token when logging in then returns a server error and no pending state', async () => {
    // Given
    const auth = renderAuthCapture();
    await waitFor(() => expect(auth.current().isLoading).toBe(false));
    const { terms_token: _omitted, ...bodyWithoutToken } = TERMS_403_BODY;
    mockApiFetch.mockResolvedValueOnce(jsonResponse(bodyWithoutToken, 403));

    // When
    let result: Awaited<ReturnType<AuthContextValue['login']>> | undefined;
    await act(async () => {
      result = await auth.current().login('user@example.com', 'secret-password');
    });

    // Then
    expect(result).toEqual({ success: false, error: 'Server error. Please try again later.' });
    expect(auth.current().isTermsPending).toBe(false);
  });

  it('given pending state when accept returns 200 then stores the token and clears pending state', async () => {
    // Given
    const auth = renderAuthCapture();
    await loginWithTermsRequired(auth);
    mockApiFetch.mockResolvedValueOnce(jsonResponse({ token: 'accepted-jwt' }, 200));

    // When
    let result: Awaited<ReturnType<AuthContextValue['acceptTerms']>> | undefined;
    await act(async () => {
      result = await auth.current().acceptTerms('2026-12-01');
    });

    // Then
    expect(result).toEqual({ status: 'accepted' });
    const request = acceptRequest();
    expect(request.headers).toMatchObject({ Authorization: `Bearer ${TERMS_TOKEN}` });
    expect(JSON.parse(String(request.body))).toEqual({ version: '2026-12-01' });
    expect(mockSetStoredToken).toHaveBeenCalledWith('lifemancloud', 'accepted-jwt');
    expect(auth.current().isTermsPending).toBe(false);
    expect(auth.current().isAuthenticated).toBe(true);
  });

  it('given pending state when accept returns 400 terms_outdated then returns outdated and keeps pending state', async () => {
    // Given
    const auth = renderAuthCapture();
    await loginWithTermsRequired(auth);
    mockApiFetch.mockResolvedValueOnce(jsonResponse(TERMS_OUTDATED_BODY, 400));

    // When
    let result: Awaited<ReturnType<AuthContextValue['acceptTerms']>> | undefined;
    await act(async () => {
      result = await auth.current().acceptTerms('2026-12-01');
    });

    // Then
    expect(result).toEqual({ status: 'outdated', error: TERMS_OUTDATED_BODY.message });
    expect(auth.current().isTermsPending).toBe(true);
  });

  it.each([
    ['another error code', JSON.stringify({ error: 'validation_error', message: 'Bad.' })],
    ['a body that is not JSON', '<html></html>'],
    ['a null body', 'null'],
  ])(
    'given pending state when accept returns 400 with %s then returns server_error',
    async (_name, body) => {
      // Given
      const auth = renderAuthCapture();
      await loginWithTermsRequired(auth);
      mockApiFetch.mockResolvedValueOnce(new Response(body, { status: 400 }));

      // When
      let result: Awaited<ReturnType<AuthContextValue['acceptTerms']>> | undefined;
      await act(async () => {
        result = await auth.current().acceptTerms('2026-12-01');
      });

      // Then
      expect(result).toEqual({
        status: 'server_error',
        error: 'Server error. Please try again later.',
      });
      expect(auth.current().isTermsPending).toBe(true);
    }
  );

  it('given pending state when accept returns 401 then clears pending state and asks to sign in again', async () => {
    // Given
    const auth = renderAuthCapture();
    await loginWithTermsRequired(auth);
    mockApiFetch.mockResolvedValueOnce(jsonResponse({ error: 'unauthorized' }, 401));

    // When
    let result: Awaited<ReturnType<AuthContextValue['acceptTerms']>> | undefined;
    await act(async () => {
      result = await auth.current().acceptTerms('2026-12-01');
    });

    // Then
    expect(result).toEqual({ status: 'unauthorized' });
    expect(mockSetStoredToken).not.toHaveBeenCalled();
    expect(auth.current().isTermsPending).toBe(false);
    expect(auth.current().isSignInAgainRequired).toBe(true);
  });

  it('given sign in again is required when logging in again then clears the flag', async () => {
    // Given
    const auth = renderAuthCapture();
    await loginWithTermsRequired(auth);
    mockApiFetch.mockResolvedValueOnce(jsonResponse({ error: 'unauthorized' }, 401));
    await act(async () => {
      await auth.current().acceptTerms('2026-12-01');
    });
    mockApiFetch.mockResolvedValueOnce(jsonResponse({ token: 'jwt-token' }, 200));

    // When
    await act(async () => {
      await auth.current().login('user@example.com', 'secret-password');
    });

    // Then
    expect(auth.current().isSignInAgainRequired).toBe(false);
  });

  it('given pending state when accept throws then returns network_error and keeps pending state', async () => {
    // Given
    const auth = renderAuthCapture();
    await loginWithTermsRequired(auth);
    mockApiFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    // When
    let result: Awaited<ReturnType<AuthContextValue['acceptTerms']>> | undefined;
    await act(async () => {
      result = await auth.current().acceptTerms('2026-12-01');
    });

    // Then
    expect(result?.status).toBe('network_error');
    expect(auth.current().isTermsPending).toBe(true);
  });

  it('given pending state when another login returns 200 then clears pending state', async () => {
    // Given
    const auth = renderAuthCapture();
    await loginWithTermsRequired(auth);
    mockApiFetch.mockResolvedValueOnce(jsonResponse({ token: 'other-user-jwt' }, 200));

    // When
    await act(async () => {
      await auth.current().login('other@example.com', 'other-password');
    });

    // Then
    expect(auth.current().isTermsPending).toBe(false);
    expect(auth.current().isAuthenticated).toBe(true);
  });

  it('given pending state when another login returns 401 then clears pending state', async () => {
    // Given
    const auth = renderAuthCapture();
    await loginWithTermsRequired(auth);
    mockApiFetch.mockResolvedValueOnce(jsonResponse({ error: 'unauthorized' }, 401));

    // When
    await act(async () => {
      await auth.current().login('other@example.com', 'wrong-password');
    });

    // Then
    expect(auth.current().isTermsPending).toBe(false);
  });

  it('given pending state when cancelTermsPending runs then clears pending state', async () => {
    // Given
    const auth = renderAuthCapture();
    await loginWithTermsRequired(auth);

    // When
    act(() => {
      auth.current().cancelTermsPending();
    });

    // Then
    expect(auth.current().isTermsPending).toBe(false);
  });

  it('given pending state when logging out then clears pending state', async () => {
    // Given
    const auth = renderAuthCapture();
    await loginWithTermsRequired(auth);

    // When
    await act(async () => {
      await auth.current().logout();
    });

    // Then
    expect(auth.current().isTermsPending).toBe(false);
  });

  it('given pending state when the timeout passes then clears pending state', async () => {
    // Given
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const auth = renderAuthCapture();
    await loginWithTermsRequired(auth);

    // When
    act(() => {
      vi.advanceTimersByTime(TERMS_PENDING_TIMEOUT_MS);
    });

    // Then
    expect(auth.current().isTermsPending).toBe(false);
    vi.useRealTimers();
  });

  it('given pending state when acceptTerms is called twice at once then sends one request', async () => {
    // Given
    const auth = renderAuthCapture();
    await loginWithTermsRequired(auth);
    mockApiFetch.mockClear();
    mockApiFetch.mockResolvedValueOnce(jsonResponse({ token: 'accepted-jwt' }, 200));

    // When
    await act(async () => {
      await Promise.all([
        auth.current().acceptTerms('2026-12-01'),
        auth.current().acceptTerms('2026-12-01'),
      ]);
    });

    // Then
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
  });

  it('given no pending state when acceptTerms is called then sends no request', async () => {
    // Given
    const auth = renderAuthCapture();
    await waitFor(() => expect(auth.current().isLoading).toBe(false));
    mockApiFetch.mockClear();

    // When
    let result: Awaited<ReturnType<AuthContextValue['acceptTerms']>> | undefined;
    await act(async () => {
      result = await auth.current().acceptTerms('2026-12-01');
    });

    // Then
    expect(result).toEqual({ status: 'unauthorized' });
    expect(mockApiFetch).not.toHaveBeenCalled();
  });
});

describe('AuthContext signup errors', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetApiClientConfig();
    configureApiClient({ apiV1Prefix: testTenant.apiV1Prefix });
    mockGetStoredToken.mockResolvedValue(null);
  });

  async function signUpWithResponse(response: Response) {
    const auth = renderAuthCapture();
    await waitFor(() => expect(auth.current().isLoading).toBe(false));
    mockApiFetch.mockResolvedValueOnce(response);
    let result: Awaited<ReturnType<AuthContextValue['signup']>> | undefined;
    await act(async () => {
      result = await auth.current().signup('user@example.com', 'password123', '2026-12-01');
    });
    return result;
  }

  it('given 400 terms_outdated when signing up then returns termsOutdated', async () => {
    const result = await signUpWithResponse(jsonResponse(TERMS_OUTDATED_BODY, 400));

    expect(result).toEqual({
      success: false,
      error: TERMS_OUTDATED_BODY.message,
      termsOutdated: true,
    });
  });

  it('given 400 terms_outdated with no message when signing up then shows the fallback', async () => {
    const result = await signUpWithResponse(jsonResponse({ error: 'terms_outdated' }, 400));

    expect(result?.error).toBe(TERMS_OUTDATED_BODY.message);
  });

  it('given another 400 when signing up then does not set termsOutdated', async () => {
    const result = await signUpWithResponse(
      jsonResponse({ error: 'validation_error', message: 'Email is taken.' }, 400)
    );

    expect(result).toEqual({ success: false, error: 'Email is taken.' });
  });

  it('given a 400 body that is not JSON when signing up then returns a fallback error', async () => {
    const result = await signUpWithResponse(new Response('<html></html>', { status: 400 }));

    expect(result).toEqual({ success: false, error: 'Could not create account.' });
  });
});
