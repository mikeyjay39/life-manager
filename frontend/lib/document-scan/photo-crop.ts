import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { SCAN_JPEG_QUALITY } from './scan-quality';
import type { CropRegion } from './types';

type ManipulatorContext = ReturnType<typeof ImageManipulator.manipulate>;
type RenderedImage = Awaited<ReturnType<ManipulatorContext['renderAsync']>>;

// The native objects hold the bitmap, so release them as soon as possible.
async function withRenderedImage<T>(
  uri: string,
  prepare: (context: ManipulatorContext) => void,
  use: (image: RenderedImage) => T | Promise<T>
): Promise<T> {
  const context = ImageManipulator.manipulate(uri);
  try {
    prepare(context);
    const image = await context.renderAsync();
    try {
      return await use(image);
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

// The manipulator applies the EXIF rotation, so this size agrees with cropPhoto.
// The picker's asset.width and asset.height can be the sizes before rotation.
export function readUprightSize(uri: string): Promise<{ width: number; height: number }> {
  return withRenderedImage(
    uri,
    () => {},
    ({ width, height }) => ({ width, height })
  );
}

/** Writes the region to a new JPEG in the app cache and returns its uri. */
export function cropPhoto(uri: string, region: CropRegion): Promise<string> {
  return withRenderedImage(
    uri,
    (context) => context.crop(region),
    async (image) => {
      const saved = await image.saveAsync({
        format: SaveFormat.JPEG,
        compress: SCAN_JPEG_QUALITY,
      });
      return saved.uri;
    }
  );
}
