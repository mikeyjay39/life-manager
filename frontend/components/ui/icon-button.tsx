import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';

const ICON_SIZE = 22;
const TOOLTIP_WIDTH = 160;

type IconButtonProps = {
  icon: React.ComponentProps<typeof IconSymbol>['name'];
  /** Accessible name and tooltip text. */
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
};

export function IconButton({ icon, label, onPress, disabled, loading }: IconButtonProps) {
  const palette = useColorPalette();
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const showTooltip = () => setTooltipVisible(true);
  const hideTooltip = () => setTooltipVisible(false);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        button: {
          paddingVertical: 10,
          paddingHorizontal: 12,
        },
        tooltipAnchor: {
          position: 'absolute',
          bottom: '100%',
          left: 0,
          width: TOOLTIP_WIDTH,
          alignItems: 'flex-start',
          marginBottom: 4,
          zIndex: 1,
        },
        tooltip: {
          paddingVertical: 4,
          paddingHorizontal: 8,
          borderRadius: 6,
          backgroundColor: palette.text,
        },
        tooltipText: {
          fontSize: 13,
          color: palette.background,
        },
      }),
    [palette]
  );

  return (
    <View>
      <Button
        variant="secondary"
        onPress={onPress}
        disabled={disabled}
        loading={loading}
        accessibilityLabel={label}
        style={styles.button}
        interactionProps={{
          onHoverIn: showTooltip,
          onHoverOut: hideTooltip,
          onFocus: showTooltip,
          onBlur: hideTooltip,
          onLongPress: showTooltip,
          onPressOut: hideTooltip,
        }}
      >
        <IconSymbol name={icon} size={ICON_SIZE} color={palette.text} />
      </Button>
      {tooltipVisible ? (
        <View style={styles.tooltipAnchor} pointerEvents="none">
          <View style={styles.tooltip}>
            <Text style={styles.tooltipText}>{label}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}
