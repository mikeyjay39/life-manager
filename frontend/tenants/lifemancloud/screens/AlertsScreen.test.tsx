import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import { useAuth } from '@/contexts/AuthContext';
import { authenticatedFetch } from '@/lib/api/client';
import { formatDisplayDate } from '@/lib/format/display';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TenantModule } from '@/lib/tenant/types';
import { firedAlert, firedAlertsResponse } from '@/tenants/lifemancloud/alert-test-utils';
import {
  FiredAlertsProvider,
  useFiredAlerts,
} from '@/tenants/lifemancloud/fired-alerts-context';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import AlertsScreen from '@/tenants/lifemancloud/screens/AlertsScreen';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('expo-router', () => ({
  router: { push: vi.fn() },
  usePathname: vi.fn(() => '/alerts'),
}));
vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  authenticatedFetch: vi.fn(),
}));
vi.mock('@/components/ui/manager-scroll-view', () => ({
  ManagerScrollView: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <>
      <Text>{title}</Text>
      {children}
    </>
  ),
}));

const mockFetch = vi.mocked(authenticatedFetch);
const handleUnauthorized = vi.fn();
const EMPTY_TEXT =
  'No alerts. Turn on reminders on a document that has an expiry date.';
const NOW = new Date('2026-12-31T12:00:00.000Z');

const tenant: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: { Home: () => null, Alerts: AlertsScreen },
  hasTerms: true,
};

const passport = firedAlert();
const lease = firedAlert({
  alert_id: 'alert-2',
  document_id: 'doc-2',
  document_title: 'Lease',
  days_left: -5,
  lead_days: 7,
});

function Count() {
  return <Text testID="count">{useFiredAlerts().alerts.length}</Text>;
}

function renderScreen() {
  return render(
    <TenantTestProvider tenant={tenant}>
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <FiredAlertsProvider>
          <Count />
          <AlertsScreen />
        </FiredAlertsProvider>
      </TenantThemeTestProvider>
    </TenantTestProvider>
  );
}

/** Serves the alert list. A successful action removes its alert from the list. */
function serveAlerts(initial = [passport, lease]) {
  let alerts = initial;
  mockFetch.mockImplementation(async (path, options) => {
    if (options.method === 'POST') {
      alerts = alerts.filter((alert) => !path.includes(`/${alert.alert_id}/`));
      return new Response(null, { status: 204 });
    }
    return firedAlertsResponse(alerts);
  });
}

const count = () => screen.getByTestId('count').props.children;

describe('AlertsScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.mocked(useAuth).mockReturnValue({
      token: 'tok',
      handleUnauthorized,
    } as unknown as ReturnType<typeof useAuth>);
    serveAlerts();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('given fired alerts then each row shows the title, expiry date, and days left', async () => {
    renderScreen();
    expect(screen.getByLabelText('Loading alerts')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Passport')).toBeTruthy());
    expect(screen.getByText('Lease')).toBeTruthy();
    expect(screen.getAllByText(formatDisplayDate(passport.expire_date))).toHaveLength(2);
    expect(screen.getByText('Expires in 30 days')).toBeTruthy();
    expect(screen.getByText('Expired 5 days ago')).toBeTruthy();
    expect(screen.queryByText(EMPTY_TEXT)).toBeNull();
  });

  it('given no fired alerts then shows the empty state', async () => {
    serveAlerts([]);
    renderScreen();
    await waitFor(() => expect(screen.getByText(EMPTY_TEXT)).toBeTruthy());
  });

  it('given dismiss then the row leaves the list and the count drops by 1', async () => {
    renderScreen();
    await waitFor(() => expect(count()).toBe(2));
    fireEvent.press(screen.getByLabelText('Dismiss alert for Passport'));
    await waitFor(() => expect(screen.queryByText('Passport')).toBeNull());
    expect(count()).toBe(1);
    expect(screen.getByText('Alert dismissed.')).toBeTruthy();
    expect(mockFetch).toHaveBeenCalledWith(
      '/alerts/alert-1/lead-days/30/dismiss',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it.each([
    ['Snooze Passport until tomorrow', '2027-01-01T12:00:00.000Z'],
    ['Snooze Passport for 1 week', '2027-01-07T12:00:00.000Z'],
  ])('given "%s" then sends that time and removes the row', async (label, until) => {
    renderScreen();
    await waitFor(() => expect(count()).toBe(2));
    fireEvent.press(screen.getByLabelText(label));
    await waitFor(() => expect(screen.queryByText('Passport')).toBeNull());
    expect(mockFetch).toHaveBeenCalledWith(
      '/alerts/alert-1/lead-days/30/snooze',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ snoozed_until: until }),
      })
    );
  });

  it('given Open Document then opens the Document Manager with that Document', async () => {
    renderScreen();
    await waitFor(() => expect(count()).toBe(2));
    fireEvent.press(screen.getByLabelText('Open Document Lease'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(tabs)/documents',
      params: { documentId: 'doc-2' },
    });
  });

  it('given an action then loads the list again', async () => {
    renderScreen();
    await waitFor(() => expect(count()).toBe(2));
    fireEvent.press(screen.getByLabelText('Dismiss alert for Passport'));
    await waitFor(() =>
      expect(mockFetch.mock.calls.filter(([path]) => path === '/alerts')).toHaveLength(2)
    );
  });

  it('given a failed action then shows the error and keeps the row', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderScreen();
    await waitFor(() => expect(count()).toBe(2));
    mockFetch.mockImplementation(async () => new Response('{}', { status: 500 }));
    fireEvent.press(screen.getByLabelText('Dismiss alert for Passport'));
    await waitFor(() => expect(screen.getByText('Could not dismiss the alert.')).toBeTruthy());
    expect(screen.getByText('Passport')).toBeTruthy();
    expect(count()).toBe(2);
  });

  it('given Refresh fails then shows the error and keeps the old list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderScreen();
    await waitFor(() => expect(count()).toBe(2));
    mockFetch.mockImplementation(async () => new Response('{}', { status: 500 }));
    fireEvent.press(screen.getByLabelText('Refresh alerts'));
    await waitFor(() => expect(screen.getByText('Could not load alerts.')).toBeTruthy());
    expect(screen.getByText('Passport')).toBeTruthy();
  });

  it('given the first load fails then does not claim that there are no alerts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockFetch.mockImplementation(async () => new Response('{}', { status: 500 }));
    renderScreen();
    await waitFor(() => expect(screen.getByText('Could not load alerts.')).toBeTruthy());
    expect(screen.queryByText(EMPTY_TEXT)).toBeNull();
    expect(screen.queryByLabelText('Loading alerts')).toBeNull();
  });

  it('given a request that runs then disables the actions of that row only', async () => {
    renderScreen();
    await waitFor(() => expect(count()).toBe(2));
    mockFetch.mockImplementation(() => new Promise<Response>(() => {}));
    fireEvent.press(screen.getByLabelText('Dismiss alert for Passport'));
    expect(
      screen.getByLabelText('Snooze Passport for 1 week').props.accessibilityState
    ).toMatchObject({ disabled: true });
    expect(
      screen.getByLabelText('Dismiss alert for Lease').props.accessibilityState
    ).toMatchObject({ disabled: false });
  });
});
