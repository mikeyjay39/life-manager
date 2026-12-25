import { File, Paths } from 'expo-file-system';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { deleteCachedFile, isInAppCache } from './index';

const mockFile = (file: Record<string, unknown>) =>
  vi.mocked(File).mockImplementation(function () {
    return file as never;
  });

const setCacheUri = (uri: string) => {
  Object.defineProperty(Paths, 'cache', { value: { uri }, configurable: true });
};

afterEach(() => {
  vi.restoreAllMocks();
  setCacheUri('file:///cache/');
});

describe('deleteCachedFile', () => {
  it('given a cached file exists, when deleteCachedFile is called, then the file is deleted once', async () => {
    // Given
    const remove = vi.fn();
    mockFile({ exists: true, delete: remove });
    // When
    await deleteCachedFile('file:///cache/DocumentPicker/a.pdf');
    // Then
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('given the file is gone, when deleteCachedFile is called, then it does not throw', async () => {
    // Given
    const remove = vi.fn();
    mockFile({ exists: false, delete: remove });
    // When / Then
    await expect(deleteCachedFile('file:///cache/a.pdf')).resolves.toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });

  it('given the delete fails, when deleteCachedFile is called, then it warns and does not throw', async () => {
    // Given
    mockFile({
      exists: true,
      delete: vi.fn(() => {
        throw new Error('boom');
      }),
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // When / Then
    await expect(deleteCachedFile('file:///cache/a.pdf')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('given a uri outside the cache, when deleteCachedFile is called, then the file is kept', async () => {
    // Given
    const remove = vi.fn();
    mockFile({ exists: true, delete: remove });
    vi.mocked(File).mockClear();
    // When
    await deleteCachedFile('file:///storage/Download/a.pdf');
    // Then
    expect(File).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('given a uri with a parent segment, when deleteCachedFile is called, then the file is kept', async () => {
    // Given
    const remove = vi.fn();
    mockFile({ exists: true, delete: remove });
    // When
    await deleteCachedFile('file:///cache/../Download/a.pdf');
    // Then
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('isInAppCache', () => {
  it('given a cache root with no trailing slash, when a sibling folder is checked, then it is not in the cache', () => {
    // Given
    setCacheUri('file:///cache');
    // When / Then
    expect(isInAppCache('file:///cache-other/a.pdf')).toBe(false);
    expect(isInAppCache('file:///cache/a.pdf')).toBe(true);
  });

  it('given the cache folder cannot be read, when isInAppCache is called, then it warns and returns false', () => {
    // Given
    Object.defineProperty(Paths, 'cache', {
      get: () => {
        throw new Error('no cache');
      },
      configurable: true,
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // When / Then
    expect(isInAppCache('file:///cache/a.pdf')).toBe(false);
    expect(warn).toHaveBeenCalled();
  });
});
