import { act, renderHook, waitFor } from '@testing-library/react-native';

import { useAuth } from '@/contexts/AuthContext';
import { authenticatedFetch } from '@/lib/api/client';

import { alertsError, alertsResponse } from './document-alerts-test-utils';
import { useDocumentAlerts } from './use-document-alerts';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: vi.fn() }));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, authenticatedFetch: vi.fn() };
});

const mockFetch = vi.mocked(authenticatedFetch);
const auth = { token: 'jwt', handleUnauthorized: vi.fn() };
const EXPIRES = '2030-01-01T00:00:00';

type Props = { documentId: string | null; expireDate: string | null };

function renderAlerts(initialProps: Props = { documentId: 'doc-1', expireDate: EXPIRES }) {
  return renderHook((props: Props) => useDocumentAlerts(props), { initialProps });
}

async function renderReady(leadDays: number[]) {
  mockFetch.mockResolvedValueOnce(alertsResponse(leadDays));
  const view = renderAlerts();
  await waitFor(() => expect(view.result.current.status).toBe('ready'));
  return view;
}

function calls() {
  return mockFetch.mock.calls.map(([path, options]) => `${options.method} ${path}`);
}

describe('useDocumentAlerts', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(useAuth).mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);
  });

  it('given no expiry date then it sends no request and alerts are off', () => {
    const { result } = renderAlerts({ documentId: 'doc-1', expireDate: null });

    expect(result.current).toMatchObject({ status: 'idle', enabled: false, leadDays: [] });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('given alerts off when enabled then it shows the lead days of the API', async () => {
    const { result } = await renderReady([]);
    mockFetch.mockResolvedValueOnce(alertsResponse([90, 60, 30, 7, 1]));

    await act(async () => {
      expect(await result.current.enable()).toBeNull();
    });

    expect(result.current).toMatchObject({ enabled: true, leadDays: [90, 60, 30, 7, 1] });
    expect(calls()[1]).toBe('PUT /documents/doc-1/alerts');
    expect(mockFetch.mock.calls[1][1].body).toBe('{}');
  });

  it('given alerts on when disabled then alerts are off', async () => {
    const { result } = await renderReady([7]);
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await act(async () => {
      await result.current.disable();
    });

    expect(result.current).toMatchObject({ enabled: false, leadDays: [] });
    expect(calls()[1]).toBe('DELETE /documents/doc-1/alerts');
  });

  it('given lead days when one is added or removed then it calls the lead day route', async () => {
    const { result } = await renderReady([7]);
    mockFetch.mockResolvedValueOnce(alertsResponse([45, 7]));
    await act(async () => {
      await result.current.addLeadDay(45);
    });
    mockFetch.mockResolvedValueOnce(alertsResponse([45]));
    await act(async () => {
      await result.current.removeLeadDay(7);
    });

    expect(result.current.leadDays).toEqual([45]);
    expect(calls().slice(1)).toEqual([
      'PUT /documents/doc-1/alerts/lead-days/45',
      'DELETE /documents/doc-1/alerts/lead-days/7',
    ]);
  });

  it('given the API fails when an action runs then it keeps the state and returns the message', async () => {
    const { result } = await renderReady([7, 1]);
    mockFetch.mockResolvedValueOnce(alertsError('The reminder date is past'));

    await act(async () => {
      expect(await result.current.addLeadDay(45)).toBe('The reminder date is past');
    });

    expect(result.current).toMatchObject({ enabled: true, leadDays: [7, 1], busy: false });
  });

  it('given a network failure when an action runs then it returns a general message', async () => {
    const { result } = await renderReady([7]);
    mockFetch.mockRejectedValueOnce(new Error('offline'));

    await act(async () => {
      expect(await result.current.disable()).toBe('Could not turn off reminders.');
    });

    expect(result.current.enabled).toBe(true);
  });

  it('given a failed load when reloaded then it shows the alerts', async () => {
    mockFetch.mockResolvedValueOnce(new Response('boom', { status: 500 }));
    const { result } = renderAlerts();
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.loadError).toBe('Could not load reminders.');

    mockFetch.mockResolvedValueOnce(alertsResponse([30]));
    act(() => result.current.reload());

    await waitFor(() => expect(result.current.leadDays).toEqual([30]));
  });

  it('given a response with a wrong shape then the load fails', async () => {
    mockFetch.mockResolvedValueOnce(new Response('[]', { status: 200 }));
    const { result } = renderAlerts();

    await waitFor(() => expect(result.current.status).toBe('error'));
  });

  it('given a new expiry date then it loads again', async () => {
    const { result, rerender } = await renderReady([7]);
    mockFetch.mockResolvedValueOnce(alertsResponse([30]));

    rerender({ documentId: 'doc-1', expireDate: '2031-01-01T00:00:00' });

    expect(result.current).toMatchObject({ status: 'loading', leadDays: [] });
    await waitFor(() => expect(result.current.leadDays).toEqual([30]));
  });

  it('given a stale response when it arrives late then it is ignored', async () => {
    let resolveFirst!: (response: Response) => void;
    mockFetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFirst = resolve;
      })
    );
    mockFetch.mockResolvedValueOnce(alertsResponse([30], 'doc-2'));
    const { result, rerender } = renderAlerts();

    rerender({ documentId: 'doc-2', expireDate: EXPIRES });
    await waitFor(() => expect(result.current.leadDays).toEqual([30]));
    await act(async () => {
      resolveFirst(alertsResponse([90]));
    });

    expect(result.current.leadDays).toEqual([30]);
  });
});
