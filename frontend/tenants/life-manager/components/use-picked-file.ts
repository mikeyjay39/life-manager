import type { DocumentPickerAsset } from 'expo-document-picker';
import { useCallback, useEffect, useRef, useState } from 'react';

import { deleteCachedFile } from '@/lib/cached-file';

/**
 * Owns the attached file of a document form and its cache copy on the device.
 * The copy must stay while the form can still submit it. A failed submit keeps
 * the file, so a retry can read it again. Only these events delete the copy:
 * replace with another uri, clear, success, cancel, close, and unmount.
 * Success, cancel, and close call the setter with null.
 * The system picker can return after the host unmounts. That file is deleted at once.
 */
export function usePickedFile(): [
  DocumentPickerAsset | null,
  (next: DocumentPickerAsset | null) => void,
] {
  const [pickedFile, setPickedFile] = useState<DocumentPickerAsset | null>(null);
  const currentRef = useRef<DocumentPickerAsset | null>(null);
  const mountedRef = useRef(true);

  const replacePickedFile = useCallback((next: DocumentPickerAsset | null) => {
    if (!mountedRef.current) {
      if (next) void deleteCachedFile(next.uri);
      return;
    }
    const previous = currentRef.current;
    currentRef.current = next;
    setPickedFile(next);
    // The same uri is the same cache file. Deleting it would lose the new pick.
    if (previous && previous.uri !== next?.uri) {
      void deleteCachedFile(previous.uri);
    }
  }, []);

  useEffect(
    () => () => {
      mountedRef.current = false;
      const current = currentRef.current;
      if (current) void deleteCachedFile(current.uri);
    },
    []
  );

  return [pickedFile, replacePickedFile];
}
