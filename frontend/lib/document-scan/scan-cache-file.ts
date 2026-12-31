import { File, Paths } from 'expo-file-system';

import { deleteCachedFile } from '@/lib/cached-file';

/** Writes one scan file into the app cache. The caller deletes it. */
export async function writeScanCacheFile(bytes: Uint8Array, extension: 'jpg' | 'pdf'): Promise<string> {
  const file = new File(Paths.cache, `scan-${Date.now()}.${extension}`);
  try {
    file.write(bytes);
  } catch (err: unknown) {
    await deleteCachedFile(file.uri);
    throw err;
  }
  return file.uri;
}
