import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { deleteCachedFile } from '@/lib/cached-file';

import { captureScan, isScanAvailable, SCAN_JPEG_QUALITY } from './index';
import { cropPhoto, readUprightSize } from './photo-crop';
import type { CaptureScanOptions, CropDecision } from './types';

vi.mock('./photo-crop', () => ({ cropPhoto: vi.fn(), readUprightSize: vi.fn() }));
vi.mock('./camera-dismissal', () => ({ waitForCameraToClose: vi.fn() }));
vi.mock('@/lib/cached-file', () => ({ deleteCachedFile: vi.fn() }));

const upright = { width: 3024, height: 4032 };
const region = { originX: 1, originY: 2, width: 30, height: 40 };

const decide = (...decisions: CropDecision[]) => {
  const cropPage = vi.fn<CaptureScanOptions['cropPage']>();
  decisions.forEach((decision) => cropPage.mockResolvedValueOnce(decision));
  return cropPage;
};
const useFullPhoto = () => decide({ action: 'use', region: null });
const scan = (cropPage = useFullPhoto()) => captureScan({ cropPage });

const deletedUris = () => vi.mocked(deleteCachedFile).mock.calls.map(([uri]) => uri);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readUprightSize).mockResolvedValue(upright);
  vi.mocked(cropPhoto).mockResolvedValue('file:///cropped.jpg');
});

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
    mockPhoto({ uri: 'file:///a.jpg' });
    mockFile({ size: 1234 });
    // When
    const result = await scan();
    // Then
    expect(result).toEqual({
      status: 'captured',
      scan: { uri: 'file:///a.jpg', name: expect.stringMatching(/^scan-\d+\.jpg$/), mimeType: 'image/jpeg', size: 1234 },
    });
    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(
      expect.objectContaining({ quality: SCAN_JPEG_QUALITY, mediaTypes: ['images'] }),
    );
  });

  it('given the camera is open, when the user cancels, then it returns canceled', async () => {
    // Given
    grantPermission();
    vi.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({ canceled: true, assets: null } as never);
    // When / Then
    await expect(scan()).resolves.toEqual({ status: 'canceled' });
  });

  it('given permission denied, when captureScan is called, then it returns permission_denied', async () => {
    // Given
    vi.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue({ granted: false } as never);
    vi.mocked(ImagePicker.launchCameraAsync).mockClear();
    // When / Then
    await expect(scan()).resolves.toEqual({ status: 'permission_denied' });
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  });

  it('given launchCameraAsync throws, when captureScan is called, then it returns unsupported and warns', async () => {
    // Given
    grantPermission();
    vi.mocked(ImagePicker.launchCameraAsync).mockRejectedValue(new Error('no camera'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // When / Then
    await expect(scan()).resolves.toEqual({ status: 'unsupported' });
    expect(warn).toHaveBeenCalled();
  });
});

