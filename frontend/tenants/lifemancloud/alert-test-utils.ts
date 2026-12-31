/** Test fixtures for the fired Alerts tests. */
import type { FiredAlertDto } from '@/lib/api/types';

export function firedAlert(overrides: Partial<FiredAlertDto> = {}): FiredAlertDto {
  return {
    alert_id: 'alert-1',
    document_id: 'doc-1',
    document_title: 'Passport',
    expire_date: '2027-01-30T00:00:00',
    days_left: 30,
    lead_days: 30,
    fired_at: '2026-12-31T00:00:00Z',
    ...overrides,
  };
}

export function firedAlertsResponse(alerts: FiredAlertDto[]): Response {
  return new Response(JSON.stringify(alerts), { status: 200 });
}
