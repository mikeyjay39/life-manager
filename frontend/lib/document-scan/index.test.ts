import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Platform, TurboModuleRegistry } from 'react-native';
import DocumentScanner from 'react-native-document-scanner-plugin';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { captureScan, isScanAvailable, SCAN_JPEG_QUALITY } from './index';

const grantPermission = () =>
  vi.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue({ granted: true } as never);

const mockPhoto = (asset: Record<string, unknown>) =>
  vi.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({ canceled: false, assets: [asset] } as never);

const mockFile = (file: Record<string, unknown>) =>
  vi.mocked(File).mockImplementation(function () {
    return file as never;
  });

const scanDocument = vi.mocked(DocumentScanner.scanDocument);

const mockScannedPages = (...scannedImages: string[]) =>
  scanDocument.mockResolvedValue({ status: 'success', scannedImages } as never);

// Records the uri of each deleted or moved file. `parts` are the File constructor arguments.
const mockFileSystem = ({ moveError }: { moveError?: Error } = {}) => {
  const deleted: string[] = [];
  const moved: string[] = [];
  vi.mocked(File).mockImplementation(function (...parts: unknown[]) {
    const uri = parts
      .map((part) => (typeof part === 'string' ? part : (part as { uri: string }).uri))
      .join('');
    return {
      uri,
      exists: true,
      size: 4321,
      delete: () => deleted.push(uri),
      move: () => {
        if (moveError) throw moveError;
        moved.push(uri);
      },
    } as never;
  });
  return { deleted, moved };
};

