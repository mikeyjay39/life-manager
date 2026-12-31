import appJson from './app.json';
import easJson from './eas.json';
import { getRegisteredTenantMetas, getTenantMetaById } from '@/lib/tenant/registry';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import { testTenantMeta } from '@/tenants/test-tenant/meta';

const productionApk = easJson.build['production-apk'];
const testTenantApk = easJson.build['test-tenant-apk'];
const { development, ...apkProfiles } = easJson.build;

describe('eas.json production-apk profile', () => {
  it('builds an APK', () => {
    // Given the production-apk profile
    // When the build type is read
    // Then it is apk
    expect(productionApk.android.buildType).toBe('apk');
  });

  it('uses the full production origin as the API base URL', () => {
    // Given the production-apk env
    const url = productionApk.env.EXPO_PUBLIC_API_BASE_URL;

    // When the URL is checked
    // Then it is the exact origin. Native builds have no page origin,
    // so an empty URL breaks requests.
    expect(url).toBe('https://lifemancloud.com');
    expect(url.startsWith('https://')).toBe(true);
    expect(url).not.toBe('');
    expect(url.endsWith('/')).toBe(false);
  });

  it('uses the lifemancloud tenant id', () => {
    // Given the production-apk env
    // When the tenant is read
    // Then it equals the tenant meta id
    expect(productionApk.env.EXPO_PUBLIC_TENANT).toBe(lifemancloudTenantMeta.id);
  });
});

describe('eas.json test-tenant-apk profile', () => {
  it('builds an APK for the test tenant', () => {
    // Given the test-tenant-apk profile
    // When its values are read
    // Then they are the exact build type and env
    expect(testTenantApk).toEqual({
      android: { buildType: 'apk' },
      env: {
        EXPO_PUBLIC_API_BASE_URL: 'https://test-tenant.jeszenka.com',
        EXPO_PUBLIC_TENANT: testTenantMeta.id,
      },
    });
  });
});

describe('eas.json profile request URLs', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock('expo-constants');
    vi.resetModules();
  });

  it.each([
    ['production-apk', 'https://lifemancloud.com/lifemancloud/api/v1/auth/login'],
    ['test-tenant-apk', 'https://test-tenant.jeszenka.com/test-tenant/api/v1/auth/login'],
  ] as const)('sends the %s sign-in to %s', async (profile, expectedUrl) => {
    // Given a native app that was built with the profile env
    Object.entries(easJson.build[profile].env).forEach(([key, value]) => vi.stubEnv(key, value));
    vi.resetModules();
    vi.doMock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
    const { resolveTenantFromRuntime } = await import('@/lib/tenant/resolve');
    const { configureApiClient, resolveApiUrl } = await import('@/lib/api/client');

    // When the app selects its tenant and builds the sign-in URL
    const resolution = resolveTenantFromRuntime();
    configureApiClient({ apiV1Prefix: getTenantMetaById(resolution!.tenantId)!.apiV1Prefix });

    // Then the request goes to the backend mount of that tenant
    expect(resolveApiUrl('/auth/login')).toBe(expectedUrl);
  });
});

describe.each(Object.entries(apkProfiles))('eas.json %s profile rules', (_name, profile) => {
  const tenant = getTenantMetaById(profile.env.EXPO_PUBLIC_TENANT);
  const apiBaseUrl = profile.env.EXPO_PUBLIC_API_BASE_URL;

  it('builds an APK', () => {
    // Given the profile
    // When the build type is read
    // Then it is apk
    expect(profile.android.buildType).toBe('apk');
  });

  it('uses a registered tenant', () => {
    // Given the profile env
    // When the tenant is found in the registry
    // Then it exists
    expect(tenant).toBeDefined();
  });

  it('uses a full https origin of that tenant', () => {
    // Given the API base URL
    // When it is parsed
    const url = new URL(apiBaseUrl);

    // Then it is an https origin with no path or trailing slash
    expect(url.protocol).toBe('https:');
    expect(apiBaseUrl).toBe(url.origin);
    // And the hostname belongs to the tenant
    expect(tenant?.hostnames).toContain(url.hostname);
  });

  it('has only public env keys', () => {
    // Given the profile env. eas.json is in git, so it must not hold secrets.
    // When the keys are read
    // Then each one is public
    expect(Object.keys(profile.env).filter((key) => !key.startsWith('EXPO_PUBLIC_'))).toEqual([]);
  });
});

describe('eas.json development profile', () => {
  it('builds a development client for internal distribution', () => {
    // Given the development profile
    // When its values are read
    // Then they are the exact settings. There is no build type, because a
    // development client needs the debug build.
    expect(development).toEqual({
      developmentClient: true,
      distribution: 'internal',
      env: {
        EXPO_PUBLIC_TENANT: lifemancloudTenantMeta.id,
        EXPO_PUBLIC_DEV_BUILD: 'true',
      },
    });
  });

  it('uses a registered tenant', () => {
    // Given the profile env
    // When the tenant is found in the registry
    // Then it exists
    expect(getTenantMetaById(development.env.EXPO_PUBLIC_TENANT)).toBeDefined();
  });

  it('has only public env keys and no API base URL', () => {
    // Given the profile env
    const keys = Object.keys(development.env);

    // When the keys are read
    // Then each one is public, and Metro supplies the API base URL
    expect(keys.filter((key) => !key.startsWith('EXPO_PUBLIC_'))).toEqual([]);
    expect(keys).not.toContain('EXPO_PUBLIC_API_BASE_URL');
  });
});

describe.each(Object.entries(apkProfiles))('eas.json %s profile', (_name, profile) => {
  it('is not a development build', () => {
    // Given an APK profile
    // When its values are read
    // Then it has no development client and no development identity
    expect(profile).not.toHaveProperty('developmentClient');
    expect(profile.env).not.toHaveProperty('EXPO_PUBLIC_DEV_BUILD');
  });
});

describe('eas.json tenant coverage', () => {
  it('has exactly one APK profile for each registered tenant', () => {
    // Given the profiles and the tenant registry
    // When the tenant ids are compared
    const profileTenants = Object.values(apkProfiles).map(
      (profile) => profile.env.EXPO_PUBLIC_TENANT
    );

    // Then they are the same, with no duplicate
    expect(profileTenants.sort()).toEqual(
      getRegisteredTenantMetas()
        .map((meta) => meta.id)
        .sort()
    );
  });
});

describe('product names', () => {
  it('shows Lifemancloud as the tenant name', () => {
    // Given the tenant meta
    // When the display name is read
    // Then it is the product name
    expect(lifemancloudTenantMeta.displayName).toBe('Lifemancloud');
  });

  it('uses the lifemancloud slug', () => {
    // Given app.json
    // When the slug is read
    // Then it uses the product name
    expect(appJson.expo.slug).toBe('lifemancloud');
  });
});
