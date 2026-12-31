import appJson from './app.json';
import easJson from './eas.json';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';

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
