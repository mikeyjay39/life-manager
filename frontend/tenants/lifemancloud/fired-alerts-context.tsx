import { usePathname } from 'expo-router';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import { useAuth } from '@/contexts/AuthContext';
import type { FiredAlertDto } from '@/lib/api/types';
import { useTenant } from '@/lib/tenant/TenantContext';
import {
  dismissFiredAlert,
  fetchFiredAlerts,
  snoozeFiredAlert,
  type AlertsSession,
} from '@/tenants/lifemancloud/components/document-alerts-api';

export type FiredAlertsStatus = 'idle' | 'loading' | 'ready' | 'error';

/** Gives `null` on success, or the error message to show. */
type AlertActionResult = Promise<string | null>;

export type FiredAlerts = {
  alerts: FiredAlertDto[];
  status: FiredAlertsStatus;
  /** Why the last refresh failed. The list then holds the older rows. */
  error: string | null;
  refresh: () => Promise<void>;
  dismiss: (alert: FiredAlertDto) => AlertActionResult;
  snooze: (alert: FiredAlertDto, until: Date) => AlertActionResult;
};

type FiredAlertsState = Pick<FiredAlerts, 'alerts' | 'status' | 'error'> & {
  /** The session that this list belongs to. */
  token: string | null;
};

/** One Alert has one row for each fired lead day. */
export function firedAlertKey(alert: FiredAlertDto): string {
  return `${alert.alert_id}:${alert.lead_days}`;
}

function initialState(token: string | null): FiredAlertsState {
  return { token, alerts: [], status: token ? 'loading' : 'idle', error: null };
}

/** The value without a provider, so that the menu and the screens work in isolation. */
const FiredAlertsContext = createContext<FiredAlerts>({
  alerts: [],
  status: 'idle',
  error: null,
  refresh: async () => {},
  dismiss: async () => null,
  snooze: async () => null,
});

/**
 * The fired Alerts of the user. The menu badge and the Alerts screen read this one list.
 *
 * ```text
 * sequenceDiagram
 *   participant Trigger as token | pathname | AppState active
 *   participant Provider as FiredAlertsProvider
 *   participant API
 *   participant Readers as AppMenuBar, AlertsScreen
 *   Trigger->>Provider: refresh
 *   alt no token or tenant without screens.Alerts
 *     Provider-->>Readers: empty list (no request)
 *   else
 *     Provider->>API: GET /alerts
 *     alt a newer request or action started
 *       Provider->>Provider: ignore the response
 *     else success
 *       Provider-->>Readers: new list
 *     else failure
 *       Provider-->>Readers: old list + error
 *     end
 *   end
 *   Readers->>Provider: dismiss | snooze
 *   Provider->>API: POST /alerts/{id}/lead-days/{n}/dismiss | snooze
 *   alt 204
 *     Provider-->>Readers: list without the row
 *   else failure
 *     Provider-->>Readers: error message
 *   end
 *   Provider->>API: GET /alerts
 * ```
 */
export function FiredAlertsProvider({ children }: { children: ReactNode }) {
  const { token, handleUnauthorized } = useAuth();
  const { tenant } = useTenant();
  const pathname = usePathname();
  const sessionToken = tenant.screens.Alerts ? token : null;
  const [storedState, setState] = useState<FiredAlertsState>(() => initialState(sessionToken));
  // The effect runs after the render, so the stored list can belong to an old session.
  const state = storedState.token === sessionToken ? storedState : initialState(sessionToken);
  const generationRef = useRef(0);
  const sessionTokenRef = useRef(sessionToken);
  sessionTokenRef.current = sessionToken;

  const refresh = useCallback(async () => {
    const generation = ++generationRef.current;
    if (!sessionToken) {
      setState(initialState(null));
      return;
    }
    try {
      const session = { token: sessionToken, onUnauthorized: handleUnauthorized };
      const alerts = await fetchFiredAlerts(session);
      if (generation === generationRef.current) {
        setState({ token: sessionToken, alerts, status: 'ready', error: null });
      }
    } catch (error: unknown) {
      if (generation !== generationRef.current) {
        return;
      }
      setState((previous) => ({
        ...(previous.token === sessionToken ? previous : initialState(sessionToken)),
        status: 'error',
        error: (error as Error).message,
      }));
    }
  }, [sessionToken, handleUnauthorized]);

  // A path change also covers the moment when the user opens a screen.
  useEffect(() => {
    void refresh();
  }, [refresh, pathname]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (appState) => {
      if (appState === 'active') {
        void refresh();
      }
    });
    return () => subscription.remove();
  }, [refresh]);

  const runAction = useCallback(
    async (
      alert: FiredAlertDto,
      request: (session: AlertsSession) => Promise<void>
    ): AlertActionResult => {
      if (!sessionToken) {
        return 'Alerts are not available.';
      }
      let failure: string | null = null;
      try {
        await request({ token: sessionToken, onUnauthorized: handleUnauthorized });
        const removed = firedAlertKey(alert);
        setState((previous) => ({
          ...previous,
          alerts: previous.alerts.filter((item) => firedAlertKey(item) !== removed),
        }));
      } catch (error: unknown) {
        failure = (error as Error).message;
      }
      // After a session change, a refresh for the old session would drop the new one.
      if (sessionTokenRef.current === sessionToken) {
        void refresh();
      }
      return failure;
    },
    [sessionToken, handleUnauthorized, refresh]
  );

  const value: FiredAlerts = {
    alerts: state.alerts,
    status: state.status,
    error: state.error,
    refresh,
    dismiss: (alert) =>
      runAction(alert, (session) => dismissFiredAlert(session, alert)),
    snooze: (alert, until) =>
      runAction(alert, (session) => snoozeFiredAlert(session, alert, until)),
  };

  return <FiredAlertsContext.Provider value={value}>{children}</FiredAlertsContext.Provider>;
}

export function useFiredAlerts(): FiredAlerts {
  return useContext(FiredAlertsContext);
}
