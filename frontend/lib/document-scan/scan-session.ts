import { deleteCachedFile } from '@/lib/cached-file';

import { takeCameraPhoto, type CameraPhotoResult } from './camera-photo';
import { capturedPdfResult, capturedResult, readFileSize } from './captured-scan';
import { cropPhoto, readUprightSize } from './photo-crop';
import { createSmallerScanJpeg } from './scan-jpeg-file';
import { createScanPdfFile } from './scan-pdf-file';
import type { CaptureScanOptions, CaptureScanResult, CropRegion, ScanPhoto } from './types';

/**
 * Runs the crop screen for each page, from the first photo to one scan file. The
 * flow diagram is at `captureScan`. The caller owns only the returned file. This
 * function deletes all other files.
 */
export async function runScanSession(
  firstUri: string,
  options: CaptureScanOptions
): Promise<CaptureScanResult> {
  // All files that this session must still delete.
  const ownedUris = new Set([firstUri]);
  try {
    return await scanPages(firstUri, ownedUris, options);
  } catch (err: unknown) {
    console.warn('Could not prepare the scan.', err);
    return { status: 'failed' };
  } finally {
    for (const uri of ownedUris) {
      await deleteCachedFile(uri);
    }
  }
}

async function scanPages(
  firstUri: string,
  ownedUris: Set<string>,
  { cropPage, maxPages, maxFileBytes }: CaptureScanOptions
): Promise<CaptureScanResult> {
  const pageUris: string[] = [];
  let photo = await measurePhoto(firstUri);
  let cameraFailed = false;
  for (;;) {
    const pageNumber = pageUris.length + 1;
    const canAddPage = maxPages !== null && pageNumber < maxPages;
    const decision = await cropPage({
      photo,
      pageNumber,
      canAddPage,
      ...(cameraFailed && { cameraFailed }),
    });
    cameraFailed = false;
    switch (decision.action) {
      case 'cancel':
        return { status: 'canceled' };
      case 'retake': {
        // A canceled or failed retake shows the same photo again.
        const retaken = await takeOwnedPhoto(ownedUris);
        cameraFailed = retaken.status === 'unsupported';
        if (retaken.status !== 'taken') break;
        await discard(photo.uri, ownedUris);
        photo = await measurePhoto(retaken.uri);
        break;
      }
      case 'addPage': {
        if (!canAddPage) break;
        // Take the next photo before the crop. Then a canceled camera changes
        // nothing, and the app cannot add the current page two times.
        const next = await takeOwnedPhoto(ownedUris);
        cameraFailed = next.status === 'unsupported';
        if (next.status !== 'taken') break;
        pageUris.push(await keepRegion(photo.uri, decision.region, ownedUris));
        photo = await measurePhoto(next.uri);
        break;
      }
      case 'use':
        pageUris.push(await keepRegion(photo.uri, decision.region, ownedUris));
        return finishScan(pageUris, maxFileBytes, ownedUris);
      default:
        decision satisfies never;
    }
  }
}

async function measurePhoto(uri: string): Promise<ScanPhoto> {
  return { uri, ...(await readUprightSize(uri)) };
}

async function takeOwnedPhoto(ownedUris: Set<string>): Promise<CameraPhotoResult> {
  const photo = await takeCameraPhoto();
  if (photo.status === 'taken') ownedUris.add(photo.uri);
  return photo;
}

async function discard(uri: string, ownedUris: Set<string>): Promise<void> {
  ownedUris.delete(uri);
  await deleteCachedFile(uri);
}

// A crop failure must never give back the full photo: the user removed parts of
// it for privacy.
async function keepRegion(
  uri: string,
  region: CropRegion | null,
  ownedUris: Set<string>
): Promise<string> {
  if (!region) return uri;
  const croppedUri = await cropPhoto(uri, region);
  ownedUris.add(croppedUri);
  await discard(uri, ownedUris);
  return croppedUri;
}

async function finishScan(
  pageUris: string[],
  maxFileBytes: number | null,
  ownedUris: Set<string>
): Promise<CaptureScanResult> {
  if (pageUris.length === 1) {
    return finishSinglePage(pageUris[0], maxFileBytes, ownedUris);
  }
  return capturedPdfResult(await createScanPdfFile(pageUris, maxFileBytes));
}

// The original stays owned when a smaller copy replaces it, so the session deletes it.
async function finishSinglePage(
  pageUri: string,
  maxFileBytes: number | null,
  ownedUris: Set<string>
): Promise<CaptureScanResult> {
  const size = readFileSize(pageUri);
  if (maxFileBytes !== null && size !== undefined && size > maxFileBytes) {
    return capturedResult(await createSmallerScanJpeg(pageUri, maxFileBytes));
  }
  ownedUris.delete(pageUri);
  return capturedResult(pageUri);
}
