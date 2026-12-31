import { File } from 'expo-file-system';

import type { CaptureScanResult } from './types';

// The scanner (ML Kit, VisionKit) and the expo-image-picker camera all write JPEG
// on iOS and Android. So this module adds no image converter. The backend rejects HEIC with 400.
export function capturedResult(
  uri: string,
  { knownSize, skippedPageCount = 0 }: { knownSize?: number; skippedPageCount?: number } = {}
): CaptureScanResult {
  return {
    status: 'captured',
    scan: {
      uri,
      name: `scan-${Date.now()}.jpg`,
      mimeType: 'image/jpeg',
      size: knownSize ?? readFileSize(uri),
      skippedPageCount,
    },
  };
}

// An unknown size must not lose the photo: the server also checks the size.
function readFileSize(uri: string): number | undefined {
  try {
    return new File(uri).size;
  } catch (err: unknown) {
    console.warn('Could not read the scan file size.', err);
    return undefined;
  }
}
