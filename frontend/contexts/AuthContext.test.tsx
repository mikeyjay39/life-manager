import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { apiFetch, resolveApiUrl, resetApiClientConfig, configureApiClient } from '@/lib/api/client';
import { clearStoredToken, getStoredToken, setStoredToken } from '@/lib/auth/storage';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { lifeManagerTenantMeta } from '@/tenants/life-manager/meta';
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
  ...lifeManagerTenantMeta,
  screens: { Home: () => null },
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
      'http://localhost:3000/life-manager/api/v1/auth/login'
    );
    expect(mockSetStoredToken).toHaveBeenCalledWith('life-manager', 'jwt-token');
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
      expect(mockClearStoredToken).toHaveBeenCalledWith('life-manager');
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
