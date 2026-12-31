import React from 'react';
import { Image, StyleSheet, KeyboardAvoidingView, Platform, View } from 'react-native';
import { Link, router } from 'expo-router';

import { SignupForm } from '@/components/auth/signup-form';
import { TermsLink } from '@/components/terms/terms-link';
import { ThemedView } from '@/components/themed-view';
import { ThemedText } from '@/components/themed-text';
import { useAuth } from '@/contexts/AuthContext';
import { useTermsOnVisit } from '@/contexts/TermsContext';
import { useTenant } from '@/lib/tenant/TenantContext';
import { useTenantBranding } from '@/lib/tenant/TenantThemeContext';

const CHECK_EMAIL_FALLBACK =
  'Account created. Check your email to verify your account before you sign in.';

/**
 * Signup flow:
 *   mount -> useTermsOnVisit -> GET /auth/terms (only when tenant.hasTerms)
 *   User -> SignupForm (Terms checkbox, disabled until the Terms load) -> AuthContext.signup
 *        -> POST /auth/signup { email, password, accepted_terms_version }
 *   Checkbox not checked -> "You must accept the Terms of Service." (no request)
 *   Loaded version changes (visit to /terms) -> clear checkbox, keep fields
 *   400 terms_outdated -> submit error, clear checkbox, GET /auth/terms again, keep fields
 *   Success -> check-email message -> link back to login
 *
 *   accepted_terms_version = loaded server version; omitted when tenant.hasTerms is false.
 */
export default function SignupScreen() {
  const { signup, isAuthenticated } = useAuth();
  const { tenant } = useTenant();
  const { assets } = useTenantBranding();
  const termsLoader = useTermsOnVisit();
  const [successMessage, setSuccessMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (isAuthenticated) {
      router.replace('/(tabs)');
    }
  }, [isAuthenticated]);

  const handleSubmit = async (
    email: string,
    password: string,
    acceptedTermsVersion?: string
  ) => {
    const result = await signup(email, password, acceptedTermsVersion);
    if (result.success) {
      setSuccessMessage(result.message ?? CHECK_EMAIL_FALLBACK);
    }
    return result;
  };

  if (successMessage) {
    return (
      <ThemedView style={styles.container}>
        <View style={styles.content}>
          <Image source={assets.logo} style={styles.logo} accessibilityIgnoresInvertColors />
          <ThemedText type="title" style={styles.title}>
            Check your email
          </ThemedText>
          <ThemedText style={styles.successMessage}>{successMessage}</ThemedText>
          <Link href="/login" style={styles.link}>
            <ThemedText type="link">Back to sign in</ThemedText>
          </Link>
        </View>
      </ThemedView>
    );
  }

  return (
    <ThemedView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.keyboardView}
      >
        <View style={styles.content}>
          <Image source={assets.logo} style={styles.logo} accessibilityIgnoresInvertColors />
          <ThemedText type="title" style={styles.title}>
            {tenant.displayName}
          </ThemedText>
          <ThemedText type="subtitle" style={styles.subtitle}>
            Create an account
          </ThemedText>

          <SignupForm
            onSubmit={handleSubmit}
            terms={tenant.hasTerms ? termsLoader : undefined}
          />

          <Link href="/login" style={styles.link}>
            <ThemedText type="link">Already have an account? Sign in</ThemedText>
          </Link>

          <TermsLink />
        </View>
      </KeyboardAvoidingView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  keyboardView: {
    flex: 1,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    width: '100%',
    maxWidth: 360,
    alignSelf: 'center',
  },
  logo: {
    width: 72,
    height: 72,
    alignSelf: 'center',
    marginBottom: 16,
    borderRadius: 12,
  },
  title: {
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    textAlign: 'center',
    marginBottom: 40,
    opacity: 0.7,
  },
  successMessage: {
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 22,
  },
  link: {
    marginTop: 24,
    alignSelf: 'center',
  },
});
