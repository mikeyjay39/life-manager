import type { TenantMeta } from '@/lib/tenant/types';

/** Header / logo sky (`assets/logo.jpeg`, `header-banner.jpeg`). */
export const LIFEMANCLOUD_BRAND_SKY = '#56C4F5';
/**
 * Light chrome tint: azure deepen of the logo sky so the same token works as
 * button fill (with white onTint) and as link/icon foreground on white.
 * Prefer blue over teal (hue ~204, not cyan-green).
 */
export const LIFEMANCLOUD_BRAND_TINT_LIGHT = '#0F71B3';
/** Soft azure for dark mode chrome (same family, readable on dark surfaces). */
export const LIFEMANCLOUD_BRAND_TINT_DARK = '#64B5F6';
/** Deep blue header field for dark mode (matches logo azure, not teal). */
export const LIFEMANCLOUD_BRAND_HEADER_DARK = '#163A56';

export const lifemancloudTenantMeta: TenantMeta = {
  id: 'life-manager',
  mountPath: '/life-manager',
  apiV1Prefix: '/life-manager/api/v1',
  displayName: 'Lifemancloud',
  hostnames: ['lifemancloud.com', 'life-manager.localhost'],
  theme: {
    headerBackground: { light: LIFEMANCLOUD_BRAND_SKY, dark: LIFEMANCLOUD_BRAND_HEADER_DARK },
    light: {
      tint: LIFEMANCLOUD_BRAND_TINT_LIGHT,
      tabIconSelected: LIFEMANCLOUD_BRAND_TINT_LIGHT,
    },
    dark: {
      tint: LIFEMANCLOUD_BRAND_TINT_DARK,
      tabIconSelected: LIFEMANCLOUD_BRAND_TINT_DARK,
    },
    copy: {
      loginSubtitle: 'Sign in to continue',
      homeTitleSuffix: '!',
    },
  },
};
