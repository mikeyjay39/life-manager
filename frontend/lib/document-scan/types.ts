export type CapturedScan = { uri: string; name: string; mimeType: 'image/jpeg'; size?: number };

/** Size of the upright photo in pixels. */
export type ScanPhoto = { uri: string; width: number; height: number };

export type CropRegion = { originX: number; originY: number; width: number; height: number };

/** `region: null` keeps the full photo. */
export type CropDecision =
  | { action: 'use'; region: CropRegion | null }
  | { action: 'retake' }
  | { action: 'cancel' };

export type CaptureScanOptions = { cropPage: (photo: ScanPhoto) => Promise<CropDecision> };

export type CaptureScanResult =
  | { status: 'captured'; scan: CapturedScan }
  | { status: 'canceled' }
  | { status: 'permission_denied' }
  | { status: 'unsupported' }
  | { status: 'failed' };
