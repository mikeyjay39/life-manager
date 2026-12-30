import React, { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Link, router } from 'expo-router';

import { TermsContent } from '@/components/terms/terms-content';
import { TermsLoadStatus } from '@/components/terms/terms-load-status';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Button } from '@/components/ui/button';
import { ManagerFeedbackBanner } from '@/components/ui/manager-feedback';
import { useAuth } from '@/contexts/AuthContext';
import { useTermsOnVisit } from '@/contexts/TermsContext';
import { useTenant } from '@/lib/tenant/TenantContext';

/** Same width as the Terms page, because the Terms text is long. */
const TERMS_CONTENT_MAX_WIDTH = 720;

/**
 * Accept the current Terms after a login 403. The root layout guard sends the
 * user to /login when no login waits for acceptance (reload, timeout).
 *
 * ```
 * [Activity]
 * mount -> useTermsOnVisit -> GET /auth/terms
 *   loading / error (Retry) -> "I accept" disabled
 *   loaded -> show the text, "I accept" enabled
 * User -> "I accept" -> AuthContext.acceptTerms(loaded version)
 * alt accepted       -> /(tabs)
 * alt outdated       -> show the notice, GET /auth/terms again, ask again
 * alt other error    -> show message, keep pending, allow retry
 * alt unauthorized   -> (context cleared pending, set sign-in-again) -> /login
 * User -> "Sign out" (any load state) -> cancelTermsPending -> /login
 * ```
 */
export function AcceptTermsScreen() {
  const { tenant } = useTenant();
  const { isTermsPending, acceptTerms, cancelTermsPending } = useAuth();
  const { state, reload } = useTermsOnVisit();
  const [error, setError] = useState<string | null>(null);
  // Above the text, not near the button: the user must read the new text again.
  const [outdatedNotice, setOutdatedNotice] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  if (!tenant.hasTerms || !isTermsPending) {
    return <ThemedView style={styles.container} />;
  }

  const canAccept = state.status === 'loaded' && !isBusy;

  const handleAccept = async () => {
    if (!canAccept) return;
    setIsBusy(true);
    setError(null);
    setOutdatedNotice(null);
    const result = await acceptTerms(state.terms.version);
    switch (result.status) {
      case 'accepted':
        router.replace('/(tabs)');
        return;
      case 'unauthorized':
        router.replace('/login');
        return;
      case 'outdated':
        setOutdatedNotice(result.error);
        setIsBusy(false);
        void reload();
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
          {outdatedNotice ? (
            <ManagerFeedbackBanner
              tone="error"
              message={outdatedNotice}
              style={styles.notice}
            />
          ) : null}
          {state.status === 'loaded' ? (
            <TermsContent terms={state.terms} />
          ) : (
            <TermsLoadStatus state={state} onRetry={reload} />
          )}
          <Link href="/terms" style={styles.link} accessibilityLabel="Terms of Service link">
            <ThemedText type="link">Open the full Terms of Service page</ThemedText>
          </Link>
          {error ? (
            <ManagerFeedbackBanner tone="error" message={error} style={styles.feedback} />
          ) : null}
          <Button
            label="I accept"
            onPress={() => void handleAccept()}
            disabled={!canAccept}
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
  notice: {
    marginBottom: 16,
  },
  feedback: {
    marginTop: 24,
  },
  button: {
    marginTop: 16,
  },
});
