export type CapturedScan = {
  uri: string;
  name: string;
  mimeType: 'image/jpeg' | 'application/pdf';
  size?: number;
};

/** Size of the upright photo in pixels. */
export type ScanPhoto = { uri: string; width: number; height: number };

export type CropRegion = { originX: number; originY: number; width: number; height: number };

export type CropPageRequest = {
  photo: ScanPhoto;
  pageNumber: number;
  canAddPage: boolean;
  /** The camera did not open for the last Retake or Add page. */
  cameraFailed?: boolean;
};

/** `region: null` keeps the full photo. */
export type CropDecision =
  /** Finish the scan. */
  | { action: 'use'; region: CropRegion | null }
  /** Keep this page and take one more. */
  | { action: 'addPage'; region: CropRegion | null }
  | { action: 'retake' }
  /** Drop the complete scan. */
  | { action: 'cancel' };

export type CaptureScanOptions = {
  cropPage: (request: CropPageRequest) => Promise<CropDecision>;
  /** null: the limits are not known. Then the scan has one page. */
  maxPages: number | null;
  maxFileBytes: number | null;
};

export type CaptureScanResult =
  | { status: 'captured'; scan: CapturedScan }
  | { status: 'canceled' }
  | { status: 'permission_denied' }
  | { status: 'unsupported' }
  | { status: 'failed' };
