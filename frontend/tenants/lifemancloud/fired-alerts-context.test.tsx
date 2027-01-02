import React from 'react';
import { AppState, Text } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { usePathname } from 'expo-router';

import { useAuth } from '@/contexts/AuthContext';
import { authenticatedFetch } from '@/lib/api/client';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import type { TenantModule } from '@/lib/tenant/types';
import { firedAlert, firedAlertsResponse } from '@/tenants/lifemancloud/alert-test-utils';
import {
  FiredAlertsProvider,
  useFiredAlerts,
} from '@/tenants/lifemancloud/fired-alerts-context';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('expo-router', () => ({ usePathname: vi.fn(() => '/') }));
vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  authenticatedFetch: vi.fn(),
}));

const mockUseAuth = vi.mocked(useAuth);
const mockUsePathname = vi.mocked(usePathname);
const mockFetch = vi.mocked(authenticatedFetch);
const handleUnauthorized = vi.fn();

function auth(token: string | null): ReturnType<typeof useAuth> {
  return { token, handleUnauthorized } as unknown as ReturnType<typeof useAuth>;
}

const tenant: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: { Home: () => null, Alerts: () => null },
  hasTerms: true,
};

const testTenant: TenantModule = {
  ...lifemancloudTenantMeta,
  id: 'test-tenant',
  screens: { Home: () => null },
  hasTerms: false,
};

let context: ReturnType<typeof useFiredAlerts>;

function Probe() {
  context = useFiredAlerts();
  return <Text testID="titles">{context.alerts.map((a) => a.document_title).join(',')}</Text>;
}

function tree(activeTenant: TenantModule = tenant) {
  return (
    <TenantTestProvider tenant={activeTenant}>
      <FiredAlertsProvider>
        <Probe />
      </FiredAlertsProvider>
    </TenantTestProvider>
  );
}

const titles = () => screen.getByTestId('titles').props.children;

describe('FiredAlertsProvider', () => {
  let onAppStateChange: (state: string) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    mockUsePathname.mockReturnValue('/');
    mockUseAuth.mockReturnValue(auth('tok'));
    mockFetch.mockImplementation(async () => firedAlertsResponse([firedAlert()]));
    vi.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      onAppStateChange = listener as (state: string) => void;
      return { remove: vi.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('given a session then loads the fired alerts', async () => {
    render(tree());
    await waitFor(() => expect(titles()).toBe('Passport'));
    expect(mockFetch).toHaveBeenCalledWith(
      '/alerts',
      expect.objectContaining({ method: 'GET', token: 'tok' })
    );
  });

  it('given the user opens a screen then refreshes the list', async () => {
    const view = render(tree());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    mockUsePathname.mockReturnValue('/alerts');
    view.rerender(tree());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  });

  it('given the app comes to the foreground then refreshes the list', async () => {
    render(tree());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    act(() => onAppStateChange('background'));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    act(() => onAppStateChange('active'));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  });

  it('given the API fails then sets the error and keeps the old list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(tree());
    await waitFor(() => expect(titles()).toBe('Passport'));
    mockFetch.mockResolvedValue(new Response('{}', { status: 500 }));
    await act(() => context.refresh());
    expect(context.status).toBe('error');
    expect(context.error).toBe('Could not load alerts.');
    expect(titles()).toBe('Passport');
  });

  it('given an older response arrives last then ignores it', async () => {
    let resolveFirst: (response: Response) => void = () => {};
    mockFetch.mockImplementationOnce(
      () => new Promise<Response>((resolve) => (resolveFirst = resolve))
    );
    render(tree());
    await act(() => context.refresh());
    await act(async () => resolveFirst(firedAlertsResponse([])));
    expect(titles()).toBe('Passport');
  });

  it('given the token goes away then clears the list', async () => {
    const view = render(tree());
    await waitFor(() => expect(titles()).toBe('Passport'));
    mockUseAuth.mockReturnValue(auth(null));
    view.rerender(tree());
    expect(titles()).toBe('');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('given another token then does not show the old list', async () => {
    const view = render(tree());
    await waitFor(() => expect(titles()).toBe('Passport'));
    mockFetch.mockImplementation(() => new Promise<Response>(() => {}));
    mockUseAuth.mockReturnValue(auth('other'));
    view.rerender(tree());
    expect(titles()).toBe('');
  });

  it('given the test-tenant then sends no request', async () => {
    render(tree(testTenant));
    await act(async () => onAppStateChange('active'));
    await act(() => context.refresh());
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
