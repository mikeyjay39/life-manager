import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import { AcceptTermsScreen } from '@/components/terms/accept-terms-screen';
import { useAuth, type AcceptTermsResult } from '@/contexts/AuthContext';
import { TermsProvider } from '@/contexts/TermsContext';
import { apiFetch } from '@/lib/api/client';
import { deferredResponse, serverTerms, termsResponse } from '@/lib/terms/terms-test-utils';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TenantModule } from '@/lib/tenant/types';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';

vi.mock('expo-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  router: { replace: vi.fn() },
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  apiFetch: vi.fn(),
}));

const OUTDATED_MESSAGE =
  'The Terms of Service changed. Read and accept the current version.';
const LOAD_ERROR = 'Could not load the Terms of Service. Please try again.';
const TERMS_VERSION = serverTerms('').version;

const tenantWithTerms: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: { Home: () => null },
  hasTerms: true,
};

const acceptTerms = vi.fn<(version: string) => Promise<AcceptTermsResult>>();
const cancelTermsPending = vi.fn();

function mockAuth(overrides: Partial<ReturnType<typeof useAuth>> = {}) {
  vi.mocked(useAuth).mockReturnValue({
    token: null,
    isAuthenticated: false,
    isLoading: false,
    login: vi.fn(),
    signup: vi.fn(),
    logout: vi.fn(),
    handleUnauthorized: vi.fn(),
    isTermsPending: true,
    acceptTerms,
    cancelTermsPending,
    isSignInAgainRequired: false,
    ...overrides,
  });
}

function renderAcceptTermsScreen() {
  return render(
    <TenantTestProvider tenant={tenantWithTerms}>
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <TermsProvider>
          <AcceptTermsScreen />
        </TermsProvider>
      </TenantThemeTestProvider>
    </TenantTestProvider>
  );
}

function respondWithTerms(title = 'Server Terms') {
  vi.mocked(apiFetch).mockImplementation(async () => termsResponse(title));
}

function respondWithLoadFailure() {
  vi.mocked(apiFetch).mockImplementation(async () => new Response('', { status: 500 }));
}

function acceptButton() {
  return screen.getByLabelText('Accept terms button');
}

function isDisabled(label: string): boolean {
  return Boolean(screen.getByLabelText(label).props.accessibilityState?.disabled);
}

/** Renders and waits until the Terms are on the screen. */
async function renderLoadedScreen() {
  const view = renderAcceptTermsScreen();
  await screen.findByText('Server Terms');
  return view;
}

function expectSignOutToWork() {
  fireEvent.press(screen.getByLabelText('Sign out button'));
  expect(cancelTermsPending).toHaveBeenCalled();
  expect(router.replace).toHaveBeenCalledWith('/login');
}

