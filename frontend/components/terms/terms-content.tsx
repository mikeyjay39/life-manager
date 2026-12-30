import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';
import type { TermsResponse } from '@/lib/api/types';

export const TERMS_DRAFT_BANNER_TEXT = 'Draft — owner review required before production';

/**
 * Tenant Terms text without a scroll container, so callers (the public /terms
 * page, a later accept screen) choose their own scroll and chrome.
 */
export function TermsContent({ terms }: { terms: TermsResponse }) {
  const palette = useColorPalette();

  const bannerStyle = useMemo(
    () => ({
      borderColor: palette.warning,
      backgroundColor: palette.surface,
    }),
    [palette.warning, palette.surface]
  );

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <ThemedText type="pageTitle">{terms.title}</ThemedText>
        <ThemedText type="meta">{`Version ${terms.version}`}</ThemedText>
        <ThemedText type="meta">{`Last updated ${terms.last_updated}`}</ThemedText>
      </View>

      {terms.draft ? (
        <View accessibilityRole="alert" style={[styles.draftBanner, bannerStyle]}>
          <ThemedText type="defaultSemiBold">{TERMS_DRAFT_BANNER_TEXT}</ThemedText>
        </View>
      ) : null}

      {terms.sections.map((section) => (
        <View key={section.heading} style={styles.section}>
          <ThemedText type="sectionTitle">{section.heading}</ThemedText>
          <ThemedText type="body">{section.body}</ThemedText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 20,
  },
  header: {
    gap: 4,
  },
  draftBanner: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  section: {
    gap: 6,
  },
});
