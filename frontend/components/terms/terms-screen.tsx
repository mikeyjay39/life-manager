import React from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Link, router } from 'expo-router';

import { TermsContent } from '@/components/terms/terms-content';
import { TermsLoadStatus } from '@/components/terms/terms-load-status';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { useTermsOnVisit } from '@/contexts/TermsContext';
import { useTenant } from '@/lib/tenant/TenantContext';

/** Matches the auth screens, but wider because Terms text is long. */
const TERMS_CONTENT_MAX_WIDTH = 720;

/**
 * Public Terms of Service page. Reachable logged in or logged out.
 * The text comes from the server (see TermsProvider for the load flow).
 * Back returns to the opener (login, signup, accept screen); a direct
 * visit with no history goes to sign in.
 */
export function TermsScreen() {
  const { tenant } = useTenant();
  const { state, reload } = useTermsOnVisit();

  if (!tenant.hasTerms) {
    return (
      <ThemedView style={styles.container}>
        <View style={[styles.content, styles.fallback]}>
          <ThemedText type="body">No terms for this tenant.</ThemedText>
          <Link href="/login" style={styles.link}>
            <ThemedText type="link">Back to sign in</ThemedText>
          </Link>
        </View>
      </ThemedView>
    );
  }

  const goBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace('/login');
  };

  return (
    <ThemedView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.content}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={goBack}
            style={styles.backButton}
          >
            <ThemedText type="link">Back</ThemedText>
          </Pressable>
          {state.status === 'loaded' ? (
            <TermsContent terms={state.terms} />
          ) : (
            <TermsLoadStatus state={state} onRetry={() => void reload()} />
          )}
          <Link href="/login" style={styles.link}>
            <ThemedText type="link">Back to sign in</ThemedText>
          </Link>
        </View>
      </ScrollView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingVertical: 32,
  },
  content: {
    paddingHorizontal: 24,
    width: '100%',
    maxWidth: TERMS_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  fallback: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  backButton: {
    alignSelf: 'flex-start',
    marginBottom: 16,
  },
  link: {
    marginTop: 24,
    alignSelf: 'center',
  },
});
