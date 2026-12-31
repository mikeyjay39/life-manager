import { TurboModuleRegistry } from 'react-native';
import DocumentScanner from 'react-native-document-scanner-plugin';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scanPages } from './page-scanner';

const scanDocument = vi.mocked(DocumentScanner.scanDocument);

const mockNativeModule = (nativeModule: object | null) =>
  vi.spyOn(TurboModuleRegistry, 'get').mockReturnValue(nativeModule as never);

beforeEach(() => {
  mockNativeModule({});
  scanDocument.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('scanPages', () => {
  it('given a successful scan, when called, then it asks for image files and returns their uris', async () => {
    // Given
    scanDocument.mockResolvedValue({ status: 'success', scannedImages: ['file:///cache/a.jpg'] } as never);

    // When
    const result = await scanPages(1);

    // Then
    expect(result).toEqual({ status: 'scanned', uris: ['file:///cache/a.jpg'] });
    expect(scanDocument).toHaveBeenCalledWith({
      croppedImageQuality: 70,
      maxNumDocuments: 1,
      responseType: 'imageFilePath',
    });
  });

  it('given a bare path, when called, then it returns a file uri', async () => {
    // Given
    scanDocument.mockResolvedValue({ status: 'success', scannedImages: ['/data/a.jpg'] } as never);

    // When / Then
    await expect(scanPages(1)).resolves.toEqual({ status: 'scanned', uris: ['file:///data/a.jpg'] });
  });

  it.each([
    ['the user cancels', { status: 'cancel' }],
    ['there is no image list', { status: 'success' }],
    ['the image list is empty', { status: 'success', scannedImages: [] }],
  ])('given %s, when called, then it returns canceled', async (_case, response) => {
    // Given
    scanDocument.mockResolvedValue(response as never);

    // When / Then
    await expect(scanPages(1)).resolves.toEqual({ status: 'canceled' });
  });

  it('given the scanner rejects, when called, then it returns unavailable and warns', async () => {
    // Given
    scanDocument.mockRejectedValue(new Error('no Play services'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // When / Then
    await expect(scanPages(1)).resolves.toEqual({ status: 'unavailable' });
    expect(warn).toHaveBeenCalled();
  });

  it('given no native module, when called, then it returns unavailable and does not load the package', async () => {
    // Given: Expo Go
    mockNativeModule(null);

    // When / Then
    await expect(scanPages(1)).resolves.toEqual({ status: 'unavailable' });
    expect(TurboModuleRegistry.get).toHaveBeenCalledWith('DocumentScanner');
    expect(scanDocument).not.toHaveBeenCalled();
  });

  it('given the package import fails, when called, then it returns unavailable', async () => {
    // Given
    vi.resetModules();
    vi.doMock('react-native-document-scanner-plugin', () => {
      throw new Error('broken package');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    // When / Then
    await expect(scanPages(1)).resolves.toEqual({ status: 'unavailable' });
    vi.doUnmock('react-native-document-scanner-plugin');
  });
});
