import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { Checkbox } from '@/components/ui/checkbox';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';

function renderCheckbox(props: Partial<React.ComponentProps<typeof Checkbox>> = {}) {
  const onChange = vi.fn();
  render(
    <TenantThemeTestProvider theme={defaultResolvedTheme}>
      <Checkbox
        checked={false}
        onChange={onChange}
        accessibilityLabel="Agree checkbox"
        {...props}
      >
        <Text>I agree</Text>
      </Checkbox>
    </TenantThemeTestProvider>
  );
  return { onChange };
}

describe('Checkbox', () => {
  it('given unchecked box when pressed then calls onChange with true', () => {
    // Given
    const { onChange } = renderCheckbox();

    // When
    fireEvent.press(screen.getByLabelText('Agree checkbox'));

    // Then
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('given checked box when pressed then calls onChange with false', () => {
    const { onChange } = renderCheckbox({ checked: true });

    fireEvent.press(screen.getByLabelText('Agree checkbox'));

    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('given checked box when rendered then exposes checkbox role and checked state', () => {
    renderCheckbox({ checked: true });

    const box = screen.getByRole('checkbox');
    expect(box.props.accessibilityLabel).toBe('Agree checkbox');
    expect(box.props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
  });

  it.each([true, false])(
    'given checked %s when rendered then sets aria-checked for web screen readers',
    (checked) => {
      // react-native-web 0.21 does not map accessibilityState.checked to aria-checked.
      renderCheckbox({ checked });

      expect(screen.getByRole('checkbox').props['aria-checked']).toBe(checked);
    }
  );

  it('given label children when rendered then shows the label', () => {
    renderCheckbox();

    expect(screen.getByText('I agree')).toBeTruthy();
  });

  it('given error when rendered then shows the error text', () => {
    renderCheckbox({ error: 'You must agree.' });

    expect(screen.getByText('You must agree.')).toBeTruthy();
  });

  it('given disabled box when rendered then exposes disabled state', () => {
    renderCheckbox({ disabled: true });

    expect(screen.getByLabelText('Agree checkbox')).toBeDisabled();
  });
});
