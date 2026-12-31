import { ThemeProvider } from '@react-navigation/native';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import 'react-native-reanimated';

import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { ProtonConnectProvider } from '@/contexts/ProtonConnectContext';
import { TermsProvider } from '@/contexts/TermsContext';
import { resolveAuthRedirect } from '@/lib/auth/route-guard';
import { TenantProvider } from '@/lib/tenant/TenantContext';
import {
  TenantThemeProvider,
  useNavigationTheme,
} from '@/lib/tenant/TenantThemeContext';
import { FiredAlertsProvider } from '@/tenants/lifemancloud/fired-alerts-context';

export const unstable_settings = {
  anchor: '(tabs)',
};

function RootLayoutNav() {
  const { isAuthenticated, isTermsPending, isLoading } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const navigationTheme = useNavigationTheme();

  useEffect(() => {
    if (isLoading) return;

    const redirect = resolveAuthRedirect({
      route: segments[0],
      isAuthenticated,
      isTermsPending,
    });
    if (redirect) {
      router.replace(redirect);
    }
  }, [isAuthenticated, isTermsPending, isLoading, segments, router]);

  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return (
    <ThemeProvider value={navigationTheme}>
      <Stack>
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="signup" options={{ headerShown: false }} />
        <Stack.Screen name="verify-email" options={{ headerShown: false }} />
        <Stack.Screen name="forgot-password" options={{ headerShown: false }} />
        <Stack.Screen name="reset-password" options={{ headerShown: false }} />
        <Stack.Screen name="terms" options={{ headerShown: false }} />
        <Stack.Screen name="accept-terms" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="modal" options={{ presentation: 'modal', title: 'Modal' }} />
      </Stack>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <TenantProvider>
      <TenantThemeProvider>
        <AuthProvider>
          <TermsProvider>
            <ProtonConnectProvider>
              <FiredAlertsProvider>
                <RootLayoutNav />
              </FiredAlertsProvider>
            </ProtonConnectProvider>
          </TermsProvider>
          <StatusBar style="auto" />
        </AuthProvider>
      </TenantThemeProvider>
    </TenantProvider>
  );
}
