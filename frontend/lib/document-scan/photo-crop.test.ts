import { ImageManipulator } from 'expo-image-manipulator';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { cropPhoto, readUprightSize } from './photo-crop';
import { SCAN_JPEG_QUALITY } from './scan-quality';

const region = { originX: 1, originY: 2, width: 3, height: 4 };

function mockManipulator() {
  const image = {
    width: 3024,
    height: 4032,
    saveAsync: vi.fn().mockResolvedValue({ uri: 'file:///cache/cropped.jpg' }),
    release: vi.fn(),
  };
  const context = {
    crop: vi.fn().mockReturnThis(),
    renderAsync: vi.fn().mockResolvedValue(image),
    release: vi.fn(),
  };
  vi.mocked(ImageManipulator.manipulate).mockReturnValue(context as never);
  return { image, context };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('readUprightSize', () => {
  it('given a photo, then it returns the rendered size and releases', async () => {
    const { image, context } = mockManipulator();

    await expect(readUprightSize('file:///cache/a.jpg')).resolves.toEqual({
      width: 3024,
      height: 4032,
    });
    expect(ImageManipulator.manipulate).toHaveBeenCalledWith('file:///cache/a.jpg');
    expect(image.release).toHaveBeenCalled();
    expect(context.release).toHaveBeenCalled();
  });

  it('given the render fails, then it releases the context and rejects', async () => {
    const { context } = mockManipulator();
    context.renderAsync.mockRejectedValue(new Error('bad image'));

    await expect(readUprightSize('file:///cache/a.jpg')).rejects.toThrow('bad image');
    expect(context.release).toHaveBeenCalled();
  });
});

describe('cropPhoto', () => {
  it('given a region, then it saves a cropped JPEG and releases', async () => {
    const { image, context } = mockManipulator();

    await expect(cropPhoto('file:///cache/a.jpg', region)).resolves.toBe(
      'file:///cache/cropped.jpg'
    );
    expect(context.crop).toHaveBeenCalledWith(region);
    expect(image.saveAsync).toHaveBeenCalledWith({ format: 'jpeg', compress: SCAN_JPEG_QUALITY });
    expect(image.release).toHaveBeenCalled();
    expect(context.release).toHaveBeenCalled();
  });

  it('given the save fails, then it releases and rejects', async () => {
    const { image, context } = mockManipulator();
    image.saveAsync.mockRejectedValue(new Error('disk full'));

    await expect(cropPhoto('file:///cache/a.jpg', region)).rejects.toThrow('disk full');
    expect(image.release).toHaveBeenCalled();
    expect(context.release).toHaveBeenCalled();
  });
});
