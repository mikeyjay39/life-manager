import React from 'react';
import { StyleSheet } from 'react-native';
import { Link } from 'expo-router';

import { ThemedText } from '@/components/themed-text';
import { useTenant } from '@/lib/tenant/TenantContext';

/** Link to /terms on auth screens. Renders nothing for a tenant without Terms. */
export function TermsLink() {
  const { tenant } = useTenant();
  if (!tenant.hasTerms) return null;

  return (
    <Link href="/terms" style={styles.link} accessibilityLabel="Terms of Service link">
      <ThemedText type="link">Terms of Service</ThemedText>
    </Link>
  );
}

const styles = StyleSheet.create({
  link: {
    marginTop: 16,
    alignSelf: 'center',
  },
});
