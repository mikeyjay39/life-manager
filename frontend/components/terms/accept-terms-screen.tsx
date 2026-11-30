import React, { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Link, router } from 'expo-router';

import { TermsContent } from '@/components/terms/terms-content';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Button } from '@/components/ui/button';
import { ManagerFeedbackBanner } from '@/components/ui/manager-feedback';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/lib/tenant/TenantContext';

/** Same width as the Terms page, because the Terms text is long. */
const TERMS_CONTENT_MAX_WIDTH = 720;

const VERSION_CHANGED_MESSAGE =
  'The Terms of Service changed. Reload the page and accept the current version.';

/**
 * Accept the current Terms after a login 403. The root layout guard sends the
 * user to /login when no login waits for acceptance (reload, timeout).
 *
 * ```
 * User -> "I accept" -> AuthContext.acceptTerms(tenant version)
 * alt accepted        -> /(tabs)
 * alt outdated/error  -> show message, keep pending, allow retry
 * alt unauthorized    -> /login?reason=signin-again -> cancelTermsPending
 * User -> "Sign out"  -> cancelTermsPending -> /login
 * ```
 */
export function AcceptTermsScreen() {
  const { tenant } = useTenant();
  const { isTermsPending, pendingTermsVersion, acceptTerms, cancelTermsPending } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const terms = tenant.terms;

  if (!terms || !isTermsPending) {
    return <ThemedView style={styles.container} />;
  }

  const isVersionChanged = terms.version !== pendingTermsVersion;
  const shownError = isVersionChanged ? VERSION_CHANGED_MESSAGE : error;

  const handleAccept = async () => {
    if (isBusy || isVersionChanged) return;
    setIsBusy(true);
    setError(null);
    const result = await acceptTerms(terms.version);
    switch (result.status) {
      case 'accepted':
        router.replace('/(tabs)');
        return;
      case 'unauthorized':
        // Navigate first: the route guard sends a non-pending user to /login
        // with no notice, so clear the credentials after this replace.
        router.replace('/login?reason=signin-again');
        cancelTermsPending();
        return;
      default:
        setError(result.error);
        setIsBusy(false);
    }
  };

  const handleSignOut = () => {
    cancelTermsPending();
    router.replace('/login');
  };

  return (
    <ThemedView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.content}>
          <ThemedText type="subtitle" style={styles.intro}>
            Accept the current Terms of Service to continue.
          </ThemedText>
          <TermsContent terms={terms} />
          <Link href="/terms" style={styles.link} accessibilityLabel="Terms of Service link">
            <ThemedText type="link">Open the full Terms of Service page</ThemedText>
          </Link>
          {shownError ? (
            <ManagerFeedbackBanner tone="error" message={shownError} style={styles.feedback} />
          ) : null}
          <Button
            label="I accept"
            onPress={() => void handleAccept()}
            disabled={isBusy || isVersionChanged}
            loading={isBusy}
            accessibilityLabel="Accept terms button"
            accessibilityHint="Accept the Terms of Service and sign in"
            style={styles.button}
          />
          <Button
            label="Sign out"
            variant="outline"
            onPress={handleSignOut}
            disabled={isBusy}
            accessibilityLabel="Sign out button"
            accessibilityHint="Go back to sign in without accepting"
            style={styles.button}
          />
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
  intro: {
    marginBottom: 16,
  },
  link: {
    marginTop: 24,
    alignSelf: 'center',
  },
  feedback: {
    marginTop: 24,
  },
  button: {
    marginTop: 16,
  },
});
