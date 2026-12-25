import { File, Paths } from 'expo-file-system';

// Returns true only for a file under the app cache folder.
export function isInAppCache(uri: string): boolean {
  try {
    const cacheUri = Paths.cache.uri;
    const cacheRoot = cacheUri.endsWith('/') ? cacheUri : `${cacheUri}/`;
    return uri.startsWith(cacheRoot) && !uri.includes('/../');
  } catch (err: unknown) {
    // Fail safe: when the cache folder is unknown, keep the file.
    console.warn('Could not read the cache folder.', err);
    return false;
  }
}

export async function deleteCachedFile(uri: string): Promise<void> {
  // A picked file outside the cache belongs to the user. Never delete it.
  if (!isInAppCache(uri)) return;
  try {
    const file = new File(uri);
    if (!file.exists) return; // Already gone is not an error.
    file.delete();
  } catch (err: unknown) {
    console.warn('Could not delete the cached file.', err);
  }
}
