import { leadDayLabel, parseLeadDayInput, removeLeadDayLabel } from './document-alerts-utils';

describe('parseLeadDayInput', () => {
  it.each([
    ['0', 0],
    ['45', 45],
    [' 3650 ', 3650],
  ])('given %j when parsed then it gives %d', (input, expected) => {
    expect(parseLeadDayInput(input)).toBe(expected);
  });

  it.each(['', ' ', '-1', '3651', '4.5', '1e3', '0x10', 'abc'])(
    'given %j when parsed then it gives null',
    (input) => {
      expect(parseLeadDayInput(input)).toBeNull();
    }
  );
});

describe('lead day labels', () => {
  it('given lead days when labeled then the text names the unit', () => {
    expect(leadDayLabel(90)).toBe('90 days');
    expect(leadDayLabel(1)).toBe('1 day');
    expect(leadDayLabel(0)).toBe('On the expiry day');
  });

  it('given lead days when labeled for removal then the name is unique', () => {
    expect(removeLeadDayLabel(7)).toBe('Remove 7-day reminder');
    expect(removeLeadDayLabel(0)).toBe('Remove expiry day reminder');
  });
});
