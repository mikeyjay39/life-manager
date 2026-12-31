import { fireEvent, render, screen } from '@testing-library/react-native';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import { IconButton } from './icon-button';

function renderIconButton() {
  const onPress = vi.fn();
  render(<IconButton icon="paperclip" label="Extract From File" onPress={onPress} />, {
    wrapper: ({ children }) => (
      <TenantThemeTestProvider theme={defaultResolvedTheme}>{children}</TenantThemeTestProvider>
    ),
  });
  return { onPress, button: screen.getByLabelText('Extract From File') };
}

describe('IconButton', () => {
  it('given no interaction, then it shows no tooltip', () => {
    renderIconButton();

    expect(screen.queryByText('Extract From File')).toBeNull();
  });

  it.each([
    ['hoverIn', 'hoverOut'],
    ['focus', 'blur'],
    ['longPress', 'pressOut'],
  ])('given %s, then the tooltip shows until %s', (start, end) => {
    const { button } = renderIconButton();

    fireEvent(button, start);
    expect(screen.getByText('Extract From File')).toBeTruthy();

    fireEvent(button, end);
    expect(screen.queryByText('Extract From File')).toBeNull();
  });

  it('given a press, then it calls onPress', () => {
    const { onPress, button } = renderIconButton();

    fireEvent.press(button);

    expect(onPress).toHaveBeenCalledOnce();
  });
});
