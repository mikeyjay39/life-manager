import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { deleteCachedFile } from '@/lib/cached-file';

import { captureScan, isScanAvailable, SCAN_JPEG_QUALITY } from './index';
import { cropPhoto, readUprightSize } from './photo-crop';
import { createSmallerScanJpeg } from './scan-jpeg-file';
import { createScanPdfFile } from './scan-pdf-file';
import type { CaptureScanOptions, CropDecision } from './types';

vi.mock('./photo-crop', () => ({ cropPhoto: vi.fn(), readUprightSize: vi.fn() }));
vi.mock('./scan-jpeg-file', () => ({ createSmallerScanJpeg: vi.fn() }));
vi.mock('./scan-pdf-file', () => ({ createScanPdfFile: vi.fn() }));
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
const scan = (cropPage = useFullPhoto(), maxPages: number | null = null) =>
  captureScan({ cropPage, maxPages, maxFileBytes: 1000 });

const deletedUris = () => vi.mocked(deleteCachedFile).mock.calls.map(([uri]) => uri);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readUprightSize).mockResolvedValue(upright);
  vi.mocked(cropPhoto).mockResolvedValue('file:///cropped.jpg');
  vi.mocked(createScanPdfFile).mockResolvedValue({ uri: 'file:///scan.pdf', size: 700 });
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
    mockFile({ size: 900 });
    // When
    const result = await scan();
    // Then
    expect(result).toEqual({
      status: 'captured',
      scan: { uri: 'file:///a.jpg', name: expect.stringMatching(/^scan-\d+\.jpg$/), mimeType: 'image/jpeg', size: 900 },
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

    expect(cropPage).toHaveBeenCalledWith({
      photo: { uri: 'file:///a.jpg', ...upright },
      pageNumber: 1,
      canAddPage: false,
    });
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

    expect(cropPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ photo: { uri: 'file:///b.jpg', ...upright }, pageNumber: 1 })
    );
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

    expect(cropPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ photo: { uri: 'file:///a.jpg', ...upright }, pageNumber: 1 })
    );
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

  describe('more than one page', () => {
    const addPage: CropDecision = { action: 'addPage', region: null };
    const use: CropDecision = { action: 'use', region: null };
    const pageUri = (page: number) => `file:///${page}.jpg`;
    const takePages = (count: number) =>
      takePhotos(...Array.from({ length: count }, (_, index) => pageUri(index + 1)));
    const requests = (cropPage: ReturnType<typeof decide>) =>
      cropPage.mock.calls.map(([{ photo, pageNumber, canAddPage }]) => [
        photo.uri,
        pageNumber,
        canAddPage,
      ]);

    it('given 3 pages, when the user finishes, then it returns one PDF of the pages in order', async () => {
      takePages(3);
      const cropPage = decide(addPage, addPage, use);

      const result = await scan(cropPage, 5);

      expect(result).toEqual({
        status: 'captured',
        scan: {
          uri: 'file:///scan.pdf',
          name: expect.stringMatching(/^scan-\d+\.pdf$/),
          mimeType: 'application/pdf',
          size: 700,
        },
      });
      expect(createScanPdfFile).toHaveBeenCalledWith([1, 2, 3].map(pageUri), 1000);
      expect(requests(cropPage)).toEqual([
        [pageUri(1), 1, true],
        [pageUri(2), 2, true],
        [pageUri(3), 3, true],
      ]);
      expect(deletedUris()).toEqual([1, 2, 3].map(pageUri));
    });

    it('given cropped pages, then the PDF has the crops and the originals are deleted', async () => {
      takePages(2);
      vi.mocked(cropPhoto)
        .mockResolvedValueOnce('file:///crop-1.jpg')
        .mockResolvedValueOnce('file:///crop-2.jpg');

      await scan(decide({ action: 'addPage', region }, { action: 'use', region }), 5);

      expect(createScanPdfFile).toHaveBeenCalledWith(['file:///crop-1.jpg', 'file:///crop-2.jpg'], 1000);
      expect(deletedUris()).toEqual([pageUri(1), pageUri(2), 'file:///crop-1.jpg', 'file:///crop-2.jpg']);
    });

    it('given a limit of 5, when the user is on page 5, then it cannot add a page', async () => {
      takePages(6);
      const cropPage = decide(addPage, addPage, addPage, addPage, addPage, use);

      await scan(cropPage, 5);

      expect(requests(cropPage).slice(4)).toEqual([
        [pageUri(5), 5, false],
        [pageUri(5), 5, false],
      ]);
      expect(ImagePicker.launchCameraAsync).toHaveBeenCalledTimes(5);
      expect(createScanPdfFile).toHaveBeenCalledWith([1, 2, 3, 4, 5].map(pageUri), 1000);
    });

    it('given unknown limits, then it cannot add a page and one page is a JPEG', async () => {
      takePages(2);
      const cropPage = decide(addPage, use);

      const result = await scan(cropPage, null);

      expect(requests(cropPage)).toEqual([
        [pageUri(1), 1, false],
        [pageUri(1), 1, false],
      ]);
      expect(result).toMatchObject({ scan: { uri: pageUri(1), mimeType: 'image/jpeg' } });
      expect(createScanPdfFile).not.toHaveBeenCalled();
      expect(ImagePicker.launchCameraAsync).toHaveBeenCalledTimes(1);
    });

    it('given one page, when the user finishes, then it builds no PDF', async () => {
      takePages(1);

      const result = await scan(decide(use), 5);

      expect(result).toMatchObject({ scan: { mimeType: 'image/jpeg' } });
      expect(createScanPdfFile).not.toHaveBeenCalled();
      expect(deletedUris()).toEqual([]);
    });

    it('given one page over the size limit, then it returns a smaller copy and deletes the photo', async () => {
      takePages(1);
      mockFile({ size: 5000 });
      vi.mocked(createSmallerScanJpeg).mockResolvedValue('file:///small.jpg');

      const result = await scan(decide(use), 5);

      expect(createSmallerScanJpeg).toHaveBeenCalledWith(pageUri(1), 1000);
      expect(result).toMatchObject({ scan: { uri: 'file:///small.jpg', mimeType: 'image/jpeg' } });
      expect(deletedUris()).toEqual([pageUri(1)]);
    });

    it.each([
      ['Add page', addPage],
      ['Retake', { action: 'retake' } as const],
    ])('given %s, when the camera fails, then the next request says so', async (_name, decision) => {
      takePhotos(pageUri(1), new Error('no camera'));
      const cropPage = decide(decision, use);

      await scan(cropPage, 5);

      expect(cropPage.mock.calls.map(([request]) => request.cameraFailed)).toEqual([undefined, true]);
    });

    it('given page 3, when the user cancels, then it deletes all pages', async () => {
      takePages(3);

      const result = await scan(decide(addPage, addPage, { action: 'cancel' }), 5);

      expect(result).toEqual({ status: 'canceled' });
      expect(deletedUris()).toEqual([1, 2, 3].map(pageUri));
    });

    it.each([
      ['is canceled', null],
      ['fails', new Error('no camera')],
    ])('given Add page, when the camera %s, then the same page stays one time', async (_name, second) => {
      takePhotos(pageUri(1), second, pageUri(2));
      const cropPage = decide(addPage, addPage, use);

      await scan(cropPage, 5);

      expect(requests(cropPage)).toEqual([
        [pageUri(1), 1, true],
        [pageUri(1), 1, true],
        [pageUri(2), 2, true],
      ]);
      expect(createScanPdfFile).toHaveBeenCalledWith([pageUri(1), pageUri(2)], 1000);
    });

    it('given page 2, when the user retakes it, then page 1 stays', async () => {
      takePages(3);

      await scan(decide(addPage, { action: 'retake' }, use), 5);

      expect(createScanPdfFile).toHaveBeenCalledWith([pageUri(1), pageUri(3)], 1000);
      expect(deletedUris()).toEqual([pageUri(2), pageUri(1), pageUri(3)]);
    });

    it('given the crop of page 2 fails, then it deletes all files and fails', async () => {
      takePages(2);
      vi.mocked(cropPhoto).mockRejectedValue(new Error('crop'));

      const result = await scan(decide(addPage, { action: 'use', region }), 5);

      expect(result).toEqual({ status: 'failed' });
      expect(deletedUris()).toEqual([pageUri(1), pageUri(2)]);
      expect(createScanPdfFile).not.toHaveBeenCalled();
    });

    it('given the crop fails on Add page, then it also deletes the next photo', async () => {
      takePages(2);
      vi.mocked(cropPhoto).mockRejectedValue(new Error('crop'));

      const result = await scan(decide({ action: 'addPage', region }), 5);

      expect(result).toEqual({ status: 'failed' });
      expect(deletedUris()).toEqual([pageUri(1), pageUri(2)]);
    });

    it('given the next photo cannot be read, then it deletes all files and fails', async () => {
      takePages(2);
      vi.mocked(readUprightSize)
        .mockResolvedValueOnce(upright)
        .mockRejectedValueOnce(new Error('bad image'));

      await expect(scan(decide(addPage), 5)).resolves.toEqual({ status: 'failed' });
      expect(deletedUris()).toEqual([pageUri(1), pageUri(2)]);
    });

    it('given the PDF cannot be built, then it deletes all pages and fails', async () => {
      takePages(3);
      vi.mocked(createScanPdfFile).mockRejectedValue(new Error('no memory'));

      const result = await scan(decide(addPage, addPage, use), 5);

      expect(result).toEqual({ status: 'failed' });
      expect(deletedUris()).toEqual([1, 2, 3].map(pageUri));
    });
  });
});
