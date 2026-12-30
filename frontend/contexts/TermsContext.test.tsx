import React from 'react';
import { Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { act, render, screen, waitFor } from '@testing-library/react-native';

import { TermsProvider, useTerms, useTermsOnVisit, type TermsLoader } from '@/contexts/TermsContext';
import { apiFetch } from '@/lib/api/client';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import type { TenantModule } from '@/lib/tenant/types';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import { testTenantMeta } from '@/tenants/test-tenant/meta';
import { deferredResponse, termsResponse } from '@/lib/terms/terms-test-utils';

vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  apiFetch: vi.fn(),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { setItem: vi.fn() },
}));

vi.mock('expo-secure-store', () => ({ setItemAsync: vi.fn() }));

const tenantWithTerms: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: { Home: () => null },
  hasTerms: true,
};

const tenantWithoutTerms: TenantModule = {
  ...testTenantMeta,
  screens: { Home: () => null },
  hasTerms: false,
};

let loader: TermsLoader;

function VisitProbe() {
  loader = useTermsOnVisit();
  const { state } = loader;
  return <Text>{state.status === 'loaded' ? state.terms.title : state.status}</Text>;
}

function tree(showScreen: boolean, tenant: TenantModule = tenantWithTerms) {
  return (
    <TenantTestProvider tenant={tenant}>
      <TermsProvider>{showScreen ? <VisitProbe /> : null}</TermsProvider>
    </TenantTestProvider>
  );
}

describe('TermsProvider', () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
  });

  it('shows loading and then the loaded terms', async () => {
    const request = deferredResponse();
    vi.mocked(apiFetch).mockReturnValue(request.promise);
    render(tree(true));

    expect(screen.getByText('loading')).toBeTruthy();
    await act(async () => request.resolve(termsResponse('First')));

    expect(screen.getByText('First')).toBeTruthy();
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it('writes no terms data to device storage', async () => {
    vi.mocked(apiFetch).mockResolvedValue(termsResponse('First'));
    render(tree(true));
    await waitFor(() => expect(screen.getByText('First')).toBeTruthy());

    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('shows an error and loads again on reload', async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce(new Response('', { status: 500 }))
      .mockResolvedValueOnce(termsResponse('Second'));
    render(tree(true));
    await waitFor(() => expect(screen.getByText('error')).toBeTruthy());

    await act(() => loader.reload());

    expect(screen.getByText('Second')).toBeTruthy();
  });

  it('ignores an older response that arrives last', async () => {
    const older = deferredResponse();
    const newer = deferredResponse();
    vi.mocked(apiFetch)
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);
    render(tree(true));
    act(() => {
      void loader.reload();
    });

    await act(async () => newer.resolve(termsResponse('Newer')));
    await act(async () => older.resolve(termsResponse('Older')));

    expect(screen.getByText('Newer')).toBeTruthy();
    expect(screen.queryByText('Older')).toBeNull();
  });

  it('does not fail when the screen unmounts during a load', async () => {
    const consoleError = vi.spyOn(console, 'error');
    const request = deferredResponse();
    vi.mocked(apiFetch).mockReturnValue(request.promise);
    const view = render(tree(true));

    view.rerender(tree(false));
    await act(async () => request.resolve(termsResponse('Late')));

    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('sends a new request on each mount and hides the earlier terms', async () => {
    const second = deferredResponse();
    vi.mocked(apiFetch)
      .mockResolvedValueOnce(termsResponse('First'))
      .mockReturnValueOnce(second.promise);
    const view = render(tree(true));
    await waitFor(() => expect(screen.getByText('First')).toBeTruthy());

    view.rerender(tree(false));
    view.rerender(tree(true));

    expect(screen.getByText('loading')).toBeTruthy();
    expect(screen.queryByText('First')).toBeNull();
    expect(apiFetch).toHaveBeenCalledTimes(2);
    await act(async () => second.resolve(termsResponse('Second')));
    expect(screen.getByText('Second')).toBeTruthy();
  });

  it('sends no request for a tenant without terms', async () => {
    render(tree(true, tenantWithoutTerms));

    await act(() => loader.reload());

    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('throws outside the provider', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    function Outside() {
      useTerms();
      return null;
    }

    expect(() => render(<Outside />)).toThrow('useTerms must be used within a TermsProvider');
    consoleError.mockRestore();
  });
});
