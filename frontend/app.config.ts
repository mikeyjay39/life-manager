import type { ExpoConfig } from 'expo/config';

// Expo loads these files with the Node require, so the @/ alias does not work here.
import appVariants from './app-variants.json';
import appJson from './app.json';

type AppVariant = (typeof appVariants)[number];
type BaseConfig = Partial<ExpoConfig> & Pick<ExpoConfig, 'slug'>;
type Plugin = NonNullable<ExpoConfig['plugins']>[number];

// The tenant registry uses the @/ alias, so it cannot supply this value.
const DEFAULT_TENANT_ID = 'lifemancloud';

function selectAppVariant(rawTenant: string | undefined): AppVariant {
  const tenantId = rawTenant?.trim() || DEFAULT_TENANT_ID;
  const variant = appVariants.find((candidate) => candidate.tenantId === tenantId);
  if (!variant) {
    const knownIds = appVariants.map((candidate) => candidate.tenantId).join(', ');
    throw new Error(
      `Unknown EXPO_PUBLIC_TENANT "${tenantId}". Known tenants: ${knownIds}. Add the tenant to frontend/app-variants.json.`
    );
  }
  return variant;
}

// Fails on a missing plugin, so that a renamed plugin cannot silently lose its options.
function mergePluginOptions(plugins: Plugin[], name: string, options: object): Plugin[] {
  const isNamed = (plugin: Plugin) => Array.isArray(plugin) && plugin[0] === name;
  if (!plugins.some(isNamed)) {
    throw new Error(`app.json has no "${name}" plugin with options.`);
  }
  return plugins.map((plugin) =>
    isNamed(plugin) ? [name, { ...(plugin[1] as object), ...options }] : plugin
  );
}

function buildPlugins(basePlugins: Plugin[], variant: AppVariant): Plugin[] {
  const withCamera = mergePluginOptions(basePlugins, 'expo-image-picker', {
    cameraPermission: variant.cameraPermission,
  });
  const plugins = mergePluginOptions(withCamera, 'expo-splash-screen', {
    image: variant.splashImage,
  });
  return plugins.includes('@react-native-community/datetimepicker')
    ? plugins
    : [...plugins, '@react-native-community/datetimepicker'];
}

function buildExtra(baseExtra: ExpoConfig['extra']): ExpoConfig['extra'] {
  const extra: Record<string, unknown> = { ...baseExtra };

  const rawApiUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  if (rawApiUrl !== undefined) {
    extra.apiUrl = rawApiUrl.trim();
  }

  const rawTenant = process.env.EXPO_PUBLIC_TENANT;
  if (rawTenant !== undefined) {
    extra.tenant = rawTenant.trim();
  }

  const rawDefaultTenant = process.env.EXPO_PUBLIC_DEFAULT_TENANT;
  if (rawDefaultTenant !== undefined) {
    extra.defaultTenant = rawDefaultTenant.trim();
  }

  return extra;
}

export default (): ExpoConfig => {
  const base = appJson.expo as BaseConfig;
  const variant = selectAppVariant(process.env.EXPO_PUBLIC_TENANT);

  return {
    ...base,
    name: variant.name,
    scheme: variant.scheme,
    icon: variant.icon,
    android: {
      ...base.android,
      package: variant.androidPackage,
      adaptiveIcon: variant.androidAdaptiveIcon,
    },
    plugins: buildPlugins(base.plugins ?? [], variant),
    extra: buildExtra(base.extra),
  };
};
