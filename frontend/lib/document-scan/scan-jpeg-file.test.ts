import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NORMAL_COMPRESSION, STRONG_COMPRESSION } from './compression-levels';
import { compressPage } from './page-compressor';
import { writeScanCacheFile } from './scan-cache-file';
import { createSmallerScanJpeg } from './scan-jpeg-file';

vi.mock('./page-compressor', () => ({ compressPage: vi.fn() }));
vi.mock('./scan-cache-file', () => ({ writeScanCacheFile: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(writeScanCacheFile).mockResolvedValue('file:///cache/small.jpg');
});

describe('createSmallerScanJpeg', () => {
  it.each([
    ['fits at the normal level', 100, [NORMAL_COMPRESSION]],
    ['is too large at the normal level', 2000, [NORMAL_COMPRESSION, STRONG_COMPRESSION]],
  ])('given a page that %s, then it uses the necessary levels', async (_case, size, levels) => {
    vi.mocked(compressPage).mockResolvedValue(new Uint8Array(size));

    await expect(createSmallerScanJpeg('file:///cache/1.jpg', 1000)).resolves.toBe('file:///cache/small.jpg');

    expect(vi.mocked(compressPage).mock.calls.map(([, level]) => level)).toEqual(levels);
  });
});
