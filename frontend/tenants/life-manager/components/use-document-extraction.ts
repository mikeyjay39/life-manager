import { useCallback, useEffect, useRef, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import type { DocumentPickerAsset } from 'expo-document-picker';
import type { ManagerFeedbackState } from '@/components/ui/manager-feedback';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api/client';
import type { ExtractedDocumentFieldsDto, ExtractionLimitsDto } from '@/lib/api/types';
import { captureScan, deleteScan, isScanAvailable, type CapturedScan } from '@/lib/document-scan';
import {
  extractErrorMessage,
  parseExtractErrorBody,
  parseExtractResponse,
  parseExtractionLimits,
} from './document-create-form-utils';

const EXTRACT_FILE_TYPES = ['image/*', 'application/pdf'];
const BYTES_PER_MEGABYTE = 1024 * 1024;

const SCANNED_PAGE_LABEL = 'the scanned page';
const CAMERA_PERMISSION_MESSAGE =
  'Camera access is off. To scan a document, allow the camera for life-manager in your device Settings.';
const SCAN_UNSUPPORTED_MESSAGE = 'Scanning is not available on this device.';

/** One file to send to POST /documents/extract. */
type ExtractSource = {
  uri: string;
  name: string;
  mimeType?: string;
  size?: number;
  file?: File;
  /** Text for banners, for example the picked file name or "the scanned page". */
  displayName: string;
};

function extractSourceFromAsset(asset: DocumentPickerAsset): ExtractSource {
  return {
    uri: asset.uri,
    name: asset.name,
    mimeType: asset.mimeType,
    size: asset.size ?? asset.file?.size,
    file: asset.file,
    displayName: asset.name,
  };
}

function extractSourceFromScan(scan: CapturedScan): ExtractSource {
  return {
    uri: scan.uri,
    name: scan.name,
    mimeType: scan.mimeType,
    size: scan.size,
    displayName: SCANNED_PAGE_LABEL,
  };
}

// A picked file name keeps its exact case. Only the scan label starts a sentence.
function sentenceStart(displayName: string): string {
  return displayName === SCANNED_PAGE_LABEL
    ? displayName.charAt(0).toUpperCase() + displayName.slice(1)
    : displayName;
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
  return `${sentenceStart(source.displayName)} is larger than ${maxMegabytes} MB.`;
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
  sourceName: string
) => ManagerFeedbackState;

export type UseDocumentExtractionOptions = {
  /** Called after a 200 response. Kept in a ref, so it may read the latest form values. */
  onFieldsExtracted: ExtractedFieldsHandler;
  /** True while the form saves; blocks new extractions. */
  blocked: boolean;
};

export type DocumentExtraction = {
  extracting: boolean;
  limits: ExtractionLimitsDto | null;
  limitsHint: string | null;
  noExtractionsLeft: boolean;
  scanAvailable: boolean;
  feedback: ManagerFeedbackState;
  dismissFeedback: () => void;
  extractFromFile: () => Promise<void>;
  scanDocument: () => Promise<void>;
  /** Clears the banner and deletes the current scan unless a request is in flight. */
  reset: () => void;
  /** Deletes the current scan unless a request is in flight. Keeps the banner. */
  discardScan: () => void;
};

/**
 * Extract From File and Scan Document for the create form and the edit form.
 * GET /documents/extract/limits runs once, when the host component mounts.
 *
 * ```
 * Form        Hook                 Picker/Camera     API                 deleteScan
 *  |--press-->|                         |               |                    |
 *  |          |--busy or blocked? return                |                    |
 *  |          |--clear banner           |               |                    |
 *  |          |--pick / captureScan---->|               |                    |
 *  |          |<--asset | scan | canceled | denied       |                    |
 *  |          |--too large? error banner (scan: delete)-------------------->|
 *  |          |--POST /documents/extract (file part)--->|                    |
 *  |          |<--200 { fields, limits } | error body    |                    |
 *  |          |--stale (reset or unmount)? skip state   |                    |
 *  |<--onFieldsExtracted(fields, name)--|               |                    |
 *  |--banner->|                         |               |                    |
 *  |          |--request ends: scan? -------------------------------------->|
 *  |--reset()-|--clear banner; no request in flight? ---------------------->|
 *  |--unmount-|--no request in flight? ------------------------------------>|
 * ```
 * The extract file and the scan are not the attached file of the document.
 */
export function useDocumentExtraction({
  onFieldsExtracted,
  blocked,
}: UseDocumentExtractionOptions): DocumentExtraction {
  const { token, handleUnauthorized } = useAuth();
  const [extracting, setExtracting] = useState(false);
  const [limits, setLimits] = useState<ExtractionLimitsDto | null>(null);
  const [feedback, setFeedback] = useState<ManagerFeedbackState>(null);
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

  const discardScan = useCallback(() => {
    const uri = scanUriRef.current;
    scanUriRef.current = null;
    if (uri) {
      void deleteScan(uri);
    }
  }, []);

  useEffect(() => {
    return () => {
      // Deleting the file during an upload can break the request. The in-flight
      // scan flow deletes it when the request ends.
      if (!extractingRef.current) {
        discardScan();
      }
    };
  }, [discardScan]);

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
    if (!extractingRef.current) {
      discardScan();
    }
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
    if (!mountedRef.current || generation !== generationRef.current) {
      return;
    }
    if (!response.ok) {
      // Errors after the daily reserve carry the new limits; earlier errors
      // did not change the count, so the current limits stay.
      const errorBody = parseExtractErrorBody(bodyText);
      if (errorBody?.limits) {
        setLimits(errorBody.limits);
      }
      setFeedback({
        tone: 'error',
        message: extractErrorMessage(errorBody, response.status),
      });
      return;
    }
    const extracted = parseExtractResponse(bodyText);
    if (!extracted) {
      setFeedback({ tone: 'error', message: 'The extraction response could not be read.' });
      return;
    }
    setLimits(extracted.limits);
    setFeedback(onFieldsExtractedRef.current(extracted.fields, source.displayName));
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
    setExtracting(true);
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
        setExtracting(false);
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
    if (!asset || !mountedRef.current || generation !== generationRef.current) {
      return;
    }
    await extractFromSource(extractSourceFromAsset(asset), authToken, generation);
  };

  const runScanExtraction = async (authToken: string, generation: number) => {
    const result = await captureScan();
    const { status } = result;
    const stale = !mountedRef.current || generation !== generationRef.current;
    if (stale) {
      if (result.status === 'captured') {
        void deleteScan(result.scan.uri);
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
      case 'captured':
        scanUriRef.current = result.scan.uri;
        try {
          await extractFromSource(extractSourceFromScan(result.scan), authToken, generation);
        } finally {
          discardScan();
        }
        return;
      default: status satisfies never;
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
    extracting,
    limits,
    limitsHint: extractionLimitsHint(limits),
    noExtractionsLeft,
    scanAvailable: isScanAvailable(),
    feedback,
    dismissFeedback: () => setFeedback(null),
    extractFromFile: () => runExclusiveExtraction(runFileExtraction),
    scanDocument: () => runExclusiveExtraction(runScanExtraction),
    reset,
    discardScan,
  };
}
