import { mergeTenantTheme } from '@/lib/tenant/theme/merge-theme';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import {
  LIFEMANCLOUD_BRAND_HEADER_DARK,
  LIFEMANCLOUD_BRAND_SKY,
  LIFEMANCLOUD_BRAND_TINT_DARK,
  LIFEMANCLOUD_BRAND_TINT_LIGHT,
  lifemancloudTenantMeta,
} from '@/tenants/lifemancloud/meta';

const DEFAULT_TEAL_TINT = '#0a7ea4';
/** Prior deepen that drifted teal; brand tint must stay azure instead. */
const PRIOR_TEALISH_TINT = '#307890';

function relativeLuminance(hex: string): number {
  let normalized = hex.replace(/^#/, '');
  if (normalized.length === 3) {
    normalized = normalized
      .split('')
      .map((digit) => digit + digit)
      .join('');
  }
  const channels = [0, 2, 4].map((offset) => {
    const channel = parseInt(normalized.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(foreground: string, background: string): number {
  const luminances = [relativeLuminance(foreground), relativeLuminance(background)].sort(
    (a, b) => b - a
  );
  return (luminances[0] + 0.05) / (luminances[1] + 0.05);
}

function hueDegrees(hex: string): number {
  let normalized = hex.replace(/^#/, '');
  if (normalized.length === 3) {
    normalized = normalized
      .split('')
      .map((digit) => digit + digit)
      .join('');
  }
  const [r, g, b] = [0, 2, 4].map(
    (offset) => parseInt(normalized.slice(offset, offset + 2), 16) / 255
  );
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) {
    return 0;
  }
  const delta = max - min;
  let hue = 0;
  if (max === r) {
    hue = (g - b) / delta;
  } else if (max === g) {
    hue = 2 + (b - r) / delta;
  } else {
    hue = 4 + (r - g) / delta;
  }
  return ((hue * 60) % 360 + 360) % 360;
}

describe('life-manager brand theme', () => {
  it('given life-manager meta when theme merges then tint is logo sky family not default teal', () => {
    // Given
    const theme = lifemancloudTenantMeta.theme;

    // When
    const merged = mergeTenantTheme(theme);

    // Then
    expect(merged.colors.light.tint).toBe(LIFEMANCLOUD_BRAND_TINT_LIGHT);
    expect(merged.colors.light.tabIconSelected).toBe(LIFEMANCLOUD_BRAND_TINT_LIGHT);
    expect(merged.colors.light.tint).not.toBe(DEFAULT_TEAL_TINT);
    expect(merged.colors.light.tint).not.toBe(PRIOR_TEALISH_TINT);
    expect(merged.headerBackground.light).toBe(LIFEMANCLOUD_BRAND_SKY);
    expect(merged.headerBackground.dark).toBe(LIFEMANCLOUD_BRAND_HEADER_DARK);
    expect(merged.colors.dark.tint).toBe(LIFEMANCLOUD_BRAND_TINT_DARK);
    expect(merged.colors.dark.tabIconSelected).toBe(LIFEMANCLOUD_BRAND_TINT_DARK);
    expect(merged.colors.dark.tint).not.toBe(DEFAULT_TEAL_TINT);
    // Azure/blue family (logo ~204°), not cyan-teal (~185–195°)
    expect(hueDegrees(merged.colors.light.tint)).toBeGreaterThanOrEqual(200);
    expect(hueDegrees(merged.colors.light.tint)).toBeLessThan(220);
  });

  it('given tenant without tint overrides when theme merges then tint stays app default', () => {
    // Given / When
    const merged = mergeTenantTheme({
      headerBackground: { light: '#A1CEDC', dark: '#1D3D47' },
    });

    // Then
    expect(merged.colors.light.tint).toBe(defaultResolvedTheme.colors.light.tint);
    expect(merged.colors.light.tint).toBe(DEFAULT_TEAL_TINT);
    expect(merged.colors.dark.tint).toBe(defaultResolvedTheme.colors.dark.tint);
  });

  it('given life-manager light mode when primary onTint resolves then label contrast stays readable', () => {
    // Given
    const merged = mergeTenantTheme(lifemancloudTenantMeta.theme);

    // When
    const onTint = merged.colors.light.onTint;
    const tint = merged.colors.light.tint;

    // Then — WCAG AA normal text needs 4.5:1 (default onTint is white)
    expect(onTint).toBe(defaultResolvedTheme.colors.light.onTint);
    expect(contrastRatio(onTint, tint)).toBeGreaterThanOrEqual(4.5);
  });

  it('given life-manager light tint when used as foreground on white then contrast stays readable', () => {
    // Given / When
    const merged = mergeTenantTheme(lifemancloudTenantMeta.theme);

    // Then — tint also colors links and selected icons on light backgrounds
    expect(contrastRatio(merged.colors.light.tint, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('life-manager hostnames', () => {
  it('given life-manager meta then lifemancloud.com is the only prod hostname', () => {
    // Given / When
    const { hostnames } = lifemancloudTenantMeta;

    // Then
    expect(hostnames).toContain('lifemancloud.com');
    expect(hostnames).not.toContain('life-manager.jeszenka.com');
  });
});