beforeEach(() => {
  vi.spyOn(TurboModuleRegistry, 'get').mockReturnValue({} as never);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(ImagePicker.launchCameraAsync).mockReset();
  scanDocument.mockReset();
  // By default the scanner fails, so the plain camera runs.
  scanDocument.mockRejectedValue(new Error('scanner failed'));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('captureScan with the scanner', () => {
  it('given a scanned page, when captureScan is called, then it returns that JPEG and opens no camera', async () => {
    // Given
    grantPermission();
    mockScannedPages('file:///cache/page.jpg');
    mockFileSystem();

    // When
    const result = await captureScan();

    // Then
    expect(result).toEqual({
      status: 'captured',
      scan: {
        uri: 'file:///cache/page.jpg',
        name: expect.stringMatching(/^scan-\d+\.jpg$/),
        mimeType: 'image/jpeg',
        size: 4321,
      },
    });
    expect(scanDocument).toHaveBeenCalledWith(expect.objectContaining({ maxNumDocuments: 1 }));
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  });

  it('given the scanner is open, when the user cancels, then it returns canceled and opens no camera', async () => {
    // Given
    grantPermission();
    scanDocument.mockResolvedValue({ status: 'cancel' } as never);

    // When / Then
    await expect(captureScan()).resolves.toEqual({ status: 'canceled' });
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['the scanner rejects', () => {}],
    ['the native module is missing', () => vi.mocked(TurboModuleRegistry.get).mockReturnValue(null)],
  ])('given %s, when captureScan is called, then it returns the camera photo', async (_case, arrange) => {
    // Given
    grantPermission();
    mockPhoto({ uri: 'file:///cache/photo.jpg', fileSize: 10 });
    arrange();

    // When
    const result = await captureScan();

    // Then
    expect(result).toMatchObject({ status: 'captured', scan: { uri: 'file:///cache/photo.jpg' } });
  });

  it('given permission denied, when captureScan is called, then no scanner opens', async () => {
    // Given
    vi.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue({ granted: false } as never);

    // When / Then
    await expect(captureScan()).resolves.toEqual({ status: 'permission_denied' });
    expect(scanDocument).not.toHaveBeenCalled();
  });

  it('given 3 scanned pages, when captureScan is called, then it returns page 1 and deletes pages 2 and 3', async () => {
    // Given
    grantPermission();
    mockScannedPages('file:///documents/1.jpg', 'file:///documents/2.jpg', 'file:///cache/3.jpg');
    const { deleted, moved } = mockFileSystem();

    // When
    const result = await captureScan();

    // Then
    expect(result).toMatchObject({ status: 'captured' });
    expect(moved).toEqual(['file:///documents/1.jpg']);
    expect(deleted).toEqual(['file:///documents/2.jpg', 'file:///cache/3.jpg']);
  });

  it('given a page outside the app cache, when captureScan is called, then the scan is in the cache', async () => {
    // Given
    grantPermission();
    mockScannedPages('file:///documents/1.jpg');
    const { moved } = mockFileSystem();

    // When
    const result = await captureScan();

    // Then
    expect(moved).toEqual(['file:///documents/1.jpg']);
    expect(result).toMatchObject({
      status: 'captured',
      scan: { uri: expect.stringMatching(/^file:\/\/\/cache\//) },
    });
  });

  it('given the move fails, when captureScan is called, then it deletes all files and returns unsupported', async () => {
    // Given
    grantPermission();
    mockScannedPages('file:///documents/1.jpg', 'file:///documents/2.jpg');
    const { deleted } = mockFileSystem({ moveError: new Error('disk full') });

    // When / Then
    await expect(captureScan()).resolves.toEqual({ status: 'unsupported' });
    expect(deleted).toEqual(['file:///documents/2.jpg', 'file:///documents/1.jpg']);
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  });
});

describe('captureScan with the plain camera fallback', () => {
  it('given permission granted, when the user takes a photo, then it returns the scan', async () => {
    // Given
    grantPermission();
    mockPhoto({ uri: 'file:///a.jpg', fileSize: 1234 });
    // When
    const result = await captureScan();
    // Then
    expect(result).toEqual({
      status: 'captured',
      scan: { uri: 'file:///a.jpg', name: expect.stringMatching(/^scan-\d+\.jpg$/), mimeType: 'image/jpeg', size: 1234 },
    });
    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(
      expect.objectContaining({ quality: SCAN_JPEG_QUALITY, mediaTypes: ['images'] }),
    );
  });

  it('given no fileSize, when the user takes a photo, then size comes from the file', async () => {
    // Given
    grantPermission();
    mockPhoto({ uri: 'file:///a.jpg' });
    mockFile({ size: 999 });
    // When
    const result = await captureScan();
    // Then
    expect(result).toMatchObject({ status: 'captured', scan: { size: 999 } });
  });

  it('given the camera is open, when the user cancels, then it returns canceled', async () => {
    // Given
    grantPermission();
    vi.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({ canceled: true, assets: null } as never);
    // When / Then
    await expect(captureScan()).resolves.toEqual({ status: 'canceled' });
  });

  it('given permission denied, when captureScan is called, then it returns permission_denied', async () => {
    // Given
    vi.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue({ granted: false } as never);
    // When / Then
    await expect(captureScan()).resolves.toEqual({ status: 'permission_denied' });
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  });

  it('given launchCameraAsync throws, when captureScan is called, then it returns unsupported and warns', async () => {
    // Given
    grantPermission();
    vi.mocked(ImagePicker.launchCameraAsync).mockRejectedValue(new Error('no camera'));
    // When / Then
    await expect(captureScan()).resolves.toEqual({ status: 'unsupported' });
    expect(console.warn).toHaveBeenCalledWith('Camera capture is not available.', expect.any(Error));
  });
});

describe('captureScan failures', () => {
  it('given the permission request throws, when captureScan is called, then it returns unsupported', async () => {
    // Given
    vi.mocked(ImagePicker.requestCameraPermissionsAsync).mockRejectedValue(new Error('boom'));
    // When / Then
    await expect(captureScan()).resolves.toEqual({ status: 'unsupported' });
  });

  it('given the file size read throws, when the user takes a photo, then it returns the scan with no size', async () => {
    // Given
    grantPermission();
    mockPhoto({ uri: 'file:///a.jpg' });
    vi.mocked(File).mockImplementation(function () {
      throw new Error('unreadable');
    });
    // When
    const result = await captureScan();
    // Then
    expect(result).toMatchObject({ status: 'captured', scan: { uri: 'file:///a.jpg' } });
    expect(result).toHaveProperty('scan.size', undefined);
  });
});

describe('isScanAvailable', () => {
  it('given the platform is ios, when isScanAvailable is called, then it returns true', () => {
    // Given
    const original = Platform.OS;
    Object.defineProperty(Platform, 'OS', { get: () => 'ios', configurable: true });
    // When / Then
    expect(isScanAvailable()).toBe(true);
    Object.defineProperty(Platform, 'OS', { get: () => original, configurable: true });
  });
});
