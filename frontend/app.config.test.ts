/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import appConfig from './app.config';
import appVariants from './app-variants.json';
import appJson from './app.json';
import easJson from './eas.json';
import { getRegisteredTenantMetas } from '@/lib/tenant/registry';

const readConfig = (tenant: string | undefined) => {
  vi.stubEnv('EXPO_PUBLIC_TENANT', tenant);
  return appConfig();
};

const findPlugins = (tenant: string | undefined, name: string) =>
  (readConfig(tenant).plugins ?? []).filter(
    (plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === name
  );

const pluginOptions = (tenant: string | undefined, name: string) => {
  const [plugin] = findPlugins(tenant, name);
  return Array.isArray(plugin) ? plugin[1] : undefined;
};

const SHARED_ADAPTIVE_ICON = {
  backgroundColor: '#56C4F5',
  foregroundImage: './assets/images/android-icon-foreground.png',
  backgroundImage: './assets/images/android-icon-background.png',
  monochromeImage: './assets/images/android-icon-monochrome.png',
};

const FRONTEND_ROOT = path.dirname(fileURLToPath(import.meta.url));
const TENANT_VALUES = [undefined, 'lifemancloud', 'test-tenant'];

// A shell that made a local development build can still have the flag.
beforeEach(() => {
  vi.stubEnv('EXPO_PUBLIC_DEV_BUILD', undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('app.config identity', () => {
  it.each([undefined, '', '   ', 'lifemancloud'])(
    'gives the Lifemancloud identity when the tenant is %j',
    (tenant) => {
      // Given EXPO_PUBLIC_TENANT
      // When the Expo config is read
      const config = readConfig(tenant);

      // Then the identity is Lifemancloud
      expect(config).toMatchObject({
        name: 'Lifemancloud',
        scheme: 'lifemancloud',
        icon: './assets/images/icon.png',
        android: { package: 'com.lifemancloud' },
      });
      expect(config.android?.adaptiveIcon).toEqual(SHARED_ADAPTIVE_ICON);
      expect(pluginOptions(tenant, 'expo-splash-screen')).toMatchObject({
        image: './assets/images/splash-icon.png',
      });
      expect(pluginOptions(tenant, 'expo-image-picker')).toMatchObject({
        cameraPermission: 'Allow Lifemancloud to use the camera to scan documents.',
      });
      expect(pluginOptions(tenant, 'react-native-document-scanner-plugin')).toEqual({
        cameraPermission: 'Allow Lifemancloud to use the camera to scan documents.',
      });
    }
  );

  it('ignores spaces around the tenant id', () => {
    // Given a tenant id with spaces
    const tenant = ' test-tenant ';

    // When the Expo config is read
    const config = readConfig(tenant);

    // Then the identity is Test Tenant
    expect(config).toMatchObject({
      name: 'Test Tenant',
      scheme: 'testtenant',
      android: { package: 'com.lifemancloud.testtenant' },
      extra: { tenant: 'test-tenant' },
    });
    expect(pluginOptions(tenant, 'expo-image-picker')).toMatchObject({
      cameraPermission: 'Allow Test Tenant to use the camera to scan documents.',
    });
    expect(pluginOptions(tenant, 'react-native-document-scanner-plugin')).toEqual({
      cameraPermission: 'Allow Test Tenant to use the camera to scan documents.',
    });
  });

  it('fails for an unknown tenant and names the known tenants', () => {
    // Given an unknown tenant id
    // When the Expo config is read
    // Then the error names it and the known ids
    expect(() => readConfig('nobody')).toThrow(/"nobody".*lifemancloud, test-tenant/);
  });

  it.each(TENANT_VALUES)('keeps the shared settings for tenant %j', (tenant) => {
    // Given EXPO_PUBLIC_TENANT
    // When the Expo config is read
    const config = readConfig(tenant);

    // Then the EAS project and the plugin options do not change
    expect(config.slug).toBe('lifemancloud');
    expect(config.extra?.eas.projectId).toBe(appJson.expo.extra.eas.projectId);
    expect(config.android).toMatchObject({ edgeToEdgeEnabled: true });
    expect(pluginOptions(tenant, 'expo-splash-screen')).toMatchObject({
      imageWidth: 200,
      resizeMode: 'contain',
      dark: { backgroundColor: '#000000' },
    });
    expect(pluginOptions(tenant, 'expo-image-picker')).toMatchObject({
      photosPermission: false,
      microphonePermission: false,
    });
    expect(findPlugins(tenant, '@react-native-community/datetimepicker')).toHaveLength(1);
  });

  it('keeps an explicit empty API base URL', () => {
    // Given an empty API base URL
    vi.stubEnv('EXPO_PUBLIC_API_BASE_URL', '');

    // When the Expo config is read
    const config = appConfig();

    // Then the empty value stays
    expect(config.extra?.apiUrl).toBe('');
  });
});

describe('app.config development build', () => {
  const readConfigWithFlag = (flag: string | undefined, tenant?: string) => {
    vi.stubEnv('EXPO_PUBLIC_DEV_BUILD', flag);
    return readConfig(tenant);
  };

  it.each([
    [undefined, 'Lifemancloud Dev', 'lifemancloud-dev', 'com.lifemancloud.dev'],
    ['test-tenant', 'Test Tenant Dev', 'testtenant-dev', 'com.lifemancloud.testtenant.dev'],
  ])('gives tenant %j its own identity', (tenant, name, scheme, androidPackage) => {
    // Given the development build flag
    // When the Expo config is read
    const config = readConfigWithFlag('true', tenant);

    // Then Android can install the app next to the production APK
    expect(config).toMatchObject({ name, scheme, android: { package: androidPackage } });
  });

  it.each([undefined, '', 'false'])('keeps the normal identity when the flag is %j', (flag) => {
    // Given a flag that is not true
    // When the Expo config is read
    const config = readConfigWithFlag(flag);

    // Then the identity is the production identity
    expect(config).toMatchObject({
      name: 'Lifemancloud',
      scheme: 'lifemancloud',
      android: { package: 'com.lifemancloud' },
    });
  });

  it.each(TENANT_VALUES)('keeps the shared settings for tenant %j', (tenant) => {
    // Given the normal config
    const { name, scheme, android, plugins, ...shared } = readConfigWithFlag(undefined, tenant);

    // When the development config is read
    const config = readConfigWithFlag('true', tenant);

    // Then icon, splash, camera text, slug, and EAS project id stay the same
    expect(config).toMatchObject(shared);
    expect(config.android).toEqual({ ...android, package: `${android?.package}.dev` });
    expect(plugins).toEqual(expect.arrayContaining(config.plugins ?? []));
  });

  // Two installed apps with the same scheme make Android ask which app opens a link.
  it.each(TENANT_VALUES)('keeps the launcher link scheme out of the APK of %j', (tenant) => {
    // Given no development build flag
    vi.stubEnv('EXPO_PUBLIC_DEV_BUILD', undefined);

    // When the dev client plugin options are read
    // Then the plugin adds no scheme
    expect(pluginOptions(tenant, 'expo-dev-client')).toEqual({ addGeneratedScheme: false });
  });

  it('keeps the launcher link scheme in the development build', () => {
    // Given the development build flag
    vi.stubEnv('EXPO_PUBLIC_DEV_BUILD', 'true');

    // When the plugins are read
    // Then no option turns the scheme off
    expect(findPlugins(undefined, 'expo-dev-client')).toEqual([]);
  });
});

describe.each([
  'expo-image-picker',
  'expo-splash-screen',
  'react-native-document-scanner-plugin',
])('app.config %s plugin guard', (name) => {
  const isPlugin = (plugin: unknown) => Array.isArray(plugin) && plugin[0] === name;

  afterEach(() => {
    vi.doUnmock('./app.json');
    vi.resetModules();
  });

  const readConfigWithPlugins = async (plugins: unknown[]) => {
    vi.resetModules();
    vi.doMock('./app.json', () => ({ default: { expo: { ...appJson.expo, plugins } } }));
    const { default: config } = await import('./app.config');
    return () => config();
  };

  it.each([
    ['is missing', appJson.expo.plugins.filter((plugin) => !isPlugin(plugin))],
    ['has no options', appJson.expo.plugins.map((plugin) => (isPlugin(plugin) ? name : plugin))],
  ])('fails and names the plugin when it %s', async (_case, plugins) => {
    // Given app.json without the plugin options
    const readChangedConfig = await readConfigWithPlugins(plugins);

    // When the Expo config is read
    // Then the error names the plugin, so the variant value is not lost silently
    expect(readChangedConfig).toThrow(`"${name}"`);
  });
});

describe('eas.json profile identities', () => {
  it('gives each profile its own app, so that Android can install them together', () => {
    // Given the env of each profile
    const configs = Object.values(easJson.build).map(({ env }) => {
      // The flag of one profile must not stay for the next profile.
      vi.unstubAllEnvs();
      Object.entries(env).forEach(([key, value]) => vi.stubEnv(key, value));
      // When the Expo config is read
      return appConfig();
    });
    expect(configs.length).toBeGreaterThan(1);

    // Then the names, schemes, and package ids are different
    for (const values of [
      configs.map((config) => config.name),
      configs.map((config) => config.scheme),
      configs.map((config) => config.android?.package),
    ]) {
      expect(new Set(values).size).toBe(configs.length);
    }
  });
});

describe('app variant list', () => {
  const tenants = getRegisteredTenantMetas();

  it('has exactly one variant for each registered tenant', () => {
    // Given the variant list and the tenant registry
    // When the tenant ids are compared
    // Then they are the same, with no duplicate
    expect(appVariants.map((variant) => variant.tenantId).sort()).toEqual(
      tenants.map((tenant) => tenant.id).sort()
    );
  });

  it.each(['androidPackage', 'scheme'] as const)('has a unique %s for each variant', (field) => {
    // Given the variant list
    // When the values are collected
    const values = appVariants.map((variant) => variant[field]);

    // Then no value repeats
    expect(new Set(values).size).toBe(values.length);
  });

  it('uses the tenant display name as the app name', () => {
    for (const tenant of tenants) {
      // Given a registered tenant
      // When its variant is found
      const variant = appVariants.find((item) => item.tenantId === tenant.id);

      // Then the names are equal
      expect(variant?.name).toBe(tenant.displayName);
    }
  });

  it('points to image files that exist', () => {
    // Given the image paths of all variants
    const images = appVariants.flatMap(({ icon, splashImage, androidAdaptiveIcon }) => [
      icon,
      splashImage,
      androidAdaptiveIcon.foregroundImage,
      androidAdaptiveIcon.backgroundImage,
      androidAdaptiveIcon.monochromeImage,
    ]);

    // When each path is checked
    // Then the file exists
    expect(images.filter((image) => !existsSync(path.join(FRONTEND_ROOT, image)))).toEqual([]);
  });

  it('is loaded without the @/ path alias', () => {
    // Given app.config.ts. Expo cannot resolve the alias, but Vitest can.
    const source = readFileSync(path.join(FRONTEND_ROOT, 'app.config.ts'), 'utf8');

    // When the imports are read
    // Then none uses the alias
    expect(source).not.toMatch(/from '@\//);
  });
});
