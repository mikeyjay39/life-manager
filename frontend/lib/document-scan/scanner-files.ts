import { File, Paths } from 'expo-file-system';

import { isInAppCache } from '@/lib/cached-file';

// The scanner can write outside the app cache (iOS writes to Documents), and
// deleteCachedFile refuses such a file on purpose. Use this only for scanner output.
export async function deleteScannerFile(uri: string): Promise<void> {
  try {
    const file = new File(uri);
    if (!file.exists) return; // Already gone is not an error.
    file.delete();
  } catch (err: unknown) {
    console.warn('Could not delete the scanner file.', err);
  }
}

// Returns the uri of the file in the app cache, so that deleteCachedFile can delete it.
export function moveToCache(uri: string): string {
  if (isInAppCache(uri)) return uri;
  const uniquePart = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const destination = new File(Paths.cache, `scan-${uniquePart}.jpg`);
  new File(uri).move(destination);
  return destination.uri;
}
