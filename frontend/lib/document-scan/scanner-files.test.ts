import { File } from 'expo-file-system';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { deleteScannerFile, moveToCache } from './scanner-files';

const DOCUMENTS_URI = 'file:///documents/DOCUMENT_SCAN_0.jpg';

// Stands for `new File(uri)` and `new File(directory, name)`.
const mockFiles = (behavior: Record<string, unknown> = {}) => {
  const move = vi.fn();
  const remove = vi.fn();
  vi.mocked(File).mockImplementation(function (...parts: unknown[]) {
    const uri = parts
      .map((part) => (typeof part === 'string' ? part : (part as { uri: string }).uri))
      .join('');
    return { uri, exists: true, move, delete: remove, ...behavior } as never;
  });
  return { move, remove };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('deleteScannerFile', () => {
  it('given a file outside the app cache, when called, then it deletes the file', async () => {
    // Given
    const { remove } = mockFiles();

    // When
    await deleteScannerFile(DOCUMENTS_URI);

    // Then
    expect(File).toHaveBeenCalledWith(DOCUMENTS_URI);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('given a missing file, when called, then it does nothing', async () => {
    // Given
    const { remove } = mockFiles({ exists: false });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // When
    await deleteScannerFile(DOCUMENTS_URI);

    // Then
    expect(remove).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('given the delete fails, when called, then it warns and does not throw', async () => {
    // Given
    mockFiles({
      delete: () => {
        throw new Error('locked');
      },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // When / Then
    await expect(deleteScannerFile(DOCUMENTS_URI)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});

describe('moveToCache', () => {
  it('given a file in the app cache, when called, then it keeps the uri', () => {
    // Given
    const { move } = mockFiles();

    // When / Then
    expect(moveToCache('file:///cache/a.jpg')).toBe('file:///cache/a.jpg');
    expect(move).not.toHaveBeenCalled();
  });

  it('given a file outside the cache, when called, then it moves the file to a unique cache uri', () => {
    // Given
    const { move } = mockFiles();

    // When
    const first = moveToCache(DOCUMENTS_URI);
    const second = moveToCache(DOCUMENTS_URI);

    // Then
    expect(first).toMatch(/^file:\/\/\/cache\/scan-.+\.jpg$/);
    expect(second).not.toBe(first);
    expect(move).toHaveBeenCalledWith(expect.objectContaining({ uri: first }));
  });

  it('given the move fails, when called, then it throws', () => {
    // Given
    mockFiles({
      move: () => {
        throw new Error('disk full');
      },
    });

    // When / Then
    expect(() => moveToCache(DOCUMENTS_URI)).toThrow('disk full');
  });
});