describe('captureScan failures', () => {
  it('given the permission request throws, when captureScan is called, then it returns unsupported', async () => {
    // Given
    vi.mocked(ImagePicker.requestCameraPermissionsAsync).mockRejectedValue(new Error('boom'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // When / Then
    await expect(scan()).resolves.toEqual({ status: 'unsupported' });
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
    const result = await scan();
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

describe('captureScan crop step', () => {
  const takePhotos = (...uris: (string | null | Error)[]) => {
    grantPermission();
    uris.forEach((uri) => {
      const camera = vi.mocked(ImagePicker.launchCameraAsync);
      if (uri instanceof Error) camera.mockRejectedValueOnce(uri);
      else if (uri === null) camera.mockResolvedValueOnce({ canceled: true, assets: null } as never);
      else camera.mockResolvedValueOnce({ canceled: false, assets: [{ uri }] } as never);
    });
  };

  beforeEach(() => {
    vi.mocked(ImagePicker.launchCameraAsync).mockReset();
    mockFile({ size: 500 });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('given a photo, when the crop screen opens, then it gets the upright size', async () => {
    takePhotos('file:///a.jpg');
    const cropPage = useFullPhoto();

    await scan(cropPage);

    expect(cropPage).toHaveBeenCalledWith({ uri: 'file:///a.jpg', ...upright });
  });

  it('given the full rectangle, when the user confirms, then it returns the original file', async () => {
    takePhotos('file:///a.jpg');

    const result = await scan();

    expect(result).toMatchObject({ status: 'captured', scan: { uri: 'file:///a.jpg' } });
    expect(cropPhoto).not.toHaveBeenCalled();
    expect(deletedUris()).toEqual([]);
  });

  it('given a region, when the user confirms, then it returns the cropped file and deletes the original', async () => {
    takePhotos('file:///a.jpg');

    const result = await scan(decide({ action: 'use', region }));

    expect(cropPhoto).toHaveBeenCalledWith('file:///a.jpg', region);
    expect(result).toMatchObject({
      status: 'captured',
      scan: { uri: 'file:///cropped.jpg', mimeType: 'image/jpeg', size: 500 },
    });
    expect(deletedUris()).toEqual(['file:///a.jpg']);
  });

  it('given the crop screen, when the user cancels, then it deletes the photo', async () => {
    takePhotos('file:///a.jpg');

    await expect(scan(decide({ action: 'cancel' }))).resolves.toEqual({ status: 'canceled' });
    expect(deletedUris()).toEqual(['file:///a.jpg']);
  });

  it('given a retake, when the new photo arrives, then the old photo is deleted', async () => {
    takePhotos('file:///a.jpg', 'file:///b.jpg');
    const cropPage = decide({ action: 'retake' }, { action: 'use', region: null });

    const result = await scan(cropPage);

    expect(cropPage).toHaveBeenLastCalledWith({ uri: 'file:///b.jpg', ...upright });
    expect(result).toMatchObject({ scan: { uri: 'file:///b.jpg' } });
    expect(deletedUris()).toEqual(['file:///a.jpg']);
  });

  it.each([
    ['is canceled', null],
    ['fails', new Error('no camera')],
  ])('given a retake, when the camera %s, then the old photo stays', async (_name, second) => {
    takePhotos('file:///a.jpg', second);
    const cropPage = decide({ action: 'retake' }, { action: 'use', region: null });

    const result = await scan(cropPage);

    expect(cropPage).toHaveBeenLastCalledWith({ uri: 'file:///a.jpg', ...upright });
    expect(result).toMatchObject({ scan: { uri: 'file:///a.jpg' } });
    expect(deletedUris()).toEqual([]);
  });

  it('given the new photo of a retake cannot be read, then both photos are deleted and it fails', async () => {
    takePhotos('file:///a.jpg', 'file:///b.jpg');
    vi.mocked(readUprightSize)
      .mockResolvedValueOnce(upright)
      .mockRejectedValueOnce(new Error('bad image'));

    await expect(scan(decide({ action: 'retake' }))).resolves.toEqual({ status: 'failed' });
    expect(deletedUris()).toEqual(['file:///a.jpg', 'file:///b.jpg']);
  });

  it('given the photo cannot be read, then it deletes the photo and fails', async () => {
    takePhotos('file:///a.jpg');
    vi.mocked(readUprightSize).mockRejectedValue(new Error('bad image'));
    const cropPage = useFullPhoto();

    await expect(scan(cropPage)).resolves.toEqual({ status: 'failed' });
    expect(cropPage).not.toHaveBeenCalled();
    expect(deletedUris()).toEqual(['file:///a.jpg']);
  });

  it('given the crop fails, then it never returns the full photo', async () => {
    takePhotos('file:///a.jpg');
    vi.mocked(cropPhoto).mockRejectedValue(new Error('crop'));

    await expect(scan(decide({ action: 'use', region }))).resolves.toEqual({ status: 'failed' });
    expect(deletedUris()).toEqual(['file:///a.jpg']);
  });

  it('given the crop screen rejects, then it deletes the photo and fails', async () => {
    takePhotos('file:///a.jpg');
    const cropPage = vi.fn().mockRejectedValue(new Error('boom'));

    await expect(scan(cropPage)).resolves.toEqual({ status: 'failed' });
    expect(deletedUris()).toEqual(['file:///a.jpg']);
  });
});
