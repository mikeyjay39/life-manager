export type CapturedScan = { uri: string; name: string; mimeType: 'image/jpeg'; size?: number };

export type CaptureScanResult =
  | { status: 'captured'; scan: CapturedScan }
  | { status: 'canceled' }
  | { status: 'permission_denied' }
  | { status: 'unsupported' };
