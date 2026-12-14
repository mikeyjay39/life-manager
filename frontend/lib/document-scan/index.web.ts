import type { CaptureScanResult } from './types';

export type { CapturedScan, CaptureScanResult } from './types';

export function isScanAvailable(): boolean {
  return false;
}

export async function captureScan(): Promise<CaptureScanResult> {
  return { status: 'unsupported' };
}

export async function deleteScan(_uri: string): Promise<void> {}
