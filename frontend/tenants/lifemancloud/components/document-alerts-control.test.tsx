import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { useAuth } from '@/contexts/AuthContext';
import { authenticatedFetch } from '@/lib/api/client';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';

import { DocumentAlertsControl } from './document-alerts-control';
import { alertsError, alertsResponse } from './document-alerts-test-utils';
import { useDocumentAlerts } from './use-document-alerts';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: vi.fn() }));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, authenticatedFetch: vi.fn() };
});

const mockFetch = vi.mocked(authenticatedFetch);
const auth = { token: 'jwt', handleUnauthorized: vi.fn() };
const onSuccess = vi.fn();
const onError = vi.fn();
const onDialogVisibleChange = vi.fn();
const SWITCH = 'Remind me before it expires';

function Harness({ expireDate }: { expireDate: string | null }) {
  const alerts = useDocumentAlerts({ documentId: 'doc-1', expireDate });
  return (
    <DocumentAlertsControl
      alerts={alerts}
      hasExpireDate={expireDate !== null}
      onSuccess={onSuccess}
      onError={onError}
      onDialogVisibleChange={onDialogVisibleChange}
    />
  );
}

function renderControl(expireDate: string | null = '2030-01-01T00:00:00') {
  return render(
    <TenantThemeTestProvider theme={defaultResolvedTheme}>
      <Harness expireDate={expireDate} />
    </TenantThemeTestProvider>
  );
}

async function renderWithLeadDays(leadDays: number[]) {
  mockFetch.mockResolvedValueOnce(alertsResponse(leadDays));
  renderControl();
  await waitFor(() => expect(isSwitchDisabled()).toBe(false));
}

function alertSwitch() {
  return screen.getByLabelText(SWITCH);
}

function isSwitchDisabled() {
  return Boolean(alertSwitch().props.disabled);
}

function isSwitchOn() {
  return Boolean(alertSwitch().props.value);
}

async function toggle(value: boolean) {
  await act(async () => {
    fireEvent(alertSwitch(), 'valueChange', value);
  });
}

async function press(label: string) {
  await act(async () => {
    fireEvent.press(screen.getByLabelText(label));
  });
}

async function addLeadDay(input: string) {
  fireEvent.changeText(screen.getByLabelText('Days before expiry'), input);
  await press('Add reminder');
}

function chipNames() {
  return screen
    .getAllByLabelText(/^Remove .* reminder$/)
    .map((chip) => chip.props.accessibilityLabel);
}

describe('DocumentAlertsControl', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(useAuth).mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);
  });

  it('given alerts off when switched on then the lead day chips of the API show', async () => {
    await renderWithLeadDays([]);
    mockFetch.mockResolvedValueOnce(alertsResponse([90, 60, 30, 7, 1]));

    await toggle(true);

    expect(isSwitchOn()).toBe(true);
    for (const label of ['90 days', '60 days', '30 days', '7 days', '1 day']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(onSuccess).toHaveBeenCalledWith('Reminders turned on.');
  });

  it('given no expiry date then the switch is disabled and a hint shows', () => {
    renderControl(null);

    expect(isSwitchDisabled()).toBe(true);
    expect(screen.getByText('Set an expiry date to turn on reminders.')).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('given 5 lead days when the 7-day chip is removed then 4 chips stay', async () => {
    await renderWithLeadDays([90, 60, 30, 7, 1]);
    mockFetch.mockResolvedValueOnce(alertsResponse([90, 60, 30, 1]));

    await press('Remove 7-day reminder');

    expect(screen.queryByText('7 days')).toBeNull();
    expect(chipNames()).toHaveLength(4);
    expect(mockFetch.mock.calls[1][0]).toBe('/documents/doc-1/alerts/lead-days/7');
    expect(mockFetch.mock.calls[1][1].method).toBe('DELETE');
  });

  it('given alerts on when lead day 45 is added then the chip shows in order', async () => {
    await renderWithLeadDays([90, 7]);
    mockFetch.mockResolvedValueOnce(alertsResponse([90, 45, 7]));

    await addLeadDay('45');

    expect(chipNames()).toEqual([
      'Remove 90-day reminder',
      'Remove 45-day reminder',
      'Remove 7-day reminder',
    ]);
    expect(screen.getByLabelText('Days before expiry').props.value).toBe('');
  });

  it.each(['', '-1', '3651', '4.5', 'abc'])(
    'given input %j when added then an error shows and no request goes out',
    async (input) => {
      await renderWithLeadDays([7]);

      await addLeadDay(input);

      expect(screen.getByText('Enter a whole number from 0 to 3650.')).toBeTruthy();
      expect(mockFetch).toHaveBeenCalledTimes(1);
    }
  );

  it('given one lead day when removed and canceled then the chip stays', async () => {
    await renderWithLeadDays([7]);

    await press('Remove 7-day reminder');
    expect(screen.getByText('Turn off reminders?')).toBeTruthy();
    expect(onDialogVisibleChange).toHaveBeenLastCalledWith(true);
    await press('Cancel');

    expect(screen.queryByText('Turn off reminders?')).toBeNull();
    expect(screen.getByText('7 days')).toBeTruthy();
    expect(isSwitchOn()).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(onDialogVisibleChange).toHaveBeenLastCalledWith(false);
  });

  it('given one lead day when removed and confirmed then alerts are off', async () => {
    await renderWithLeadDays([7]);
    mockFetch.mockResolvedValueOnce(alertsResponse([]));

    await press('Remove 7-day reminder');
    await press('Turn off');

    expect(isSwitchOn()).toBe(false);
    expect(screen.queryByText('7 days')).toBeNull();
  });

  it('given the API fails when switched on then an error shows and the switch stays off', async () => {
    await renderWithLeadDays([]);
    mockFetch.mockResolvedValueOnce(alertsError('Every lead time is past'));

    await toggle(true);

    expect(onError).toHaveBeenCalledWith('Every lead time is past');
    expect(isSwitchOn()).toBe(false);
  });

  it('given the API fails when a chip is removed then the chips stay', async () => {
    await renderWithLeadDays([7, 1]);
    mockFetch.mockResolvedValueOnce(new Response('boom', { status: 500 }));

    await press('Remove 7-day reminder');

    expect(onError).toHaveBeenCalledWith('Could not remove the reminder.');
    expect(chipNames()).toHaveLength(2);
    expect(isSwitchOn()).toBe(true);
  });

  it('given the load fails then an error and Retry show', async () => {
    mockFetch.mockResolvedValueOnce(new Response('boom', { status: 500 }));
    renderControl();
    await waitFor(() => expect(screen.getByText('Could not load reminders.')).toBeTruthy());
    expect(isSwitchDisabled()).toBe(true);

    mockFetch.mockResolvedValueOnce(alertsResponse([7]));
    await press('Retry loading reminders');

    await waitFor(() => expect(screen.getByText('7 days')).toBeTruthy());
  });
});
