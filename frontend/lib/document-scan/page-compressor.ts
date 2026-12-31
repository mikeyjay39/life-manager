import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat, type ImageManipulatorContext } from 'expo-image-manipulator';

import { deleteCachedFile } from '@/lib/cached-file';

export type CompressionLevel = {
  /** The largest width or height of the result, in pixels. */
  maxEdge: number;
  /** JPEG quality from 0 to 1. */
  quality: number;
};

/**
 * Returns the page as a smaller JPEG. It always saves the image again, also with no
 * resize: this puts the EXIF rotation into the pixels, and a PDF ignores EXIF rotation.
 */
export async function compressPage(uri: string, level: CompressionLevel): Promise<Uint8Array> {
  const context = ImageManipulator.manipulate(uri);
  try {
    const image = await renderWithin(context, level.maxEdge);
    try {
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: level.quality });
      return await readAndDelete(saved.uri);
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

// Makes a large image smaller. Never makes an image larger.
async function renderWithin(context: ImageManipulatorContext, maxEdge: number) {
  const original = await context.renderAsync();
  const { width, height } = original;
  if (Math.max(width, height) <= maxEdge) return original;
  original.release();
  return context.resize(width >= height ? { width: maxEdge } : { height: maxEdge }).renderAsync();
}

async function readAndDelete(uri: string): Promise<Uint8Array> {
  try {
    return await new File(uri).bytes();
  } finally {
    await deleteCachedFile(uri);
  }
}
