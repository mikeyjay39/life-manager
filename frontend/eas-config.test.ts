import appJson from './app.json';
import easJson from './eas.json';
import { lifeManagerTenantMeta } from '@/tenants/life-manager/meta';

const productionApk = easJson.build['production-apk'];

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
    expect(url).toBe('https://life-manager.jeszenka.com');
    expect(url.startsWith('https://')).toBe(true);
    expect(url).not.toBe('');
    expect(url.endsWith('/')).toBe(false);
  });

  it('uses the life-manager tenant id', () => {
    // Given the production-apk env
    // When the tenant is read
    // Then it equals the tenant meta id
    expect(productionApk.env.EXPO_PUBLIC_TENANT).toBe(lifeManagerTenantMeta.id);
  });
});

describe('app.json android package', () => {
  it('sets the package id', () => {
    // Given app.json
    // When the Android package is read
    // Then it is the fixed id. The id cannot change after a Play Store release.
    expect(appJson.expo.android.package).toBe('com.lifemancloud.lifemanager');
  });
});
