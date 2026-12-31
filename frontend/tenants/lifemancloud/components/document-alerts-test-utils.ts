/** Test fixtures for the Document alerts tests. */
export function alertsResponse(leadDays: number[], documentId = 'doc-1'): Response {
  return new Response(
    JSON.stringify({
      document_id: documentId,
      enabled: leadDays.length > 0,
      lead_days: leadDays.map((lead_days) => ({
        lead_days,
        fired_at: null,
        dismissed_at: null,
        snoozed_until: null,
      })),
    }),
    { status: 200 }
  );
}

export function alertsError(message: string, status = 400): Response {
  return new Response(JSON.stringify({ error: 'validation', message }), { status });
}
