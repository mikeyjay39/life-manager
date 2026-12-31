import type { PropsWithChildren } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useColorPalette } from '@/lib/tenant/TenantThemeContext';

/**
 * Keeps a screen below the system status bar. The native app draws edge to edge,
 * so without this space the sticky AppMenuBar goes under the status bar.
 */
export function StatusBarInset({ children }: PropsWithChildren) {
  const palette = useColorPalette();
  const insets = useSafeAreaInsets();

  return (
    <View
      testID="status-bar-inset"
      style={{ flex: 1, paddingTop: insets.top, backgroundColor: palette.surface }}>
      {children}
    </View>
  );
}
