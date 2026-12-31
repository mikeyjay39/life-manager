import type { CaptureScanOptions, CaptureScanResult } from './types';

export type { CapturedScan, CaptureScanOptions, CaptureScanResult } from './types';

export function isScanAvailable(): boolean {
  return false;
}

export async function captureScan(_options: CaptureScanOptions): Promise<CaptureScanResult> {
  return { status: 'unsupported' };
}
