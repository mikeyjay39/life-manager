import { useCallback, useEffect, useRef, useState } from 'react';

import { useAuth } from '@/contexts/AuthContext';

import {
  addAlertLeadDay,
  ALERTS_OFF,
  disableDocumentAlerts,
  enableDocumentAlerts,
  fetchDocumentAlerts,
  removeAlertLeadDay,
  type AlertSettings,
  type AlertsSession,
} from './document-alerts-api';

export type DocumentAlertsStatus = 'idle' | 'loading' | 'ready' | 'error';

/** Gives `null` on success, or the error message to show. */
type AlertsActionResult = Promise<string | null>;

export type DocumentAlerts = AlertSettings & {
  status: DocumentAlertsStatus;
  loadError: string | null;
  busy: boolean;
  enable: () => AlertsActionResult;
  disable: () => AlertsActionResult;
  addLeadDay: (leadDays: number) => AlertsActionResult;
  removeLeadDay: (leadDays: number) => AlertsActionResult;
  reload: () => void;
};

type AlertsState = AlertSettings & {
  /** The Document and expiry date that this state belongs to. */
  key: string | null;
  status: DocumentAlertsStatus;
  loadError: string | null;
  busy: boolean;
};

function initialState(key: string | null): AlertsState {
  return {
    ...ALERTS_OFF,
    key,
    status: key === null ? 'idle' : 'loading',
    loadError: null,
    busy: false,
  };
}

/**
 * Alerts of one Document. State changes only after the server confirms it.
 *
 * ```text
 * DocumentList -> useDocumentAlerts : documentId, expireDate
 * alt no Document or no expiry date
 *   useDocumentAlerts --> DocumentList : idle, off (no request)
 * else
 *   useDocumentAlerts -> API : GET /documents/{id}/alerts
 *   API --> useDocumentAlerts : DocumentAlertsDto
 *   useDocumentAlerts --> DocumentList : ready | error
 * end
 * Control -> useDocumentAlerts : enable | disable | addLeadDay | removeLeadDay
 * useDocumentAlerts -> API : PUT | DELETE
 * API --> useDocumentAlerts : response
 * alt Document or expiry date changed in the meantime
 *   useDocumentAlerts -> useDocumentAlerts : ignore the response
 * else success
 *   useDocumentAlerts -> useDocumentAlerts : apply the response
 * else failure
 *   useDocumentAlerts -> useDocumentAlerts : keep the old state
 * end
 * useDocumentAlerts --> Control : null | error message
 * ```
 */
export function useDocumentAlerts({
  documentId,
  expireDate,
}: {
  documentId: string | null;
  expireDate: string | null;
}): DocumentAlerts {
  const { token, handleUnauthorized } = useAuth();
  const key = token && documentId && expireDate ? `${documentId}|${expireDate}` : null;
  const [storedState, setState] = useState<AlertsState>(() => initialState(key));
  const [reloadCount, setReloadCount] = useState(0);
  const generationRef = useRef(0);
  // The effect runs after the render, so the stored state can belong to an old key.
  const state = storedState.key === key ? storedState : initialState(key);

  useEffect(() => {
    const generation = ++generationRef.current;
    setState(initialState(key));
    if (key === null || !token || !documentId) {
      return;
    }
    const session = { token, onUnauthorized: handleUnauthorized };
    void (async () => {
      try {
        const settings = await fetchDocumentAlerts(session, documentId);
        if (generation === generationRef.current) {
          setState({ ...initialState(key), ...settings, status: 'ready' });
        }
      } catch (error: unknown) {
        if (generation === generationRef.current) {
          const loadError = (error as Error).message;
          setState({ ...initialState(key), status: 'error', loadError });
        }
      }
    })();
  }, [key, token, documentId, handleUnauthorized, reloadCount]);

  const run = useCallback(
    async (
      request: (session: AlertsSession, id: string) => Promise<AlertSettings>
    ): AlertsActionResult => {
      if (!token || !documentId) {
        return 'Reminders are not available.';
      }
      const generation = generationRef.current;
      const update = (changes: Partial<AlertsState>) => {
        if (generation === generationRef.current) {
          setState((previous) => ({ ...previous, ...changes }));
        }
      };
      update({ busy: true });
      try {
        const session = { token, onUnauthorized: handleUnauthorized };
        update({ ...(await request(session, documentId)), busy: false });
        return null;
      } catch (error: unknown) {
        update({ busy: false });
        return (error as Error).message;
      }
    },
    [token, documentId, handleUnauthorized]
  );

  return {
    status: state.status,
    loadError: state.loadError,
    enabled: state.enabled,
    leadDays: state.leadDays,
    busy: state.busy,
    enable: () => run(enableDocumentAlerts),
    disable: () => run(disableDocumentAlerts),
    addLeadDay: (leadDays) => run((session, id) => addAlertLeadDay(session, id, leadDays)),
    removeLeadDay: (leadDays) => run((session, id) => removeAlertLeadDay(session, id, leadDays)),
    reload: () => setReloadCount((count) => count + 1),
  };
}
