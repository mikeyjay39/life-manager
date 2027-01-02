import { Redirect } from 'expo-router';

import { useTenant } from '@/lib/tenant/TenantContext';

/**
 * Expo route for Alerts. Tenants without screens.Alerts go Home.
 *
 * sequenceDiagram
 *   participant Route as alerts.tsx
 *   participant Tenant as useTenant
 *   participant Screen as AlertsScreen
 *   Route->>Tenant: read screens.Alerts
 *   alt Alerts screen registered
 *     Route->>Screen: render
 *   else no Alerts screen
 *     Route-->>Route: Redirect /(tabs)
 *   end
 */
export default function AlertsTab() {
  const {
    tenant: {
      screens: { Alerts: AlertsScreen },
    },
  } = useTenant();

  if (!AlertsScreen) {
    return <Redirect href="/(tabs)" />;
  }

  return <AlertsScreen />;
}
