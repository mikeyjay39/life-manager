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

describe('app.json names', () => {
  it('shows the product name and uses the matching scheme', () => {
    // Given app.json
    // When the app name and the URL scheme are read
    // Then they use Lifemancloud
    expect(appJson.expo.name).toBe('Lifemancloud');
    expect(appJson.expo.scheme).toBe('lifemancloud');
  });

  it('names Lifemancloud in the camera permission prompt', () => {
    // Given app.json
    // When the image picker options are read
    const imagePicker = appJson.expo.plugins.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-image-picker'
    );

    // Then the prompt uses Lifemancloud
    expect(imagePicker?.[1]).toMatchObject({
      cameraPermission: 'Allow Lifemancloud to use the camera to scan documents.',
    });
  });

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

describe('app.json android package', () => {
  it('sets the package id', () => {
    // Given app.json
    // When the Android package is read
    // Then it is the fixed id. The id cannot change after a Play Store release.
    expect(appJson.expo.android.package).toBe('com.lifemancloud');
  });
});
