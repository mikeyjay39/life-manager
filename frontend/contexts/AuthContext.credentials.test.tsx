import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { apiFetch, configureApiClient, resetApiClientConfig } from '@/lib/api/client';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import type { TenantModule } from '@/lib/tenant/types';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';

/**
 * A login that waits for Terms keeps only the Terms token, never the password.
 * This file uses the real storage module, so every persistent store under it is a spy.
 */
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiFetch: vi.fn() };
});

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}));

const EMAIL = 'pending-user@example.com';
const PASSWORD = 'pending-secret-password';
const mockApiFetch = vi.mocked(apiFetch);

const testTenant: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: { Home: () => null },
  hasTerms: false,
};

function webStorageSpy() {
  return { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() };
}

function argumentsOf(mockFn: { mock: { calls: unknown[][] } }): string {
  return JSON.stringify(mockFn.mock.calls);
}

describe('AuthContext pending Terms login', () => {
  const localStorageSpy = webStorageSpy();
  const sessionStorageSpy = webStorageSpy();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('localStorage', localStorageSpy);
    vi.stubGlobal('sessionStorage', sessionStorageSpy);
    resetApiClientConfig();
    configureApiClient({ apiV1Prefix: testTenant.apiV1Prefix });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('given a Terms 403 and an accept when the flow ends then no accept request, store or console got the credentials', async () => {
    // Given
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined)
    );
    let auth: ReturnType<typeof useAuth> | undefined;
    function Capture() {
      auth = useAuth();
      return null;
    }
    render(
      <TenantTestProvider tenant={testTenant}>
        <AuthProvider>
          <Capture />
        </AuthProvider>
      </TenantTestProvider>
    );
    await waitFor(() => expect(auth?.isLoading).toBe(false));
    mockApiFetch
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'terms_acceptance_required',
            message: 'Accept the current Terms of Service to continue.',
            current_terms_version: '2026-12-01',
            terms_token: 'terms-acceptance-token',
          }),
          { status: 403 }
        )
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: 'accepted-jwt' }), { status: 200 }));

    // When
    await act(async () => {
      await auth?.login(EMAIL, PASSWORD);
    });
    await act(async () => {
      await auth?.acceptTerms('2026-12-01');
    });
    await act(async () => {
      await auth?.acceptTerms('2026-12-01');
    });

    // Then
    expect(auth?.isAuthenticated).toBe(true);
    const acceptCalls = mockApiFetch.mock.calls.filter(([path]) => path === '/auth/terms/accept');
    expect(acceptCalls).toHaveLength(2);
    const recorded = [
      JSON.stringify(acceptCalls),
      argumentsOf(vi.mocked(AsyncStorage.setItem)),
      argumentsOf(vi.mocked(SecureStore.setItemAsync)),
      argumentsOf(localStorageSpy.setItem),
      argumentsOf(sessionStorageSpy.setItem),
      ...consoleSpies.map(argumentsOf),
    ].join('\n');
    expect(recorded).toContain('accepted-jwt');
    expect(recorded).not.toContain(PASSWORD);
    expect(recorded).not.toContain(EMAIL);
  });
});
