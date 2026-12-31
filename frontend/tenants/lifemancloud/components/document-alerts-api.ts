import { authenticatedFetch } from '@/lib/api/client';
import type {
  DocumentAlertsDto,
  FiredAlertDto,
  SnoozeAlertCommand,
} from '@/lib/api/types';

export type AlertsSession = {
  token: string;
  onUnauthorized: () => void | Promise<void>;
};

export type AlertSettings = {
  enabled: boolean;
  /** From the largest to the smallest, as the API sends them. */
  leadDays: number[];
};

export const ALERTS_OFF: AlertSettings = { enabled: false, leadDays: [] };

// Each function rejects with an Error whose message is safe to show to the user.

export async function fetchDocumentAlerts(
  session: AlertsSession,
  documentId: string
): Promise<AlertSettings> {
  const failure = 'Could not load reminders.';
  const response = await send(session, alertsPath(documentId), { method: 'GET' }, failure);
  return readAlertSettings(response, failure);
}

export async function enableDocumentAlerts(
  session: AlertsSession,
  documentId: string
): Promise<AlertSettings> {
  const failure = 'Could not turn on reminders.';
  // authenticatedFetch sends a JSON content type, and the API refuses an empty body with it.
  const init = { method: 'PUT', body: '{}' };
  const response = await send(session, alertsPath(documentId), init, failure);
  return readAlertSettings(response, failure);
}

export async function disableDocumentAlerts(
  session: AlertsSession,
  documentId: string
): Promise<AlertSettings> {
  const failure = 'Could not turn off reminders.';
  await send(session, alertsPath(documentId), { method: 'DELETE' }, failure);
  return ALERTS_OFF;
}

export async function addAlertLeadDay(
  session: AlertsSession,
  documentId: string,
  leadDays: number
): Promise<AlertSettings> {
  const failure = 'Could not add the reminder.';
  const path = leadDayPath(documentId, leadDays);
  const response = await send(session, path, { method: 'PUT' }, failure);
  return readAlertSettings(response, failure);
}

export async function removeAlertLeadDay(
  session: AlertsSession,
  documentId: string,
  leadDays: number
): Promise<AlertSettings> {
  const failure = 'Could not remove the reminder.';
  const path = leadDayPath(documentId, leadDays);
  const response = await send(session, path, { method: 'DELETE' }, failure);
  return readAlertSettings(response, failure);
}

export async function fetchFiredAlerts(session: AlertsSession): Promise<FiredAlertDto[]> {
  const failure = 'Could not load alerts.';
  const response = await send(session, '/alerts', { method: 'GET' }, failure);
  const body = await readJson(response, failure);
  if (!Array.isArray(body)) {
    console.error('Unexpected alerts response', body);
    throw new Error(failure);
  }
  return body as FiredAlertDto[];
}

export async function dismissFiredAlert(
  session: AlertsSession,
  alert: FiredAlertDto
): Promise<void> {
  const path = `${firedAlertPath(alert)}/dismiss`;
  await send(session, path, { method: 'POST' }, 'Could not dismiss the alert.');
}

export async function snoozeFiredAlert(
  session: AlertsSession,
  alert: FiredAlertDto,
  until: Date
): Promise<void> {
  const command: SnoozeAlertCommand = { snoozed_until: until.toISOString() };
  const init = { method: 'POST', body: JSON.stringify(command) };
  await send(session, `${firedAlertPath(alert)}/snooze`, init, 'Could not snooze the alert.');
}

function firedAlertPath(alert: FiredAlertDto): string {
  return `/alerts/${alert.alert_id}/lead-days/${alert.lead_days}`;
}

function alertsPath(documentId: string): string {
  return `/documents/${documentId}/alerts`;
}

function leadDayPath(documentId: string, leadDays: number): string {
  return `${alertsPath(documentId)}/lead-days/${leadDays}`;
}

async function send(
  session: AlertsSession,
  path: string,
  init: { method: string; body?: string },
  failure: string
): Promise<Response> {
  let response: Response;
  try {
    response = await authenticatedFetch(path, { ...init, ...session });
  } catch (error: unknown) {
    console.error(error);
    throw new Error(failure);
  }
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, failure));
  }
  return response;
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown } | null;
    return typeof body?.message === 'string' && body.message ? body.message : fallback;
  } catch (error: unknown) {
    console.error(error);
    return fallback;
  }
}

async function readJson(response: Response, failure: string): Promise<unknown> {
  try {
    return await response.json();
  } catch (error: unknown) {
    console.error(error);
    throw new Error(failure);
  }
}

async function readAlertSettings(response: Response, failure: string): Promise<AlertSettings> {
  const body = await readJson(response, failure);
  if (!isDocumentAlertsDto(body)) {
    console.error('Unexpected document alerts response', body);
    throw new Error(failure);
  }
  return { enabled: body.enabled, leadDays: body.lead_days.map((item) => item.lead_days) };
}

function isDocumentAlertsDto(body: unknown): body is DocumentAlertsDto {
  const dto = body as Partial<DocumentAlertsDto> | null;
  return (
    typeof dto?.enabled === 'boolean' &&
    Array.isArray(dto.lead_days) &&
    dto.lead_days.every((item) => typeof item?.lead_days === 'number')
  );
}