describe('AcceptTermsScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth();
    respondWithTerms();
  });

  it('given pending state then shows the server terms and the accept and sign out controls', async () => {
    await renderLoadedScreen();

    expect(screen.getByText('Server heading')).toBeTruthy();
    expect(isDisabled('Accept terms button')).toBe(false);
    expect(screen.getByLabelText('Sign out button')).toBeTruthy();
  });

  it('given no pending state then shows no accept control', () => {
    mockAuth({ isTermsPending: false });

    renderAcceptTermsScreen();

    expect(screen.queryByLabelText('Accept terms button')).toBeNull();
  });

  it('given the terms are loading then disables accept and lets the user sign out', () => {
    vi.mocked(apiFetch).mockReturnValue(deferredResponse().promise);
    renderAcceptTermsScreen();

    fireEvent.press(acceptButton());

    expect(screen.getByLabelText('Loading the Terms of Service')).toBeTruthy();
    expect(isDisabled('Accept terms button')).toBe(true);
    expect(acceptTerms).not.toHaveBeenCalled();
    expectSignOutToWork();
  });

  it('given a load failure then disables accept and lets the user sign out', async () => {
    respondWithLoadFailure();
    renderAcceptTermsScreen();

    expect(await screen.findByText(LOAD_ERROR)).toBeTruthy();
    expect(isDisabled('Accept terms button')).toBe(true);
    expectSignOutToWork();
  });

  it('given a load failure when pressing Retry then shows the terms and enables accept', async () => {
    respondWithLoadFailure();
    renderAcceptTermsScreen();
    await screen.findByText(LOAD_ERROR);
    respondWithTerms();

    fireEvent.press(screen.getByLabelText('Retry loading the Terms of Service'));

    expect(await screen.findByText('Server Terms')).toBeTruthy();
    expect(isDisabled('Accept terms button')).toBe(false);
  });

  it('given accept succeeds when pressing I accept then sends the loaded version and goes to the tabs', async () => {
    acceptTerms.mockResolvedValue({ status: 'accepted' });
    await renderLoadedScreen();

    fireEvent.press(acceptButton());

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)'));
    expect(acceptTerms).toHaveBeenCalledWith(TERMS_VERSION);
  });

  it('given an accept request runs when pressing I accept again then sends one request', async () => {
    acceptTerms.mockReturnValue(new Promise(() => {}));
    await renderLoadedScreen();

    fireEvent.press(acceptButton());
    fireEvent.press(acceptButton());

    expect(acceptTerms).toHaveBeenCalledTimes(1);
    expect(isDisabled('Sign out button')).toBe(true);
  });

  it('given accept returns outdated then shows the message and the newer text, and accepts the newer version', async () => {
    acceptTerms
      .mockResolvedValueOnce({ status: 'outdated', error: OUTDATED_MESSAGE })
      .mockResolvedValueOnce({ status: 'accepted' });
    await renderLoadedScreen();
    vi.mocked(apiFetch).mockImplementation(
      async () =>
        new Response(
          JSON.stringify({ ...serverTerms('Newer Terms'), version: '2027-02-01' }),
          { status: 200 }
        )
    );

    fireEvent.press(acceptButton());
    expect(await screen.findByText('Newer Terms')).toBeTruthy();
    expect(screen.getByText(OUTDATED_MESSAGE)).toBeTruthy();
    expect(cancelTermsPending).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    fireEvent.press(acceptButton());

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)'));
    expect(acceptTerms).toHaveBeenLastCalledWith('2027-02-01');
    expect(screen.queryByText(OUTDATED_MESSAGE)).toBeNull();
  });

  it('given accept returns outdated and the reload fails then shows the error and disables accept', async () => {
    acceptTerms.mockResolvedValue({ status: 'outdated', error: OUTDATED_MESSAGE });
    await renderLoadedScreen();
    respondWithLoadFailure();

    fireEvent.press(acceptButton());

    expect(await screen.findByText(LOAD_ERROR)).toBeTruthy();
    expect(screen.getByText(OUTDATED_MESSAGE)).toBeTruthy();
    expect(screen.queryByText('Server Terms')).toBeNull();
    expect(isDisabled('Accept terms button')).toBe(true);
    expect(isDisabled('Sign out button')).toBe(false);
  });

  it('given accept returns unauthorized when pressing I accept then goes to sign in', async () => {
    acceptTerms.mockResolvedValue({ status: 'unauthorized' });
    await renderLoadedScreen();

    fireEvent.press(acceptButton());

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login'));
  });

  it('given a network error when pressing I accept then shows the error and allows a retry', async () => {
    acceptTerms
      .mockResolvedValueOnce({ status: 'network_error', error: 'Could not connect.' })
      .mockResolvedValueOnce({ status: 'accepted' });
    await renderLoadedScreen();

    fireEvent.press(acceptButton());
    expect(await screen.findByText('Could not connect.')).toBeTruthy();
    fireEvent.press(acceptButton());

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)'));
    expect(acceptTerms).toHaveBeenCalledTimes(2);
    expect(cancelTermsPending).not.toHaveBeenCalled();
  });

  it('given pending state when pressing Sign out then clears pending state and goes to sign in', async () => {
    await renderLoadedScreen();

    expectSignOutToWork();
  });
});
