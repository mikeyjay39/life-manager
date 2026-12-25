// The web picker makes no cache file, so there is nothing to delete.
export function isInAppCache(_uri: string): boolean {
  return false;
}

export async function deleteCachedFile(_uri: string): Promise<void> {}
