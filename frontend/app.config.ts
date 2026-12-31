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

// A development build needs its own package id. With the same id, Android
// replaces the production app on the phone.
function toDevelopmentVariant(variant: AppVariant): AppVariant {
  return {
    ...variant,
    name: `${variant.name} Dev`,
    scheme: `${variant.scheme}-dev`,
    androidPackage: `${variant.androidPackage}.dev`,
  };
}

// Expo applies the expo-dev-client plugin automatically. By default it adds the
// same link scheme to each app, and then Android asks which app opens a link.
// Only the development build needs that scheme.
const APK_DEV_CLIENT_PLUGIN: Plugin = ['expo-dev-client', { addGeneratedScheme: false }];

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
  const camera = { cameraPermission: variant.cameraPermission };
  const withPhotoCamera = mergePluginOptions(basePlugins, 'expo-image-picker', camera);
  const withScanner = mergePluginOptions(
    withPhotoCamera,
    'react-native-document-scanner-plugin',
    camera
  );
  const plugins = mergePluginOptions(withScanner, 'expo-splash-screen', {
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
  const tenantVariant = selectAppVariant(process.env.EXPO_PUBLIC_TENANT);
  const isDevelopmentBuild = process.env.EXPO_PUBLIC_DEV_BUILD === 'true';
  const variant = isDevelopmentBuild ? toDevelopmentVariant(tenantVariant) : tenantVariant;

  const plugins = buildPlugins(base.plugins ?? [], variant);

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
    plugins: isDevelopmentBuild ? plugins : [...plugins, APK_DEV_CLIENT_PLUGIN],
    extra: buildExtra(base.extra),
  };
};
