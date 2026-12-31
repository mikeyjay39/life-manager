/** The largest lead day that the alerts API accepts. */
export const MAX_LEAD_DAYS = 3650;

/** Gives the lead day of a user input, or `null` when the API cannot accept it. */
export function parseLeadDayInput(input: string): number | null {
  const trimmed = input.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const leadDays = Number(trimmed);
  return leadDays <= MAX_LEAD_DAYS ? leadDays : null;
}

export function leadDayLabel(leadDays: number): string {
  if (leadDays === 0) {
    return 'On the expiry day';
  }
  return leadDays === 1 ? '1 day' : `${leadDays} days`;
}

export function removeLeadDayLabel(leadDays: number): string {
  return leadDays === 0 ? 'Remove expiry day reminder' : `Remove ${leadDays}-day reminder`;
}
