import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureScan, deleteScan, isScanAvailable, SCAN_JPEG_QUALITY } from './index';

const grantPermission = () =>
  vi.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue({ granted: true } as never);

const mockPhoto = (asset: Record<string, unknown>) =>
  vi.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({ canceled: false, assets: [asset] } as never);

const mockFile = (file: Record<string, unknown>) =>
  vi.mocked(File).mockImplementation(function () {
    return file as never;
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('captureScan', () => {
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
    vi.mocked(ImagePicker.launchCameraAsync).mockClear();
    // When / Then
    await expect(captureScan()).resolves.toEqual({ status: 'permission_denied' });
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  });

  it('given launchCameraAsync throws, when captureScan is called, then it returns unsupported and warns', async () => {
    // Given
    grantPermission();
    vi.mocked(ImagePicker.launchCameraAsync).mockRejectedValue(new Error('no camera'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // When / Then
    await expect(captureScan()).resolves.toEqual({ status: 'unsupported' });
    expect(warn).toHaveBeenCalled();
  });
});

describe('captureScan failures', () => {
  it('given the permission request throws, when captureScan is called, then it returns unsupported', async () => {
    // Given
    vi.mocked(ImagePicker.requestCameraPermissionsAsync).mockRejectedValue(new Error('boom'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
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
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // When
    const result = await captureScan();
    // Then
    expect(result).toMatchObject({ status: 'captured', scan: { uri: 'file:///a.jpg' } });
    expect(result).toHaveProperty('scan.size', undefined);
  });
});

describe('deleteScan', () => {
  it('given a scan file exists, when deleteScan is called, then the file is deleted', async () => {
    // Given
    const remove = vi.fn();
    mockFile({ exists: true, delete: remove });
    // When
    await deleteScan('file:///a.jpg');
    // Then
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('given the file is gone, when deleteScan is called, then it does not throw', async () => {
    // Given
    const remove = vi.fn();
    mockFile({ exists: false, delete: remove });
    // When / Then
    await expect(deleteScan('file:///a.jpg')).resolves.toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });

  it('given the delete fails, when deleteScan is called, then it warns and does not throw', async () => {
    // Given
    mockFile({
      exists: true,
      delete: vi.fn(() => {
        throw new Error('boom');
      }),
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // When / Then
    await expect(deleteScan('file:///a.jpg')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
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
