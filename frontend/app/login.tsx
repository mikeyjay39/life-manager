import React from 'react';
import { Image, StyleSheet, KeyboardAvoidingView, Platform, View } from 'react-native';
import { Link, router, useLocalSearchParams } from 'expo-router';

import { LoginForm } from '@/components/auth/login-form';
import { TermsLink } from '@/components/terms/terms-link';
import { ThemedView } from '@/components/themed-view';
import { ThemedText } from '@/components/themed-text';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/lib/tenant/TenantContext';
import { useColorPalette, useTenantBranding } from '@/lib/tenant/TenantThemeContext';

/** Fixed flag from the accept-terms screen after a 401. Never credentials. */
const SIGN_IN_AGAIN_REASON = 'signin-again';

export default function LoginScreen() {
  const { login, isAuthenticated } = useAuth();
  const { tenant } = useTenant();
  const { copy, assets } = useTenantBranding();
  const { reason } = useLocalSearchParams<{ reason?: string }>();
  const palette = useColorPalette();

  React.useEffect(() => {
    if (isAuthenticated) {
      router.replace('/(tabs)');
    }
  }, [isAuthenticated]);

  const handleSubmit = async (username: string, password: string) => {
    const result = await login(username, password);
    if (result.termsRequired) {
      router.replace('/accept-terms');
      // Not a login error: the form shows nothing and the accept screen opens.
      return { success: true };
    }
    if (result.success) {
      router.replace('/(tabs)');
    }
    return result;
  };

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
            {copy.loginSubtitle}
          </ThemedText>

          {reason === SIGN_IN_AGAIN_REASON ? (
            <ThemedText
              accessibilityRole="alert"
              style={[styles.notice, { color: palette.danger }]}
            >
              Sign in again.
            </ThemedText>
          ) : null}

          <LoginForm onSubmit={handleSubmit} />

          <Link href="/forgot-password" style={styles.link}>
            <ThemedText type="link">Forgot password?</ThemedText>
          </Link>

          <Link href="/signup" style={styles.secondaryLink}>
            <ThemedText type="link">Create an account</ThemedText>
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
  notice: {
    textAlign: 'center',
    marginBottom: 16,
  },
  link: {
    marginTop: 24,
    alignSelf: 'center',
  },
  secondaryLink: {
    marginTop: 16,
    alignSelf: 'center',
  },
});
