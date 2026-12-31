import { TurboModuleRegistry } from 'react-native';

import { SCAN_JPEG_QUALITY } from './scan-quality';

export type PageScanResult =
  | { status: 'scanned'; uris: string[] }
  | { status: 'canceled' }
  | { status: 'unavailable' };

// Opens the system document scanner, which finds, crops, and straightens each page.
export async function scanPages(maxPages: number | null): Promise<PageScanResult> {
  // Expo Go has no native scanner. The package throws at import then, and Metro reports
  // a module load error as fatal, also inside a try. So ask for the native module first.
  if (!TurboModuleRegistry.get('DocumentScanner')) return { status: 'unavailable' };

  try {
    // A static import is wrong: it would break the whole app without the native module.
    const { default: DocumentScanner, ResponseType } = await import(
      'react-native-document-scanner-plugin'
    );
    const response = await DocumentScanner.scanDocument({
      croppedImageQuality: SCAN_JPEG_QUALITY * 100,
      // With no value, the native module sets no page limit.
      ...(maxPages === null ? {} : { maxNumDocuments: maxPages }),
      responseType: ResponseType.ImageFilePath,
    });
    const paths = response.scannedImages ?? [];
    if (response.status === 'cancel' || paths.length === 0) return { status: 'canceled' };
    return { status: 'scanned', uris: paths.map(toFileUri) };
  } catch (err: unknown) {
    console.warn('The document scanner is not available.', err);
    return { status: 'unavailable' };
  }
}

function toFileUri(path: string): string {
  return path.startsWith('/') ? `file://${path}` : path;
}
