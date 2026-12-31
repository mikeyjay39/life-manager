import { File } from 'expo-file-system';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { deleteCachedFile } from '@/lib/cached-file';

import { compressPage } from './page-compressor';
import { buildScanPdf } from './scan-pdf';
import { NORMAL_COMPRESSION, STRONG_COMPRESSION } from './compression-levels';
import { createScanPdfFile } from './scan-pdf-file';

vi.mock('@/lib/cached-file', () => ({ deleteCachedFile: vi.fn() }));
vi.mock('./page-compressor', () => ({ compressPage: vi.fn() }));
vi.mock('./scan-pdf', () => ({ buildScanPdf: vi.fn() }));

const PAGES = ['file:///cache/1.jpg', 'file:///cache/2.jpg'];
const write = vi.fn();

const pdfSizes = (...sizes: number[]) =>
  sizes.forEach((size) => vi.mocked(buildScanPdf).mockResolvedValueOnce(new Uint8Array(size)));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(buildScanPdf).mockReset();
  vi.mocked(compressPage).mockImplementation(async (uri) => new TextEncoder().encode(uri));
  write.mockReset();
  vi.mocked(File).mockImplementation(function (_directory: unknown, name: unknown) {
    return { uri: `file:///cache/${name as string}`, write } as never;
  });
});

describe('createScanPdfFile', () => {
  it.each([
    ['a PDF within the limit', 100],
    ['an unknown limit', null],
  ])('given %s, when created, then it uses the normal level once', async (_case, maxFileBytes) => {
    // Given
    pdfSizes(100);

    // When
    const result = await createScanPdfFile(PAGES, maxFileBytes);

    // Then
    expect(result).toEqual({ uri: expect.stringMatching(/^file:\/\/\/cache\/scan-\d+\.pdf$/), size: 100 });
    expect(vi.mocked(compressPage).mock.calls).toEqual(PAGES.map((uri) => [uri, NORMAL_COMPRESSION]));
    expect(buildScanPdf).toHaveBeenCalledWith(PAGES.map((uri) => new TextEncoder().encode(uri)));
  });

  it.each([
    ['now fits', 80],
    ['is still too large', 120],
  ])('given a PDF over the limit that %s, when created, then it writes only the strong one', async (_case, size) => {
    // Given
    pdfSizes(200, size);

    // When
    const result = await createScanPdfFile(PAGES, 100);

    // Then
    expect(result.size).toBe(size);
    expect(vi.mocked(compressPage).mock.calls.slice(2)).toEqual(PAGES.map((uri) => [uri, STRONG_COMPRESSION]));
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][0]).toHaveLength(size);
  });

  it('given the write fails, when created, then it deletes the partial file and throws', async () => {
    // Given
    pdfSizes(10);
    write.mockImplementation(() => {
      throw new Error('disk full');
    });

    // When / Then
    await expect(createScanPdfFile(PAGES, null)).rejects.toThrow('disk full');
    expect(deleteCachedFile).toHaveBeenCalledWith(expect.stringMatching(/\.pdf$/));
  });
});
