import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { webFocusRingStyle } from '@/components/ui/web-focus-ring';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';

const BOX_SIZE = 22;

export type CheckboxProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  accessibilityLabel: string;
  /** Visible label. It sits next to the box, so a link in it does not toggle the box. */
  children?: React.ReactNode;
  error?: string;
  disabled?: boolean;
};

export function Checkbox({
  checked,
  onChange,
  accessibilityLabel,
  children,
  error,
  disabled = false,
}: CheckboxProps) {
  const palette = useColorPalette();
  const borderColor = error ? palette.danger : checked ? palette.tint : palette.border;

  const webCursorStyle: ViewStyle | null =
    Platform.OS === 'web' ? ({ cursor: disabled ? 'default' : 'pointer' } as ViewStyle) : null;

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <Pressable
          onPress={() => onChange(!checked)}
          disabled={disabled}
          accessibilityRole="checkbox"
          accessibilityLabel={accessibilityLabel}
          accessibilityState={{ checked, disabled }}
          // react-native-web 0.21 drops accessibilityState.checked; web screen readers need aria-checked.
          aria-checked={checked}
          hitSlop={8}
          style={({ focused }) => [
            styles.box,
            {
              borderColor,
              backgroundColor: checked ? palette.tint : palette.background,
              opacity: disabled ? 0.6 : 1,
            },
            webCursorStyle,
            webFocusRingStyle(focused, palette.tint),
          ]}
        >
          {checked ? (
            <Text style={[styles.checkMark, { color: palette.onTint }]}>✓</Text>
          ) : null}
        </Pressable>
        <View style={styles.label}>{children}</View>
      </View>
      {error ? (
        <ThemedText style={[styles.errorText, { color: palette.danger }]}>{error}</ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: 16,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  box: {
    width: BOX_SIZE,
    height: BOX_SIZE,
    borderWidth: 2,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  checkMark: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 16,
  },
  label: {
    flex: 1,
  },
  errorText: {
    fontSize: 14,
    marginTop: 6,
  },
});
