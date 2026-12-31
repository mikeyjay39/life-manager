import { formatBadgeCount, formatDaysLeft } from '@/tenants/lifemancloud/alert-display';

describe('formatDaysLeft', () => {
  it.each([
    [30, 'Expires in 30 days'],
    [1, 'Expires in 1 day'],
    [0, 'Expires today'],
    [-1, 'Expired 1 day ago'],
    [-5, 'Expired 5 days ago'],
  ])('given %i days left then shows "%s"', (daysLeft, text) => {
    expect(formatDaysLeft(daysLeft)).toBe(text);
  });
});

describe('formatBadgeCount', () => {
  it.each([
    [1, '1'],
    [99, '99'],
    [100, '99+'],
    [250, '99+'],
  ])('given %i alerts then shows "%s"', (count, text) => {
    expect(formatBadgeCount(count)).toBe(text);
  });
});
