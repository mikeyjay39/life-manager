import { router, usePathname } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { webFocusRingStyle } from '@/components/ui/web-focus-ring';
import { webSticky } from '@/components/ui/web-sticky-style';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/lib/tenant/TenantContext';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';
import {
  isManagerRouteActive,
  resolveRegisteredManagerMenuItems,
  type ManagerIconName,
} from '@/tenants/lifemancloud/manager-registry';
import { formatBadgeCount } from '@/tenants/lifemancloud/alert-display';
import { useFiredAlerts } from '@/tenants/lifemancloud/fired-alerts-context';
import {
  MANAGER_MENU_ICON_SIZE,
  createManagerMenuItemChrome,
} from '@/tenants/lifemancloud/manager-nav-chrome';

type MenuIcon =
  | 'house.fill'
  | ManagerIconName
  | 'bell.fill'
  | 'rectangle.portrait.and.arrow.right';

type MenuItem = {
  key: string;
  label: string;
  icon: MenuIcon;
  accessibilityLabel: string;
  onPress: () => void;
  isActive?: boolean;
  /** A count on the icon. 0 or absent shows no badge. */
  badgeCount?: number;
};

/**
 * Top app menu. Manager links come from the lifemancloud registry when registered.
 * Alerts shows when the tenant registers it, with the count of fired Alerts.
 * Always keeps Home and Log Out. test-tenant has no optional screens → Home + Log Out only.
 *
 * Follow-up: if many managers crowd this bar, consider a compact overflow control.
 * Do not add a hamburger in MVP unless the bar is actually crowded.
 *
 * sequenceDiagram
 *   participant User
 *   participant Menu as AppMenuBar
 *   participant Registry as resolveRegisteredManagerMenuItems
 *   participant Router as expo-router
 *   User->>Menu: open menu
 *   Menu->>Registry: tenant.screens
 *   Registry-->>Menu: registered managers (Documents, Health, Cars)
 *   Menu->>Menu: useFiredAlerts gives the badge count
 *   User->>Menu: press Home / manager / Alerts / Log Out
 *   alt Home
 *     Menu->>Router: replace /(tabs)
 *   else registered manager
 *     Menu->>Router: replace entry.route
 *   else Alerts
 *     Menu->>Router: replace /(tabs)/alerts
 *   else Log Out
 *     Menu->>Menu: confirm then logout
 *   end
 */
export default function AppMenuBar() {
  const palette = useColorPalette();
  const pathname = usePathname();
  const { logout } = useAuth();
  const { tenant } = useTenant();
  const alertCount = useFiredAlerts().alerts.length;
  const [logoutDialogVisible, setLogoutDialogVisible] = useState(false);

  const managerItems = resolveRegisteredManagerMenuItems(tenant.screens);

  const isHomeActive =
    pathname === '/' || pathname === '/(tabs)' || pathname.endsWith('/index');

  const menuChrome = useMemo(
    () => createManagerMenuItemChrome(palette),
    [palette]
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          flexDirection: 'row',
          backgroundColor: palette.surface,
          borderBottomWidth: 1,
          borderBottomColor: palette.border,
          ...webSticky({ top: 0, zIndex: 10 }),
        },
        item: menuChrome.item,
        itemActive: menuChrome.itemActive,
        label: menuChrome.label,
        labelActive: menuChrome.labelActive,
        badge: {
          position: 'absolute',
          top: -6,
          left: '60%',
          minWidth: 18,
          borderRadius: 9,
          paddingHorizontal: 4,
          alignItems: 'center',
          backgroundColor: palette.danger,
        },
        // The background color contrasts with danger in light and in dark mode.
        badgeText: {
          fontSize: 11,
          lineHeight: 18,
          fontWeight: '700',
          color: palette.background,
        },
      }),
    [palette, menuChrome]
  );

  const handleConfirmLogout = () => {
    setLogoutDialogVisible(false);
    void (async () => {
      await logout();
      router.replace('/login');
    })();
  };

  const items: MenuItem[] = [
    {
      key: 'home',
      label: 'Home',
      icon: 'house.fill',
      accessibilityLabel: 'Home',
      isActive: isHomeActive,
      onPress: () => {
        router.replace('/(tabs)');
      },
    },
  ];

  for (const entry of managerItems) {
    items.push({
      key: entry.id,
      label: entry.label,
      icon: entry.icon,
      accessibilityLabel: entry.label,
      isActive: isManagerRouteActive(pathname, entry.route),
      onPress: () => {
        router.replace(entry.route);
      },
    });
  }

  if (tenant.screens.Alerts) {
    items.push({
      key: 'alerts',
      label: 'Alerts',
      icon: 'bell.fill',
      accessibilityLabel: alertCount > 0 ? `Alerts, ${alertCount} active` : 'Alerts',
      isActive: isManagerRouteActive(pathname, '/(tabs)/alerts'),
      badgeCount: alertCount,
      onPress: () => {
        router.replace('/(tabs)/alerts');
      },
    });
  }

  items.push({
    key: 'logout',
    label: 'Log Out',
    icon: 'rectangle.portrait.and.arrow.right',
    accessibilityLabel: 'Log out',
    onPress: () => setLogoutDialogVisible(true),
  });

  return (
    <>
      <View style={styles.container}>
        {items.map((item) => {
          const isActive = item.isActive === true;
          const iconColor = isActive
            ? menuChrome.iconColorActive
            : menuChrome.iconColor;
          return (
            <Pressable
              key={item.key}
              onPress={item.onPress}
              accessibilityRole="button"
              accessibilityLabel={item.accessibilityLabel}
              accessibilityState={{ selected: isActive }}
              style={({ focused }) => [
                styles.item,
                isActive ? styles.itemActive : null,
                webFocusRingStyle(focused, palette.tint),
              ]}>
              <View>
                <IconSymbol
                  name={item.icon}
                  size={MANAGER_MENU_ICON_SIZE}
                  color={iconColor}
                />
                {item.badgeCount ? (
                  <View style={styles.badge} testID="menu-badge">
                    <Text style={styles.badgeText}>{formatBadgeCount(item.badgeCount)}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.label, isActive ? styles.labelActive : null]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <ConfirmDialog
        visible={logoutDialogVisible}
        title="Log Out"
        message="Are you sure you want to log out?"
        confirmLabel="Log Out"
        cancelLabel="Cancel"
        destructive
        onCancel={() => setLogoutDialogVisible(false)}
        onConfirm={handleConfirmLogout}
      />
    </>
  );
}
