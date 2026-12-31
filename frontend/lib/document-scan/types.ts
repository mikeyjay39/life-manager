export type CaptureScanOptions = {
  /** null: the limits are unknown, so the server applies its limits. */
  maxPages: number | null;
  maxFileBytes: number | null;
};

export type CapturedScan = {
  uri: string;
  name: string;
  mimeType: 'image/jpeg' | 'application/pdf';
  size?: number;
  /** Pages that the user scanned but that are not in the file. */
  skippedPageCount: number;
};

export type CaptureScanResult =
  | { status: 'captured'; scan: CapturedScan }
  | { status: 'canceled' }
  | { status: 'permission_denied' }
  | { status: 'unsupported' }
  /** The user scanned the pages, but the app could not build the file. */
  | { status: 'failed' };
