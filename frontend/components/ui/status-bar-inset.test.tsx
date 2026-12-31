import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import { StatusBarInset } from './status-bar-inset';

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: vi.fn(),
}));

describe('StatusBarInset', () => {
  it('given a status bar, then the content starts below it', () => {
    vi.mocked(useSafeAreaInsets).mockReturnValue({ top: 32, bottom: 0, left: 0, right: 0 });

    render(
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <StatusBarInset>
          <Text>menu</Text>
        </StatusBarInset>
      </TenantThemeTestProvider>
    );

    expect(screen.getByTestId('status-bar-inset')).toHaveStyle({ paddingTop: 32 });
    expect(screen.getByText('menu')).toBeTruthy();
  });
});
