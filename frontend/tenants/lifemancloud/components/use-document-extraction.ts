import { useCallback, useEffect, useRef, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import type { DocumentPickerAsset } from 'expo-document-picker';
import type { ManagerFeedbackState } from '@/components/ui/manager-feedback';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api/client';
import type { ExtractedDocumentFieldsDto, ExtractionLimitsDto } from '@/lib/api/types';
import { deleteCachedFile } from '@/lib/cached-file';
import { captureScan, isScanAvailable, type CapturedScan } from '@/lib/document-scan';
import {
  describeExtractOrigin,
  extractErrorMessage,
  parseExtractErrorBody,
  parseExtractResponse,
  parseExtractionLimits,
  type ExtractOrigin,
} from './document-create-form-utils';

const EXTRACT_FILE_TYPES = ['image/*', 'application/pdf'];
const BYTES_PER_MEGABYTE = 1024 * 1024;

const CAMERA_PERMISSION_MESSAGE =
  'Camera access is off. To scan a document, allow the camera for Lifemancloud in your device Settings.';
const SCAN_UNSUPPORTED_MESSAGE = 'Scanning is not available on this device.';
const SCAN_FAILED_MESSAGE = 'The scan could not be prepared. Try again.';

/** One file to send to POST /documents/extract. */
type ExtractSource = {
  uri: string;
  name: string;
  mimeType?: string;
  size?: number;
  file?: File;
  origin: ExtractOrigin;
  /** Shown when the server answers, because only then the file was sent. */
  notice?: string;
};

function extractSourceFromAsset(asset: DocumentPickerAsset): ExtractSource {
  return {
    uri: asset.uri,
    name: asset.name,
    mimeType: asset.mimeType,
    size: asset.size ?? asset.file?.size,
    file: asset.file,
    origin: { kind: 'file', fileName: asset.name },
  };
}

function skippedPagesNotice(sentPageCount: number, skippedPageCount: number): string {
  const sent = sentPageCount === 1 ? 'page was' : `${sentPageCount} pages were`;
  const skipped = skippedPageCount === 1 ? 'page was' : 'pages were';
  return `Only the first ${sent} sent. ${skippedPageCount} ${skipped} not sent.`;
}

function extractSourceFromScan(scan: CapturedScan, maxPages: number | null): ExtractSource {
  // Pages are skipped only when there is a limit, and then the file has that many pages.
  const notice =
    maxPages !== null && scan.skippedPageCount > 0
      ? skippedPagesNotice(maxPages, scan.skippedPageCount)
      : undefined;
  return {
    notice,
    uri: scan.uri,
    name: scan.name,
    mimeType: scan.mimeType,
    size: scan.size,
    origin: { kind: 'scan' },
  };
}

// A picked file name keeps its exact case. Only the scan text gets a capital letter.
function describeAtSentenceStart(origin: ExtractOrigin): string {
  const description = describeExtractOrigin(origin);
  return origin.kind === 'scan'
    ? description.charAt(0).toUpperCase() + description.slice(1)
    : description;
}

export function appendPickedFile(
  formData: FormData,
  asset: Pick<ExtractSource, 'uri' | 'name' | 'mimeType' | 'file'>
) {
  if (asset.file) {
    formData.append('file', asset.file);
    return;
  }
  formData.append('file', {
    uri: asset.uri,
    name: asset.name,
    type: asset.mimeType ?? 'application/octet-stream',
  } as any);
}

function fileTooLargeMessage(
  source: ExtractSource,
  limits: ExtractionLimitsDto | null
): string | null {
  if (!limits || source.size == null || source.size <= limits.max_file_bytes) {
    return null;
  }
  const maxMegabytes = Number((limits.max_file_bytes / BYTES_PER_MEGABYTE).toFixed(1));
  return `${describeAtSentenceStart(source.origin)} is larger than ${maxMegabytes} MB.`;
}

function extractionLimitsHint(limits: ExtractionLimitsDto | null): string | null {
  if (!limits) {
    return null;
  }
  if (limits.remaining_today === 0) {
    return 'No extractions left today';
  }
  return `${limits.remaining_today} of ${limits.daily_limit_per_user} extractions left today`;
}

/** The form applies the fields to its own state and returns the banner to show. */
export type ExtractedFieldsHandler = (
  fields: ExtractedDocumentFieldsDto,
  origin: ExtractOrigin
) => ManagerFeedbackState;

export type UseDocumentExtractionOptions = {
  /** Called after a 200 response. Kept in a ref, so it may read the latest form values. */
  onFieldsExtracted: ExtractedFieldsHandler;
  /** True while the form saves; blocks new extractions. */
  blocked: boolean;
};

export type DocumentExtraction = {
  /** True while a request of the current form runs. False after reset(). */
  extracting: boolean;
  /** True while any request runs, also one that reset() left behind. */
  busy: boolean;
  /** The source of the request that `extracting` reports. */
  activeSource: ExtractOrigin['kind'] | null;
  limits: ExtractionLimitsDto | null;
  limitsHint: string | null;
  noExtractionsLeft: boolean;
  scanAvailable: boolean;
  feedback: ManagerFeedbackState;
  /** Says which scanned pages were not sent. Separate from the banner, which can be null. */
  scanNotice: string | null;
  dismissFeedback: () => void;
  showFeedback: (feedback: ManagerFeedbackState) => void;
  reloadLimits: () => Promise<void>;
  extractFromFile: () => Promise<void>;
  scanDocument: () => Promise<void>;
  /** Clears the banner, the notice, and `extracting`. Deletes the scan unless a request is in flight. */
  reset: () => void;
  /** Deletes the current scan unless a request is in flight. Keeps the banner. */
  discardScan: () => void;
};

/**
 * Extract From File and Scan Document for the create form and the edit form.
 * GET /documents/extract/limits runs when the host component mounts, and on reloadLimits().
 *
 * ```
 * Form        Hook                 Picker/Camera     API                 deleteCachedFile
 *  |--press-->|                         |               |                    |
 *  |          |--busy or blocked? return                |                    |
 *  |          |--clear banner, notice   |               |                    |
 *  |          |--scan: busy             |               |                    |
 *  |          |--pick / captureScan(limits)------------>|                    |
 *  |          |<--asset | scan | canceled | denied | failed                  |
 *  |          |--too large? error banner (scan: delete)-------------------->|
 *  |          |--POST /documents/extract (file part)--->|                    |
 *  |          |<--200 { fields, limits } | error body    |                    |
 *  |          |--unmounted? skip all. Apply limits.     |                    |
 *  |          |--stale (reset)? skip fields and banner  |                    |
 *  |<-notice--|  (scan with skipped pages)              |                    |
 *  |<--onFieldsExtracted(fields, origin)--|               |                    |
 *  |--banner->|                         |               |                    |
 *  |          |--stale pick (reset, unmount)? delete the asset, no request ->|
 *  |          |--request ends: extract file or scan ----------------------->|
 *  |--reset()-|--clear banner, notice; no request in flight? ---------------------->|
 *  |--unmount-|--no request in flight? ------------------------------------>|
 * ```
 * The extract file and the scan are not the attached file of the document.
 */
export function useDocumentExtraction({
  onFieldsExtracted,
  blocked,
}: UseDocumentExtractionOptions): DocumentExtraction {
  const { token, handleUnauthorized } = useAuth();
  const [busy, setBusy] = useState(false);
  const [activeSource, setActiveSource] = useState<ExtractOrigin['kind'] | null>(null);
  const [limits, setLimits] = useState<ExtractionLimitsDto | null>(null);
  const [feedback, setFeedback] = useState<ManagerFeedbackState>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const extractingRef = useRef(false);
  const scanUriRef = useRef<string | null>(null);
  const onFieldsExtractedRef = useRef(onFieldsExtracted);
  // The edit form closes or switches document without unmounting its host.
  // reset() bumps this counter, so a run that began earlier skips its state updates.
  const generationRef = useRef(0);
  const noExtractionsLeft = limits?.remaining_today === 0;

  useEffect(() => {
    onFieldsExtractedRef.current = onFieldsExtracted;
  }, [onFieldsExtracted]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const deleteCurrentScan = useCallback(() => {
    const uri = scanUriRef.current;
    scanUriRef.current = null;
    if (uri) {
      void deleteCachedFile(uri);
    }
  }, []);

  // Deleting the file during an upload can break the request. The in-flight
  // scan flow deletes it when the request ends.
  const discardScan = useCallback(() => {
    if (!extractingRef.current) {
      deleteCurrentScan();
    }
  }, [deleteCurrentScan]);

  useEffect(() => discardScan, [discardScan]);

  const loadExtractionLimits = useCallback(async () => {
    if (!token) {
      return;
    }
    try {
      const response = await apiFetch('/documents/extract/limits', {
        headers: { Authorization: `Bearer ${token}` },
        onUnauthorized: handleUnauthorized,
      });
      const bodyText = await response.text();
      if (!mountedRef.current) {
        return;
      }
      const loaded = response.ok ? parseExtractionLimits(bodyText) : null;
      if (!loaded) {
        console.warn(`Extraction limits unavailable (status ${response.status}).`);
      }
      setLimits(loaded);
    } catch (err: unknown) {
      // The backend still enforces the limits, so the button stays enabled.
      console.warn('Extraction limits request failed.', err);
      if (mountedRef.current) {
        setLimits(null);
      }
    }
  }, [token, handleUnauthorized]);

  useEffect(() => {
    void loadExtractionLimits();
  }, [loadExtractionLimits]);

  const reset = useCallback(() => {
    generationRef.current += 1;
    setFeedback(null);
    setScanNotice(null);
    setActiveSource(null);
    discardScan();
  }, [discardScan]);

  const sendExtractRequest = async (
    source: ExtractSource,
    authToken: string,
    generation: number
  ) => {
    const formData = new FormData();
    appendPickedFile(formData, source);
    const response = await apiFetch('/documents/extract', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: formData,
      onUnauthorized: handleUnauthorized,
    });
    const bodyText = await response.text();
    if (!mountedRef.current) {
      return;
    }
    // The server uses a unit also for a stale request, so its limits still apply.
    const stale = generation !== generationRef.current;
    if (!stale) {
      setScanNotice(source.notice ?? null);
    }
    if (!response.ok) {
      // Errors after the daily reserve carry the new limits; earlier errors
      // did not change the count, so the current limits stay.
      const errorBody = parseExtractErrorBody(bodyText);
      if (errorBody?.limits) {
        setLimits(errorBody.limits);
      }
      if (stale) {
        return;
      }
      setFeedback({
        tone: 'error',
        message: extractErrorMessage(errorBody, response.status),
      });
      return;
    }
    const extracted = parseExtractResponse(bodyText);
    if (extracted) {
      setLimits(extracted.limits);
    }
    if (stale) {
      return;
    }
    if (!extracted) {
      setFeedback({ tone: 'error', message: 'The extraction response could not be read.' });
      return;
    }
    setFeedback(onFieldsExtractedRef.current(extracted.fields, source.origin));
  };

  const extractFromSource = async (
    source: ExtractSource,
    authToken: string,
    generation: number
  ) => {
    const tooLarge = fileTooLargeMessage(source, limits);
    if (tooLarge) {
      setFeedback({ tone: 'error', message: tooLarge });
      return;
    }
    setBusy(true);
    setActiveSource(source.origin.kind);
    try {
      await sendExtractRequest(source, authToken, generation);
    } catch (err: unknown) {
      console.error(err);
      if (mountedRef.current && generation === generationRef.current) {
        const message = err instanceof Error ? err.message : 'Something went wrong';
        setFeedback({ tone: 'error', message });
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
        setActiveSource(null);
      }
    }
  };

  const runFileExtraction = async (authToken: string, generation: number) => {
    const result = await DocumentPicker.getDocumentAsync({
      type: EXTRACT_FILE_TYPES,
      copyToCacheDirectory: true,
      multiple: false,
    });
    const asset = result.canceled ? null : result.assets?.[0];
    if (!asset) return;
    if (!mountedRef.current || generation !== generationRef.current) {
      void deleteCachedFile(asset.uri);
      return;
    }
    try {
      await extractFromSource(extractSourceFromAsset(asset), authToken, generation);
    } finally {
      // Delete only after the request ends. Deleting during the upload can break it.
      void deleteCachedFile(asset.uri);
    }
  };

  const captureAndExtractScan = async (authToken: string, generation: number) => {
    const maxPages = limits?.max_pdf_pages ?? null;
    const result = await captureScan({ maxPages, maxFileBytes: limits?.max_file_bytes ?? null });
    const { status } = result;
    const stale = !mountedRef.current || generation !== generationRef.current;
    if (stale) {
      if (result.status === 'captured') {
        void deleteCachedFile(result.scan.uri);
      }
      return;
    }
    switch (status) {
      case 'canceled':
        return;
      case 'permission_denied':
        setFeedback({ tone: 'error', message: CAMERA_PERMISSION_MESSAGE });
        return;
      case 'unsupported':
        setFeedback({ tone: 'error', message: SCAN_UNSUPPORTED_MESSAGE });
        return;
      case 'failed':
        setFeedback({ tone: 'error', message: SCAN_FAILED_MESSAGE });
        return;
      case 'captured':
        scanUriRef.current = result.scan.uri;
        try {
          const source = extractSourceFromScan(result.scan, maxPages);
          await extractFromSource(source, authToken, generation);
        } finally {
          deleteCurrentScan();
        }
        return;
      default: status satisfies never;
    }
  };

  // Busy starts before the capture: the app builds the PDF after the scanner closes.
  const runScanExtraction = async (authToken: string, generation: number) => {
    setBusy(true);
    setActiveSource('scan');
    try {
      await captureAndExtractScan(authToken, generation);
    } finally {
      if (mountedRef.current) {
        setBusy(false);
        setActiveSource(null);
      }
    }
  };

  const runExclusiveExtraction = async (
    work: (authToken: string, generation: number) => Promise<void>
  ) => {
    // The ref blocks a second click before the `extracting` state renders.
    if (extractingRef.current || blocked) {
      return;
    }
    extractingRef.current = true;
    setFeedback(null);
    setScanNotice(null);
    try {
      if (!token) {
        setFeedback({ tone: 'error', message: 'No authentication token available.' });
        return;
      }
      await work(token, generationRef.current);
    } finally {
      extractingRef.current = false;
    }
  };

  return {
    extracting: activeSource !== null,
    busy,
    activeSource,
    limits,
    limitsHint: extractionLimitsHint(limits),
    noExtractionsLeft,
    scanAvailable: isScanAvailable(),
    feedback,
    scanNotice,
    dismissFeedback: () => setFeedback(null),
    showFeedback: setFeedback,
    reloadLimits: loadExtractionLimits,
    extractFromFile: () => runExclusiveExtraction(runFileExtraction),
    scanDocument: () => runExclusiveExtraction(runScanExtraction),
    reset,
    discardScan,
  };
}
