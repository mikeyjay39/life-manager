import { File } from 'expo-file-system';
import { ImageManipulator } from 'expo-image-manipulator';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { deleteCachedFile } from '@/lib/cached-file';

import { compressPage } from './page-compressor';

vi.mock('@/lib/cached-file', () => ({ deleteCachedFile: vi.fn() }));

const LEVEL = { maxEdge: 2000, quality: 0.7 };
const SAVED_URI = 'file:///cache/ImageManipulator/page.jpg';
const bytes = new Uint8Array([1, 2, 3]);

function mockImage(width: number, height: number) {
  const image = {
    width,
    height,
    saveAsync: vi.fn().mockResolvedValue({ uri: SAVED_URI }),
    release: vi.fn(),
  };
  const context = {
    resize: vi.fn(),
    renderAsync: vi.fn().mockResolvedValue(image),
    release: vi.fn(),
  };
  context.resize.mockReturnValue(context);
  vi.mocked(ImageManipulator.manipulate).mockReturnValue(context as never);
  return { image, context };
}

const mockRead = (read: () => Promise<Uint8Array>) =>
  vi.mocked(File).mockImplementation(function () {
    return { bytes: read } as never;
  });

beforeEach(() => {
  vi.clearAllMocks();
  mockRead(async () => bytes);
});

describe('compressPage', () => {
  it.each([
    ['a portrait page', 3000, 4000, { height: 2000 }],
    ['a landscape page', 4000, 3000, { width: 2000 }],
  ])('given %s over the max edge, when compressed, then it resizes the long edge', async (_case, width, height, size) => {
    // Given
    const { image, context } = mockImage(width, height);

    // When
    const result = await compressPage('file:///cache/a.jpg', LEVEL);

    // Then
    expect(result).toBe(bytes);
    expect(context.resize).toHaveBeenCalledWith(size);
    expect(image.saveAsync).toHaveBeenCalledWith({ format: 'jpeg', compress: 0.7 });
    expect(deleteCachedFile).toHaveBeenCalledWith(SAVED_URI);
  });

  it('given a small page, when compressed, then it does not enlarge it but saves it again', async () => {
    // Given
    const { image, context } = mockImage(800, 1000);

    // When
    await compressPage('file:///cache/a.jpg', LEVEL);

    // Then
    expect(context.resize).not.toHaveBeenCalled();
    expect(image.saveAsync).toHaveBeenCalled();
    expect(context.release).toHaveBeenCalled();
  });

  it('given the read fails, when compressed, then it deletes the temporary file and throws', async () => {
    // Given
    mockImage(800, 1000);
    mockRead(async () => {
      throw new Error('unreadable');
    });

    // When / Then
    await expect(compressPage('file:///cache/a.jpg', LEVEL)).rejects.toThrow('unreadable');
    expect(deleteCachedFile).toHaveBeenCalledWith(SAVED_URI);
  });
});
