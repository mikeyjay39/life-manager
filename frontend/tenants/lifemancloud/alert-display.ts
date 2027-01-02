const MAX_BADGE_COUNT = 99;

export function formatBadgeCount(count: number): string {
  return count > MAX_BADGE_COUNT ? `${MAX_BADGE_COUNT}+` : `${count}`;
}

/** `daysLeft` is negative after the expiry date. */
export function formatDaysLeft(daysLeft: number): string {
  if (daysLeft === 0) {
    return 'Expires today';
  }
  const days = Math.abs(daysLeft);
  const unit = days === 1 ? 'day' : 'days';
  return daysLeft > 0 ? `Expires in ${days} ${unit}` : `Expired ${days} ${unit} ago`;
}
