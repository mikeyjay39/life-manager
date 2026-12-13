import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  TextInput,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { FieldLabel } from '@/components/ui/field-label';
import {
  ManagerFeedbackBanner,
  type ManagerFeedbackState,
} from '@/components/ui/manager-feedback';
import { useWebFormEnterSubmit } from '@/components/ui/web-form-enter-submit';
import { useAuth } from '@/contexts/AuthContext';
import { useProtonConnect } from '@/contexts/ProtonConnectContext';
import { apiFetch } from '@/lib/api/client';
import type {
  CreateDocumentCommand,
  DocumentDto,
  DocumentStorageRefDto,
  ExtractedDocumentFieldsDto,
  ExtractionLimitsDto,
} from '@/lib/api/types';
import { captureScan, deleteScan, isScanAvailable, type CapturedScan } from '@/lib/document-scan';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';
import {
  buildCreateDocumentCommand,
  extractErrorMessage,
  extractionBannerMessage,
  mergeExtractedFields,
  parseCreatedDocumentResponse,
  parseExtractErrorBody,
  parseExtractResponse,
  parseExtractionLimits,
  storageRefFromProtonUpload,
  type DocumentFormInput,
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

function appendPickedFile(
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

async function assetToFile(asset: DocumentPickerAsset): Promise<File> {
  const filename = asset.name?.trim() || 'upload';
  if (asset.file?.name?.trim()) {
    return asset.file;
  }
  if (asset.file) {
    return new File([asset.file], filename, {
      type: asset.file.type || asset.mimeType || 'application/octet-stream',
    });
  }
  const response = await fetch(asset.uri);
  const blob = await response.blob();
  return new File([blob], filename, {
    type: asset.mimeType || blob.type || 'application/octet-stream',
  });
}

type DocumentCreateFormBaseProps = {
  /** Lets the parent block Cancel while a create request is in flight. */
  onSubmittingChange?: (submitting: boolean) => void;
  /** Editable starting title (for example Car label + role). */
  initialTitle?: string;
  /** Editable starting tags string (comma-separated). */
  initialTags?: string;
};

type DocumentCreateFormModeProps =
  | {
    /** Create mode: fires after POST /documents with the created DocumentDto. */
    onDocumentCreated?: (document: DocumentDto) => void;
    onDraft?: never;
  }
  | {
    /**
     * Draft mode: the form does not POST /documents. It gives the payload to
     * the parent, which sends it inside its own write. The form stays busy
     * until the returned promise settles. Reject with an Error to keep the
     * form open: it shows the message, keeps its values, and the next Submit
     * reuses the uploaded Proton file.
     */
    onDraft: (draft: CreateDocumentCommand) => void | Promise<void>;
    onDocumentCreated?: never;
  };

type DocumentCreateFormProps = DocumentCreateFormBaseProps & DocumentCreateFormModeProps;

type UploadedProtonFile = {
  asset: DocumentPickerAsset;
  storage: DocumentStorageRefDto;
};

const DRAFT_FILE_HINT = 'To attach a file, connect Proton Drive on web.';

async function readResponseOrThrow(response: Response): Promise<string> {
  const bodyText = await response.text();
  if (!response.ok) {
    throw new Error(
      bodyText
        ? `Request failed (${response.status}): ${bodyText}`
        : `Request failed with status ${response.status}`
    );
  }
  return bodyText;
}

/**
 * Inline create-document fields for ManagerFormVsResults and Car Manager modals.
 * Parent owns Add / Cancel expand state; this form owns Submit.
 *
 * Submit:
 * ```
 * [*] --> clear submitError
 *     --> validate fields
 *         | invalid --> showSubmitError (inline banner) --> [*]
 *         | valid, web + Proton + file --> upload to Proton (reuse an earlier upload of the same file)
 *         | valid --> mode?
 *             | draft --> onDraft(CreateDocumentCommand); no POST /documents
 *                 | rejects --> showSubmitError; keep values and upload --> [*]
 *                 | resolves --> reset form --> [*]
 *             | create --> POST (Proton JSON or multipart)
 *                 | fail --> showSubmitError; keep form open --> [*]
 *                 | ok, body invalid --> showSubmitError; no parent callback --> [*]
 *                 | ok, body valid --> clear error; onDocumentCreated(DocumentDto) --> [*]
 *     | unmounted mid-request --> skip setState and parent callback --> [*]
 * ```
 *
 * Extract From File and Scan Document (create and draft mode; GET /documents/extract/limits on mount only):
 * ```
 * [*] --> Extract From File | Scan Document (native only)
 *         (busy guard; disabled when remaining_today = 0)
 *     --> Extract: pick image or PDF | cancel --> [*]
 *     --> Scan: captureScan | canceled --> [*]
 *                           | permission_denied / unsupported --> error banner --> [*]
 *     --> size > max_file_bytes --> error banner --> (scan: deleteScan) --> [*]
 *     --> POST /documents/extract (Submit disabled; fields editable)
 *         | unmounted --> ignore --> [*]
 *         | error --> body has limits (429 / 502 / 504)? set limits
 *                   --> error banner; keep values
 *         | 200 { fields, limits } --> set limits
 *                   --> mergeExtractedFields (empty fields only) --> banner
 *     --> request ends --> scan: deleteScan(uri) --> [*]
 * resetForm / Submit / unmount (no request in flight) --> deleteScan(current scan)
 * ```
 * The POST body carries the limits, so the form sends no second limits GET.
 * The extract file and the scan are not the attached file: `pickedFile` does not change.
 *
 * Draft mode has no device-file multipart upload, so it offers an attached
 * file only on web with a Proton session.
 */
export default function DocumentCreateForm({
  onDocumentCreated,
  onDraft,
  onSubmittingChange,
  initialTitle = '',
  initialTags = '',
}: DocumentCreateFormProps) {
  const [title, setTitle] = useState(initialTitle);
  const [content, setContent] = useState('');
  const [tagsInput, setTagsInput] = useState(initialTags);
  const [issuedDateInput, setIssuedDateInput] = useState('');
  const [expireDateInput, setExpireDateInput] = useState('');
  const [pickedFile, setPickedFile] = useState<DocumentPickerAsset | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [extractionLimits, setExtractionLimits] = useState<ExtractionLimitsDto | null>(null);
  const [extractFeedback, setExtractFeedback] = useState<ManagerFeedbackState>(null);
  const { token, handleUnauthorized } = useAuth();
  const { session: protonSession, isSupported: protonSupported } = useProtonConnect();
  const palette = useColorPalette();
  const isWeb = Platform.OS === 'web';
  const mountedRef = useRef(true);
  const uploadedProtonFileRef = useRef<UploadedProtonFile | null>(null);
  const extractingRef = useRef(false);
  const scanUriRef = useRef<string | null>(null);
  const formValuesRef = useRef<DocumentFormInput>({
    title,
    content,
    tagsInput,
    issuedDateInput,
    expireDateInput,
  });
  const isDraftMode = onDraft != null;
  const canAttachFile = !isDraftMode || (isWeb && protonSession != null);
  const noExtractionsLeft = extractionLimits?.remaining_today === 0;

  // The extract merge runs after an await, so it reads the latest values here
  // and keeps edits that the user made while the request ran.
  useEffect(() => {
    formValuesRef.current = { title, content, tagsInput, issuedDateInput, expireDateInput };
  }, [title, content, tagsInput, issuedDateInput, expireDateInput]);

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

  useEffect(() => {
    onSubmittingChange?.(loading);
  }, [loading, onSubmittingChange]);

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
      const limits = response.ok ? parseExtractionLimits(bodyText) : null;
      if (!limits) {
        console.warn(`Extraction limits unavailable (status ${response.status}).`);
      }
      setExtractionLimits(limits);
    } catch (err: unknown) {
      // The backend still enforces the limits, so the button stays enabled.
      console.warn('Extraction limits request failed.', err);
      if (mountedRef.current) {
        setExtractionLimits(null);
      }
    }
  }, [token, handleUnauthorized]);

  useEffect(() => {
    void loadExtractionLimits();
  }, [loadExtractionLimits]);

  useEffect(() => {
    return () => {
      onSubmittingChange?.(false);
    };
  }, [onSubmittingChange]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          width: '100%',
          gap: 8,
        },
        label: {
          fontSize: 16,
          marginBottom: 4,
          color: palette.text,
        },
        input: {
          borderWidth: 1,
          borderColor: palette.icon,
          borderRadius: 8,
          padding: 10,
          marginBottom: 8,
          color: palette.text,
          backgroundColor: palette.background,
        },
        inputMultiline: {
          minHeight: 100,
        },
        extractRow: {
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        },
        extractFeedback: {
          marginBottom: 8,
        },
        fileRow: {
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 8,
        },
        secondaryButton: {
          paddingVertical: 10,
          paddingHorizontal: 14,
        },
        secondaryButtonText: {
          fontSize: 15,
        },
        fileName: {
          flex: 1,
          minWidth: 80,
          fontSize: 14,
          color: palette.text,
        },
        hint: {
          fontSize: 14,
          color: palette.icon,
        },
        clearLink: {
          fontSize: 14,
          color: palette.tint,
          fontWeight: '600',
        },
        errorBanner: {
          paddingVertical: 8,
          gap: 6,
        },
        errorText: {
          fontSize: 14,
          color: palette.danger,
        },
        actions: {
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 12,
          marginTop: 4,
        },
        submitButton: {
          minWidth: 120,
        },
      }),
    [palette]
  );

  const resetForm = () => {
    setTitle('');
    setContent('');
    setTagsInput('');
    setIssuedDateInput('');
    setExpireDateInput('');
    setPickedFile(null);
    uploadedProtonFileRef.current = null;
    setSubmitError(null);
    setExtractFeedback(null);
    discardScan();
  };

  const showSubmitError = (message: string) => {
    setSubmitError(message);
  };

  const pickFile = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: '*/*',
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.length) {
      return;
    }
    setPickedFile(result.assets[0]);
  };

  const clearFile = () => setPickedFile(null);

  const finishCreateSuccess = (bodyText: string) => {
    if (!mountedRef.current) {
      return;
    }
    const created = parseCreatedDocumentResponse(bodyText);
    if (!created) {
      showSubmitError(
        'Document may have been created, but the response could not be read. Refresh the list and try again if needed.'
      );
      return;
    }
    resetForm();
    onDocumentCreated?.(created);
  };

  const uploadPickedFileToProton = async (
    asset: DocumentPickerAsset
  ): Promise<DocumentStorageRefDto> => {
    const uploaded = uploadedProtonFileRef.current;
    if (uploaded?.asset === asset) {
      return uploaded.storage;
    }
    const proton = await import('@/lib/proton-drive/load-proton.web');
    const file = await assetToFile(asset);
    const upload = await proton.uploadToLifeManagerFolder(file, undefined, asset.name);
    const storage = storageRefFromProtonUpload(upload);
    uploadedProtonFileRef.current = { asset, storage };
    return storage;
  };

  const submitDraft = async (
    command: CreateDocumentCommand,
    sendDraft: (draft: CreateDocumentCommand) => void | Promise<void>
  ) => {
    const storage =
      isWeb && pickedFile && protonSession
        ? await uploadPickedFileToProton(pickedFile)
        : null;
    await sendDraft({ ...command, storage });
    if (!mountedRef.current) {
      return;
    }
    resetForm();
  };

  const submitProtonCreate = async (
    command: CreateDocumentCommand,
    authToken: string,
    asset: DocumentPickerAsset
  ) => {
    const storage = await uploadPickedFileToProton(asset);
    const response = await apiFetch('/documents/json', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...command, storage }),
      onUnauthorized: handleUnauthorized,
    });
    finishCreateSuccess(await readResponseOrThrow(response));
  };

  const submitMultipartCreate = async (
    command: CreateDocumentCommand,
    authToken: string
  ) => {
    const formData = new FormData();
    formData.append('json', JSON.stringify(command));

    if (pickedFile) {
      appendPickedFile(formData, pickedFile);
    }

    const response = await apiFetch('/documents', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
      body: formData,
      onUnauthorized: handleUnauthorized,
    });
    finishCreateSuccess(await readResponseOrThrow(response));
  };

  const pickExtractFile = async (): Promise<DocumentPickerAsset | null> => {
    const result = await DocumentPicker.getDocumentAsync({
      type: EXTRACT_FILE_TYPES,
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.length) {
      return null;
    }
    return result.assets[0];
  };

  const applyExtractedFields = (
    fields: ExtractedDocumentFieldsDto,
    fileName: string
  ) => {
    const current = formValuesRef.current;
    const { next, filledCount } = mergeExtractedFields(current, fields, initialTags);
    setTitle(next.title);
    setContent(next.content);
    setTagsInput(next.tagsInput);
    setIssuedDateInput(next.issuedDateInput);
    setExpireDateInput(next.expireDateInput);
    formValuesRef.current = next;
    setExtractFeedback({
      tone: 'success',
      message: extractionBannerMessage(fileName, filledCount),
    });
  };

  const sendExtractRequest = async (source: ExtractSource, authToken: string) => {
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
    if (!response.ok) {
      // Errors after the daily reserve carry the new limits; earlier errors
      // did not change the count, so the current limits stay.
      const errorBody = parseExtractErrorBody(bodyText);
      if (errorBody?.limits) {
        setExtractionLimits(errorBody.limits);
      }
      setExtractFeedback({
        tone: 'error',
        message: extractErrorMessage(errorBody, response.status),
      });
      return;
    }
    const extracted = parseExtractResponse(bodyText);
    if (!extracted) {
      setExtractFeedback({ tone: 'error', message: 'The extraction response could not be read.' });
      return;
    }
    setExtractionLimits(extracted.limits);
    applyExtractedFields(extracted.fields, source.displayName);
  };

  const extractFromSource = async (source: ExtractSource, authToken: string) => {
    const tooLarge = fileTooLargeMessage(source, extractionLimits);
    if (tooLarge) {
      setExtractFeedback({ tone: 'error', message: tooLarge });
      return;
    }
    setExtracting(true);
    try {
      await sendExtractRequest(source, authToken);
    } catch (err: unknown) {
      console.error(err);
      if (mountedRef.current) {
        const message = err instanceof Error ? err.message : 'Something went wrong';
        setExtractFeedback({ tone: 'error', message });
      }
    } finally {
      if (mountedRef.current) {
        setExtracting(false);
      }
    }
  };

  const runFileExtraction = async (authToken: string) => {
    const asset = await pickExtractFile();
    if (!asset || !mountedRef.current) {
      return;
    }
    await extractFromSource(extractSourceFromAsset(asset), authToken);
  };

  const runScanExtraction = async (authToken: string) => {
    const result = await captureScan();
    const { status } = result;
    if (!mountedRef.current) {
      if (result.status === 'captured') {
        void deleteScan(result.scan.uri);
      }
      return;
    }
    switch (status) {
      case 'canceled':
        return;
      case 'permission_denied':
        setExtractFeedback({ tone: 'error', message: CAMERA_PERMISSION_MESSAGE });
        return;
      case 'unsupported':
        setExtractFeedback({ tone: 'error', message: SCAN_UNSUPPORTED_MESSAGE });
        return;
      case 'captured':
        scanUriRef.current = result.scan.uri;
        try {
          await extractFromSource(extractSourceFromScan(result.scan), authToken);
        } finally {
          discardScan();
        }
        return;
      default: status satisfies never;
    }
  };

  const runExclusiveExtraction = async (work: (authToken: string) => Promise<void>) => {
    // The ref blocks a second click before the `extracting` state renders.
    if (extractingRef.current || loading) {
      return;
    }
    extractingRef.current = true;
    setExtractFeedback(null);
    try {
      if (!token) {
        setExtractFeedback({ tone: 'error', message: 'No authentication token available.' });
        return;
      }
      await work(token);
    } finally {
      extractingRef.current = false;
    }
  };

  const handleExtract = () => runExclusiveExtraction(runFileExtraction);

  const handleScan = () => runExclusiveExtraction(runScanExtraction);

  const handleSubmit = async () => {
    if (loading || extracting) {
      return;
    }
    discardScan();
    setSubmitError(null);

    if (!token) {
      showSubmitError('No authentication token available.');
      return;
    }

    const built = buildCreateDocumentCommand({
      title,
      content,
      tagsInput,
      issuedDateInput,
      expireDateInput,
    });
    if (!built.ok) {
      showSubmitError(built.message);
      return;
    }

    if (isWeb && pickedFile && !protonSession) {
      showSubmitError('Connect Proton Drive before uploading a file on web.');
      return;
    }

    setLoading(true);
    try {
      if (onDraft) {
        await submitDraft(built.value, onDraft);
      } else if (isWeb && pickedFile && protonSession) {
        await submitProtonCreate(built.value, token, pickedFile);
      } else {
        await submitMultipartCreate(built.value, token);
      }
    } catch (err: unknown) {
      console.error(err);
      if (!mountedRef.current) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Something went wrong';
      showSubmitError(msg);
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  };

  const fileHint = isDraftMode && !canAttachFile
    ? DRAFT_FILE_HINT
    : isWeb && protonSupported && !protonSession
      ? 'Connect Proton Drive above to attach files on web.'
      : null;

  const formRef = useRef<View>(null);
  const scanAvailable = isScanAvailable();
  const extractHint = extractionLimitsHint(extractionLimits);

  useWebFormEnterSubmit(!loading && !extracting, () => {
    void handleSubmit();
  }, formRef);

  return (
    <View
      ref={formRef}
      style={styles.container}
      accessibilityLabel="Document create form"
    >
      <View style={styles.extractRow}>
        <Button
          variant="secondary"
          label={extracting ? 'Extracting…' : 'Extract From File'}
          onPress={() => void handleExtract()}
          disabled={extracting || loading || noExtractionsLeft}
          loading={extracting}
          accessibilityLabel="Extract From File"
          style={styles.secondaryButton}
          labelStyle={styles.secondaryButtonText}
        />
        {scanAvailable ? (
          <Button
            variant="secondary"
            label="Scan Document"
            onPress={() => void handleScan()}
            disabled={extracting || loading || noExtractionsLeft}
            accessibilityLabel="Scan Document"
            style={styles.secondaryButton}
            labelStyle={styles.secondaryButtonText}
          />
        ) : null}
        {extractHint ? <Text style={styles.hint}>{extractHint}</Text> : null}
      </View>
      {extractFeedback ? (
        <View style={styles.extractFeedback}>
          <ManagerFeedbackBanner
            tone={extractFeedback.tone}
            message={extractFeedback.message}
            onDismiss={() => setExtractFeedback(null)}
            testID={`extract-feedback-${extractFeedback.tone}`}
          />
        </View>
      ) : null}

      <FieldLabel label="Title" required style={styles.label} />
      <TextInput
        style={styles.input}
        value={title}
        onChangeText={setTitle}
        placeholder="Document title"
        placeholderTextColor={palette.icon}
        aria-required
      />

      <FieldLabel label="Content" required style={styles.label} />
      <TextInput
        style={[styles.input, styles.inputMultiline]}
        value={content}
        onChangeText={setContent}
        placeholder="Document content"
        placeholderTextColor={palette.icon}
        multiline
        textAlignVertical="top"
        aria-required
      />

      <Text style={styles.label}>Tags (optional, comma-separated)</Text>
      <TextInput
        style={styles.input}
        value={tagsInput}
        onChangeText={setTagsInput}
        placeholder="e.g. work, notes"
        placeholderTextColor={palette.icon}
      />

      <Text style={styles.label}>Issue date (optional)</Text>
      <DatePicker
        value={issuedDateInput}
        onChange={setIssuedDateInput}
        accessibilityLabel="Issue date"
        placeholder="YYYY-MM-DD"
      />

      <Text style={styles.label}>Expire date (optional)</Text>
      <DatePicker
        value={expireDateInput}
        onChange={setExpireDateInput}
        accessibilityLabel="Expire date"
        placeholder="YYYY-MM-DD"
      />

      <Text style={styles.label}>File (optional)</Text>
      {fileHint ? <Text style={styles.hint}>{fileHint}</Text> : null}
      {canAttachFile ? (
        <View style={styles.fileRow}>
          <Button
            variant="secondary"
            label="Choose file"
            onPress={() => void pickFile()}
            disabled={loading || (isWeb && protonSupported && !protonSession)}
            accessibilityLabel="Choose file"
            style={styles.secondaryButton}
            labelStyle={styles.secondaryButtonText}
          />
          {pickedFile ? (
            <>
              <Text style={styles.fileName} numberOfLines={1}>
                {pickedFile.name}
              </Text>
              <TouchableOpacity
                onPress={clearFile}
                disabled={loading}
                accessibilityRole="button"
                accessibilityLabel="Clear selected file"
              >
                <Text style={styles.clearLink}>Clear</Text>
              </TouchableOpacity>
            </>
          ) : (
            <Text style={styles.hint}>No file selected</Text>
          )}
        </View>
      ) : null}

      {submitError ? (
        <View style={styles.errorBanner}>
          <ManagerFeedbackBanner
            tone="error"
            message={submitError}
            onDismiss={() => setSubmitError(null)}
          />
        </View>
      ) : null}

      <View style={styles.actions}>
        <Button
          label={loading ? 'Submitting…' : 'Submit'}
          onPress={() => void handleSubmit()}
          disabled={loading || extracting}
          loading={loading}
          accessibilityLabel={loading ? 'Submitting document' : 'Submit'}
          style={styles.submitButton}
        />
      </View>
    </View>
  );
}
