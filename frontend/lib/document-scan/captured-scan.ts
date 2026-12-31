import { File } from 'expo-file-system';

import type { CaptureScanResult } from './types';

export function capturedResult(uri: string): CaptureScanResult {
  return {
    status: 'captured',
    scan: { uri, name: `scan-${Date.now()}.jpg`, mimeType: 'image/jpeg', size: readFileSize(uri) },
  };
}

export function capturedPdfResult({ uri, size }: { uri: string; size: number }): CaptureScanResult {
  return {
    status: 'captured',
    scan: { uri, name: `scan-${Date.now()}.pdf`, mimeType: 'application/pdf', size },
  };
}

// An unknown size must not lose the photo: the server also checks the size.
export function readFileSize(uri: string): number | undefined {
  try {
    return new File(uri).size;
  } catch (err: unknown) {
    console.warn('Could not read the scan file size.', err);
    return undefined;
  }
}
