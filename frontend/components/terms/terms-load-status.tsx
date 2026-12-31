import React from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { ManagerFeedbackBanner } from '@/components/ui/manager-feedback';
import type { TermsState } from '@/contexts/TermsContext';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';

type TermsLoadStatusProps = {
  state: Exclude<TermsState, { status: 'loaded' }>;
  onRetry: () => void;
};

/** Shown in place of the Terms text while it is not available. */
export function TermsLoadStatus({ state, onRetry }: TermsLoadStatusProps) {
  const palette = useColorPalette();

  if (state.status === 'loading') {
    return (
      <ActivityIndicator
        size="large"
        color={palette.tint}
        accessibilityLabel="Loading the Terms of Service"
      />
    );
  }

  return (
    <View style={styles.error}>
      <ManagerFeedbackBanner tone="error" message={state.message} />
      <Button
        variant="outline"
        label="Retry"
        accessibilityLabel="Retry loading the Terms of Service"
        onPress={onRetry}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  error: {
    gap: 12,
  },
});
