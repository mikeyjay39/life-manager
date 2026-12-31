import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  ScrollView,
  Platform,
  TextInput,
  Alert,
  TouchableOpacity,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DatePicker } from '@/components/ui/date-picker';
import { FieldLabel } from '@/components/ui/field-label';
import {
  ManagerFeedbackBanner,
  useManagerFeedback,
  type ManagerFeedbackState,
} from '@/components/ui/manager-feedback';
import { ManagerListSkeleton } from '@/components/ui/manager-list-skeleton';
import { ManagerStickyFilterChrome } from '@/components/ui/manager-sticky-filter-chrome';
import { webSticky } from '@/components/ui/web-sticky-style';
import { useAuth } from '@/contexts/AuthContext';
import { useProtonConnect } from '@/contexts/ProtonConnectContext';
import { useWebEscapeClose } from '@/hooks/use-web-escape-close';
import { apiFetch, authenticatedFetch } from '@/lib/api/client';
import type {
  DocumentDto,
  ExtractedDocumentFieldsDto,
  UpdateDocumentCommand,
} from '@/lib/api/types';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';
import type { ProtonPreviewResult } from '@/lib/proton-drive/types';
import DocumentGrid, { DOCUMENT_GRID_WIDTH } from './document-grid';
import DocumentProtonPreview from './document-proton-preview';
import { formatDisplayDate as formatLocaleDisplayDate } from '@/lib/format/display';
import { DocumentAlertsControl } from './document-alerts-control';
import { DocumentExtractControls } from './document-extract-controls';
import { ExtractionOverwriteModal } from './extraction-overwrite-modal';
import { useDocumentExtraction } from './use-document-extraction';
import { useDocumentAlerts } from './use-document-alerts';
import { usePickedFile } from './use-picked-file';
import {
  applyExtractionOverwrites,
  editExtractionBannerMessage,
  overwritesAppliedMessage,
  type ExtractOrigin,
  formatIsoDateForInput,
  planEditExtraction,
  type ExtractionOverwrite,
  type DocumentFormInput,
  parseOptionalDateInput,
  parseDocumentDto,
  parseTags,
} from './document-create-form-utils';

export { parseDocumentDto };

function formatDisplayDate(iso: string | null | undefined): string {
  return formatLocaleDisplayDate(iso);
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

type DocumentListProps = {
  refreshKey?: number;
  onDocumentUpdated?: () => void;
  /**
   * When false, omit the list header toolbar.
   * The parent ManagerSection owns title + Refresh.
   */
  showToolbar?: boolean;
  /** Reports list load busy state so a parent section Refresh can disable. */
  onLoadingChange?: (loading: boolean) => void;
  /** A Document to open, also when the list does not have it. */
  openDocumentId?: string;
  /** Called after the open attempt, so the caller can clear `openDocumentId`. */
  onOpenDocumentHandled?: () => void;
};

const TITLE_SEARCH_DEBOUNCE_MS = 300;

export default function DocumentList({
  refreshKey = 0,
  onDocumentUpdated,
  showToolbar = true,
  onLoadingChange,
  openDocumentId,
  onOpenDocumentHandled,
}: DocumentListProps) {
  const { token, handleUnauthorized } = useAuth();
  const { session: protonSession, isSupported: protonSupported } = useProtonConnect();
  const palette = useColorPalette();
  const isWeb = Platform.OS === 'web';
  const [documents, setDocuments] = useState<DocumentDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [titleSearchInput, setTitleSearchInput] = useState('');
  const [debouncedTitleContains, setDebouncedTitleContains] = useState('');
  const [selected, setSelected] = useState<DocumentDto | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editTagsInput, setEditTagsInput] = useState('');
  const [editIssuedDateInput, setEditIssuedDateInput] = useState('');
  const [editExpireDateInput, setEditExpireDateInput] = useState('');
  const [pickedFile, setPickedFile] = usePickedFile();
  const [protonPreview, setProtonPreview] = useState<ProtonPreviewResult | null>(null);
  const [protonPreviewLoading, setProtonPreviewLoading] = useState(false);
  const [protonPreviewError, setProtonPreviewError] = useState<string | null>(null);
  const [protonDownloading, setProtonDownloading] = useState(false);
  /** Full-file blob when preview already downloaded the file (not a thumbnail-only image). */
  const [cachedFullFileBlob, setCachedFullFileBlob] = useState<Blob | null>(null);
  const [deleteDialogVisible, setDeleteDialogVisible] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [overwriteProposal, setOverwriteProposal] = useState<ExtractionOverwrite[] | null>(null);
  const [clearDateDialogVisible, setClearDateDialogVisible] = useState(false);
  const [alertsDialogVisible, setAlertsDialogVisible] = useState(false);
  const { feedback, showSuccess, showError, dismiss, clearError } = useManagerFeedback();
  const alerts = useDocumentAlerts({
    documentId: selected?.id ?? null,
    expireDate: selected?.expire_date ?? null,
  });
  /** Also true while the state is not known, so that no reminder is lost without a question. */
  const mayHaveReminders = alerts.status !== 'ready' || alerts.busy || alerts.enabled;
  const remindersKnownOn = alerts.status === 'ready' && alerts.enabled;
  // The extract merge runs after an await, so it reads the latest values here.
  const editValuesRef = useRef<DocumentFormInput>({
    title: '',
    content: '',
    tagsInput: '',
    issuedDateInput: '',
    expireDateInput: '',
  });

  useEffect(() => {
    editValuesRef.current = {
      title: editTitle,
      content: editContent,
      tagsInput: editTagsInput,
      issuedDateInput: editIssuedDateInput,
      expireDateInput: editExpireDateInput,
    };
  }, [editTitle, editContent, editTagsInput, editIssuedDateInput, editExpireDateInput]);

  const setEditValues = (values: DocumentFormInput) => {
    setEditTitle(values.title);
    setEditContent(values.content);
    setEditTagsInput(values.tagsInput);
    setEditIssuedDateInput(values.issuedDateInput);
    setEditExpireDateInput(values.expireDateInput);
    editValuesRef.current = values;
  };

  /**
   * Edit-form extraction result.
   *
   * ```text
   * extraction returns fields
   *   -> fill empty form fields at once
   *   -> any non-empty field with a different value?
   *        no  -> banner only
   *        yes -> open ExtractionOverwriteModal (Before / After)
   *                 Replace selected -> apply the checked rows, close
   *                 Cancel / Escape / back -> close, form unchanged
   * ```
   *
   * The unit is already used when the request ends. The edit form fills tags
   * only when the tags field is empty (empty initial tags).
   */
  const applyEditExtractedFields = (
    fields: ExtractedDocumentFieldsDto,
    origin: ExtractOrigin
  ): ManagerFeedbackState => {
    const plan = planEditExtraction(editValuesRef.current, fields);
    setEditValues(plan.next);
    if (plan.overwrites.length > 0) {
      setOverwriteProposal(plan.overwrites);
    }
    return {
      tone: 'success',
      message: editExtractionBannerMessage(origin, plan),
    };
  };

  const confirmOverwrites = (selected: ExtractionOverwrite[]) => {
    setEditValues(applyExtractionOverwrites(editValuesRef.current, selected));
    setOverwriteProposal(null);
    extraction.showFeedback({
      tone: 'success',
      message: overwritesAppliedMessage(selected.length),
    });
  };

  const cancelOverwrites = () => {
    setOverwriteProposal(null);
    extraction.showFeedback({ tone: 'success', message: 'Kept the current values.' });
  };

  const extraction = useDocumentExtraction({
    blocked: saving,
    onFieldsExtracted: applyEditExtractedFields,
  });
  const resetExtraction = extraction.reset;
  const reloadExtractionLimits = extraction.reloadLimits;

  const isProtonStorage =
    selected?.storage?.provider === 'proton_drive' && Boolean(selected.storage.share_id);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          gap: 8,
          marginTop: 16,
        },
        tableScroll: {
          width: '100%',
        },
        tableScrollContent: {
          flexGrow: 1,
          justifyContent: 'center',
        },
        tableBlock: {
          width: DOCUMENT_GRID_WIDTH,
          gap: 8,
        },
        toolbarRow: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          zIndex: 1,
        },
        sectionTitle: {
          fontSize: 18,
          fontWeight: '600',
          color: palette.text,
          flexShrink: 1,
          ...webSticky({ left: 0, backgroundColor: palette.background }),
        },
        refreshButton: {
          paddingVertical: 8,
          paddingHorizontal: 12,
          ...webSticky({ right: 0, backgroundColor: palette.background }),
        },
        refreshButtonText: {
          fontSize: 14,
        },
        searchInput: {
          borderWidth: 1,
          borderColor: palette.border,
          borderRadius: 8,
          padding: 10,
          color: palette.text,
          backgroundColor: palette.background,
          fontSize: 14,
        },
        hint: {
          fontSize: 14,
          color: palette.muted,
        },
        errorText: {
          fontSize: 14,
          color: palette.danger,
        },
        modalBackdrop: {
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.45)',
          justifyContent: 'center',
          padding: 24,
        },
        modalCard: {
          backgroundColor: palette.surface,
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: palette.border,
          maxHeight: '80%',
          overflow: 'hidden',
        },
        modalScroll: {
          padding: 16,
        },
        modalTitle: {
          fontSize: 20,
          fontWeight: '700',
          marginBottom: 12,
          color: palette.text,
        },
        modalContent: {
          fontSize: 16,
          lineHeight: 22,
          color: palette.text,
        },
        metaRow: {
          fontSize: 14,
          color: palette.text,
          marginBottom: 8,
        },
        metaLabel: {
          fontWeight: '600',
        },
        label: {
          fontSize: 16,
          marginBottom: 4,
          color: palette.text,
        },
        input: {
          borderWidth: 1,
          borderColor: palette.border,
          borderRadius: 8,
          padding: 10,
          marginBottom: 8,
          color: palette.text,
          backgroundColor: palette.background,
        },
        inputMultiline: {
          minHeight: 100,
        },
        fileRow: {
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 8,
        },
        fileName: {
          fontSize: 14,
          color: palette.text,
          flexShrink: 1,
        },
        modalActions: {
          flexDirection: 'row',
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: palette.icon,
        },
        modalActionButton: {
          flex: 1,
          borderRadius: 0,
          borderWidth: 0,
          padding: 14,
        },
        modalActionDivider: {
          width: StyleSheet.hairlineWidth,
          backgroundColor: palette.icon,
        },
        modalActionText: {
          color: palette.tint,
        },
      }),
    [palette]
  );

  /**
   * Loads the document list. Debounced `title_contains` drives typeahead search.
   *
   * ```text
   * User -> DocumentList : type in search field
   * DocumentList -> DocumentList : debounce 300ms
   * DocumentList -> API : GET /documents?title_contains=
   * API --> DocumentList : DocumentDto[]
   * DocumentList --> User : update grid
   * ```
   */
  const loadGenerationRef = useRef(0);

  const load = useCallback(async () => {
    const generation = ++loadGenerationRef.current;
    if (!token) {
      if (generation !== loadGenerationRef.current) {
        return;
      }
      setDocuments([]);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (debouncedTitleContains) {
        params.set('title_contains', debouncedTitleContains);
      }
      const path = params.toString() ? `/documents?${params.toString()}` : '/documents';
      const response = await authenticatedFetch(path, {
        method: 'GET',
        token,
        onUnauthorized: handleUnauthorized,
      });
      const bodyText = await response.text();
      if (generation !== loadGenerationRef.current) {
        return;
      }
      if (!response.ok) {
        throw new Error(
          bodyText
            ? `Request failed (${response.status}): ${bodyText}`
            : `Request failed with status ${response.status}`
        );
      }
      const data = JSON.parse(bodyText) as unknown;
      if (!Array.isArray(data)) {
        throw new Error('Invalid response: expected a list of documents.');
      }
      const rows: DocumentDto[] = data.map(parseDocumentDto);
      setDocuments(rows);
    } catch (err: unknown) {
      if (generation !== loadGenerationRef.current) {
        return;
      }
      console.error(err);
      setError(err instanceof Error ? err.message : 'Failed to load documents');
      setDocuments([]);
    } finally {
      if (generation === loadGenerationRef.current) {
        setLoading(false);
      }
    }
  }, [token, handleUnauthorized, debouncedTitleContains]);

  useEffect(() => {
    const handle = setTimeout(() => {
      setDebouncedTitleContains(titleSearchInput.trim());
    }, TITLE_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [titleSearchInput]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    onLoadingChange?.(loading);
  }, [loading, onLoadingChange]);

  const closeModal = useCallback(() => {
    setSelected(null);
    setIsEditing(false);
    setSaving(false);
    setPickedFile(null);
    setProtonPreview(null);
    setProtonPreviewLoading(false);
    setProtonPreviewError(null);
    setProtonDownloading(false);
    setCachedFullFileBlob(null);
    setDeleteDialogVisible(false);
    setDeleting(false);
    setOverwriteProposal(null);
    setClearDateDialogVisible(false);
    dismiss();
    resetExtraction();
  }, [dismiss, resetExtraction]);

  // Closing deletes the attached cache copy. Wait for the save, which reads that file.
  const requestClose = useCallback(() => {
    if (saving) return;
    closeModal();
  }, [saving, closeModal]);

  /**
   * Opens one Document by id. The list has 100 rows at most, so it does not search them.
   *
   * ```text
   * AlertsScreen -> DocumentManagerScreen : ?documentId=
   * DocumentManagerScreen -> DocumentList : openDocumentId
   * DocumentList -> API : GET /documents/{id}
   * alt success
   *   DocumentList -> DocumentList : open the Document modal
   * else 404 or other failure
   *   DocumentList -> DocumentList : error banner
   * end
   * DocumentList -> DocumentManagerScreen : onOpenDocumentHandled (clear the parameter)
   * ```
   */
  useEffect(() => {
    if (!openDocumentId || !token) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await authenticatedFetch(
          `/documents/${encodeURIComponent(openDocumentId)}`,
          { method: 'GET', token, onUnauthorized: handleUnauthorized }
        );
        if (!response.ok) {
          throw new Error(`Request failed with status ${response.status}`);
        }
        const document = parseDocumentDto(await response.json());
        if (cancelled) {
          return;
        }
        closeModal();
        setSelected(document);
      } catch (err: unknown) {
        if (cancelled) {
          return;
        }
        console.error(err);
        showError('Could not open the document.');
      }
      onOpenDocumentHandled?.();
    })();
    return () => {
      cancelled = true;
    };
  }, [
    openDocumentId,
    token,
    handleUnauthorized,
    closeModal,
    showError,
    onOpenDocumentHandled,
  ]);

  // Skip while a dialog owns Escape.
  useWebEscapeClose(
    selected !== null &&
      !deleteDialogVisible &&
      !clearDateDialogVisible &&
      !alertsDialogVisible &&
      overwriteProposal === null,
    requestClose
  );

  useEffect(() => {
    if (!selected || isEditing || !isProtonStorage || !selected.storage) {
      return;
    }
    if (!isWeb || !protonSupported) {
      return;
    }
    if (!protonSession) {
      setProtonPreview(null);
      setProtonPreviewError(null);
      setProtonPreviewLoading(false);
      setCachedFullFileBlob(null);
      return;
    }

    let cancelled = false;
    const storage = selected.storage;
    setProtonPreviewLoading(true);
    setProtonPreviewError(null);
    setProtonPreview(null);
    setCachedFullFileBlob(null);

    void (async () => {
      try {
        const proton = await import('@/lib/proton-drive/load-proton.web');
        const result = await proton.resolveProtonPreview(
          storage.share_id,
          storage.node_id,
          storage.mime_type,
          storage.filename
        );
        if (cancelled) {
          return;
        }
        setProtonPreview(result);
        if (result.kind === 'image' && result.source === 'thumbnail') {
          setCachedFullFileBlob(null);
        } else {
          setCachedFullFileBlob(result.blob);
        }
      } catch (err: unknown) {
        if (cancelled) {
          return;
        }
        console.error(err);
        setProtonPreviewError(
          err instanceof Error ? err.message : 'Failed to load Proton Drive preview'
        );
        setProtonPreview(null);
        setCachedFullFileBlob(null);
      } finally {
        if (!cancelled) {
          setProtonPreviewLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    selected,
    isEditing,
    isProtonStorage,
    isWeb,
    protonSupported,
    protonSession,
  ]);

  const handleProtonDownload = useCallback(async () => {
    if (!selected?.storage || selected.storage.provider !== 'proton_drive') {
      return;
    }
    if (!protonSession) {
      Alert.alert('Proton Drive', 'Connect Proton Drive before downloading.');
      return;
    }
    setProtonDownloading(true);
    try {
      const proton = await import('@/lib/proton-drive/load-proton.web');
      const storage = selected.storage;
      let blob = cachedFullFileBlob;
      if (!blob) {
        blob = await proton.downloadProtonFile(
          storage.share_id,
          storage.node_id,
          storage.mime_type
        );
        setCachedFullFileBlob(blob);
      }
      await proton.triggerBrowserDownload(blob, storage.filename);
    } catch (err: unknown) {
      console.error(err);
      const msg = err instanceof Error ? err.message : 'Failed to download file';
      Alert.alert('Error', msg);
    } finally {
      setProtonDownloading(false);
    }
  }, [selected, protonSession, cachedFullFileBlob]);

  const populateEditDrafts = useCallback((doc: DocumentDto) => {
    setEditTitle(doc.title);
    setEditContent(doc.content);
    setEditTagsInput(doc.tags.join(', '));
    setEditIssuedDateInput(formatIsoDateForInput(doc.issued_date));
    setEditExpireDateInput(formatIsoDateForInput(doc.expire_date));
    setPickedFile(null);
  }, []);

  const startEdit = useCallback(() => {
    if (!selected) {
      return;
    }
    populateEditDrafts(selected);
    resetExtraction();
    setOverwriteProposal(null);
    setIsEditing(true);
    // The create form has its own count, so this one can be out of date.
    void reloadExtractionLimits();
  }, [populateEditDrafts, reloadExtractionLimits, resetExtraction, selected]);

  const cancelEdit = useCallback(() => {
    if (selected) {
      populateEditDrafts(selected);
    }
    setIsEditing(false);
    setPickedFile(null);
    resetExtraction();
    setOverwriteProposal(null);
  }, [populateEditDrafts, resetExtraction, selected]);

  /**
   * Deletes the selected document (Proton trash first when storage exists, then Lifemancloud API).
   *
   * ```
   * User -> DocumentList : Delete
   * DocumentList -> ConfirmDialog : show
   * User -> ConfirmDialog : confirm
   * alt proton storage and not connected
   *   DocumentList --> User : block (connect Proton)
   * else proton storage and connected
   *   DocumentList -> ProtonSDK : trashProtonFile
   *   DocumentList -> API : DELETE /documents/{id}
   * else no storage
   *   DocumentList -> API : DELETE /documents/{id}
   * end
   * DocumentList -> DocumentList : close modal + refresh list
   * ```
   */
  const handleDeleteConfirm = async () => {
    if (!selected || !token || deleting) {
      if (!token) {
        setDeleteDialogVisible(false);
        showError('No authentication token available.');
      }
      return;
    }

    const doc = selected;
    const hasProtonStorage =
      doc.storage?.provider === 'proton_drive' && Boolean(doc.storage.share_id);

    if (hasProtonStorage) {
      if (!isWeb || !protonSupported) {
        setDeleteDialogVisible(false);
        showError(
          'Proton-backed documents can only be deleted from the web app with Proton Drive connected.'
        );
        return;
      }
      if (!protonSession) {
        setDeleteDialogVisible(false);
        showError('Connect Proton Drive before deleting this document.');
        return;
      }
    }

    setDeleting(true);
    clearError();
    try {
      if (hasProtonStorage && doc.storage) {
        const proton = await import('@/lib/proton-drive/load-proton.web');
        await proton.trashProtonFile(doc.storage.share_id, doc.storage.node_id);
      }

      const response = await authenticatedFetch(`/documents/${doc.id}`, {
        method: 'DELETE',
        token,
        onUnauthorized: handleUnauthorized,
      });
      if (!response.ok) {
        const bodyText = await response.text();
        throw new Error(
          bodyText
            ? `Request failed (${response.status}): ${bodyText}`
            : `Request failed with status ${response.status}`
        );
      }

      setDeleteDialogVisible(false);
      closeModal();
      onDocumentUpdated?.();
      await load();
      showSuccess(`Document "${doc.title}" deleted.`);
    } catch (err: unknown) {
      console.error(err);
      const msg = err instanceof Error ? err.message : 'Failed to delete document';
      setDeleteDialogVisible(false);
      showError(msg);
    } finally {
      setDeleting(false);
    }
  };

  /** Gives the values to save, or `null` after it shows why it cannot save. */
  const validateEdit = () => {
    if (!token || !selected) {
      showError('No authentication token available.');
      return null;
    }
    if (!editTitle.trim() || !editContent.trim()) {
      showError('Please enter a title and content.');
      return null;
    }
    if (isWeb && pickedFile && !protonSession) {
      showError('Connect Proton Drive before uploading a file on web.');
      return null;
    }

    const issuedDate = parseOptionalDateInput(editIssuedDateInput);
    if (!issuedDate.ok) {
      showError('Issue date must be in YYYY-MM-DD format.');
      return null;
    }
    const expireDate = parseOptionalDateInput(editExpireDateInput);
    if (!expireDate.ok) {
      showError('Expire date must be in YYYY-MM-DD format.');
      return null;
    }

    return {
      token,
      document: selected,
      tags: parseTags(editTagsInput),
      issuedDate: issuedDate.value,
      expireDate: expireDate.value,
    };
  };

  /**
   * Asks before a save that deletes reminders. It asks at Save and not on a field
   * change, because a web date input is empty while the user edits one part of it.
   *
   * ```text
   * User -> DocumentList : Save
   * DocumentList -> DocumentList : validateEdit
   * alt invalid
   *   DocumentList --> User : error banner
   * else expiry date cleared and the Document may have reminders
   *   DocumentList -> ConfirmDialog : show
   *   alt Confirm
   *     DocumentList -> API : saveEdit
   *   else Cancel
   *     DocumentList -> DocumentList : restore the saved expiry date (no request)
   *   end
   * else
   *   DocumentList -> API : saveEdit
   * end
   * ```
   */
  const handleSave = async () => {
    clearError();
    extraction.discardScan();
    const edit = validateEdit();
    if (!edit) {
      return;
    }
    if (edit.expireDate === null && edit.document.expire_date && mayHaveReminders) {
      setClearDateDialogVisible(true);
      return;
    }
    await saveEdit(edit);
  };

  const confirmClearDate = () => {
    setClearDateDialogVisible(false);
    const edit = validateEdit();
    if (edit) {
      void saveEdit(edit);
    }
  };

  const cancelClearDate = () => {
    setClearDateDialogVisible(false);
    setEditExpireDateInput(formatIsoDateForInput(selected?.expire_date));
  };

  /**
   * Saves document edits via one of three API paths:
   *   web + new file + Proton  -> PUT /documents/json/{id} (after Proton upload)
   *   new file (native)        -> PUT /documents/{id} multipart
   *   metadata only            -> PUT /documents/json/{id}
   */
  const saveEdit = async ({
    token,
    document,
    tags,
    issuedDate,
    expireDate,
  }: NonNullable<ReturnType<typeof validateEdit>>) => {
    setSaving(true);
    try {
      let response: Response;

      if (isWeb && pickedFile && protonSession) {
        const proton = await import('@/lib/proton-drive/load-proton.web');
        const file = await assetToFile(pickedFile);
        const storage = await proton.uploadToLifemancloudFolder(file, undefined, pickedFile.name);
        const payload: UpdateDocumentCommand = {
          title: editTitle.trim(),
          content: editContent.trim(),
          tags,
          issued_date: issuedDate,
          expire_date: expireDate,
          storage: {
            provider: storage.provider,
            share_id: storage.shareId,
            node_id: storage.nodeId,
            filename: storage.filename,
            mime_type: storage.mimeType,
          },
        };

        response = await apiFetch(`/documents/json/${document.id}`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          onUnauthorized: handleUnauthorized,
        });
      } else if (pickedFile) {
        const payload: UpdateDocumentCommand = {
          title: editTitle.trim(),
          content: editContent.trim(),
          tags,
          issued_date: issuedDate,
          expire_date: expireDate,
          storage: null,
        };
        const formData = new FormData();
        formData.append('json', JSON.stringify(payload));
        if (pickedFile.file) {
          formData.append('file', pickedFile.file);
        } else {
          formData.append('file', {
            uri: pickedFile.uri,
            name: pickedFile.name,
            type: pickedFile.mimeType ?? 'application/octet-stream',
          } as any);
        }

        response = await apiFetch(`/documents/${document.id}`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: formData,
          onUnauthorized: handleUnauthorized,
        });
      } else {
        const payload: UpdateDocumentCommand = {
          title: editTitle.trim(),
          content: editContent.trim(),
          tags,
          issued_date: issuedDate,
          expire_date: expireDate,
          storage: null,
        };

        response = await apiFetch(`/documents/json/${document.id}`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          onUnauthorized: handleUnauthorized,
        });
      }

      const bodyText = await response.text();
      if (!response.ok) {
        throw new Error(
          bodyText
            ? `Request failed (${response.status}): ${bodyText}`
            : `Request failed with status ${response.status}`
        );
      }

      const updated = parseDocumentDto(JSON.parse(bodyText) as unknown);
      setDocuments((prev) =>
        prev.map((doc) => (doc.id === updated.id ? updated : doc))
      );
      setSelected(updated);
      setIsEditing(false);
      setPickedFile(null);
      extraction.reset();
      setOverwriteProposal(null);
      onDocumentUpdated?.();
      showSuccess(`Document "${updated.title}" updated.`);
    } catch (err: unknown) {
      console.error(err);
      const msg = err instanceof Error ? err.message : 'Something went wrong';
      showError(msg);
    } finally {
      setSaving(false);
    }
  };

  const pickFile = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.length) {
      return;
    }
    setPickedFile(result.assets[0]);
  };

  const toolbar = showToolbar ? (
    <View style={styles.toolbarRow}>
      <Text style={styles.sectionTitle}>Your documents</Text>
      <Button
        variant="outline"
        label={loading ? 'Loading…' : 'Refresh'}
        onPress={() => void load()}
        disabled={loading || !token}
        accessibilityLabel={loading ? 'Loading documents' : 'Refresh documents'}
        style={styles.refreshButton}
        labelStyle={styles.refreshButtonText}
      />
    </View>
  ) : null;

  const searchField = token ? (
    <TextInput
      style={styles.searchInput}
      value={titleSearchInput}
      onChangeText={setTitleSearchInput}
      placeholder="Search by title"
      placeholderTextColor={palette.icon}
      accessibilityLabel="Search documents by title"
      autoCorrect={false}
      autoCapitalize="none"
      clearButtonMode="while-editing"
    />
  ) : null;

  const stickySearch = (
    <ManagerStickyFilterChrome
      accessibilityLabel="Document title search"
      testID="document-title-search-chrome"
    >
      {searchField}
    </ManagerStickyFilterChrome>
  );

  const emptyHint = debouncedTitleContains
    ? 'No matching documents.'
    : 'No documents yet.';

  const hasTable = token && !error && documents.length > 0;

  const feedbackBanner =
    feedback != null ? (
      <ManagerFeedbackBanner
        tone={feedback.tone}
        message={feedback.message}
        onDismiss={dismiss}
      />
    ) : null;

  return (
    <View style={styles.container}>
      {selected == null ? feedbackBanner : null}
      {toolbar}
      {/* Sticky search sits outside horizontal table scroll so page scroll can pin it. */}
      {stickySearch}
      {hasTable ? (
        <ScrollView
          horizontal
          style={styles.tableScroll}
          contentContainerStyle={styles.tableScrollContent}
          showsHorizontalScrollIndicator
          testID="documents-table-scroll"
        >
          <View style={styles.tableBlock} testID="documents-table-block">
            <DocumentGrid documents={documents} onRowPress={setSelected} />
          </View>
        </ScrollView>
      ) : (
        <>
          {!token ? (
            <Text style={styles.hint}>Sign in to see your documents.</Text>
          ) : loading && documents.length === 0 ? (
            <ManagerListSkeleton accessibilityLabel="Loading document list" />
          ) : error ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : (
            <Text style={styles.hint}>{emptyHint}</Text>
          )}
        </>
      )}

      <Modal
        visible={selected !== null}
        animationType="fade"
        transparent
        // Web uses useWebEscapeClose only. react-native-web calls this on the Escape keyup,
        // after a dialog closed on the keydown, and that would close the Document too.
        onRequestClose={isWeb ? undefined : requestClose}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <ScrollView
              style={styles.modalScroll}
              keyboardShouldPersistTaps="handled"
            >
              {isEditing ? (
                <>
                  <Text style={styles.modalTitle}>Edit document</Text>

                  <DocumentExtractControls
                    extraction={extraction}
                    disabled={saving || overwriteProposal !== null}
                  />

                  <FieldLabel label="Title" required style={styles.label} />
                  <TextInput
                    style={styles.input}
                    value={editTitle}
                    onChangeText={setEditTitle}
                    placeholder="Document title"
                    placeholderTextColor={palette.icon}
                    aria-required
                  />

                  <FieldLabel label="Content" required style={styles.label} />
                  <TextInput
                    style={[styles.input, styles.inputMultiline]}
                    value={editContent}
                    onChangeText={setEditContent}
                    placeholder="Document content"
                    placeholderTextColor={palette.icon}
                    multiline
                    textAlignVertical="top"
                    aria-required
                  />

                  <Text style={styles.label}>Tags (optional, comma-separated)</Text>
                  <TextInput
                    style={styles.input}
                    value={editTagsInput}
                    onChangeText={setEditTagsInput}
                    placeholder="e.g. work, notes"
                    placeholderTextColor={palette.icon}
                  />

                  <Text style={styles.label}>Issue date (optional)</Text>
                  <DatePicker
                    value={editIssuedDateInput}
                    onChange={setEditIssuedDateInput}
                    accessibilityLabel="Issue date"
                    placeholder="YYYY-MM-DD"
                  />

                  <Text style={styles.label}>Expire date (optional)</Text>
                  <DatePicker
                    value={editExpireDateInput}
                    onChange={setEditExpireDateInput}
                    accessibilityLabel="Expire date"
                    placeholder="YYYY-MM-DD"
                  />

                  <Text style={styles.label}>File (optional)</Text>
                  {isWeb && protonSupported && !protonSession ? (
                    <Text style={styles.hint}>
                      Connect Proton Drive above to replace files on web.
                    </Text>
                  ) : null}
                  <View style={styles.fileRow}>
                    <Button
                      variant="secondary"
                      label="Choose file"
                      onPress={() => void pickFile()}
                      disabled={saving}
                      accessibilityLabel="Choose file"
                    />
                    {pickedFile ? (
                      <>
                        <Text style={styles.fileName} numberOfLines={1}>
                          {pickedFile.name}
                        </Text>
                        <TouchableOpacity
                          onPress={() => setPickedFile(null)}
                          accessibilityLabel="Clear selected file"
                        >
                          <Text style={styles.hint}>Clear</Text>
                        </TouchableOpacity>
                      </>
                    ) : selected?.storage?.provider === 'proton_drive' ? (
                      <Text style={styles.hint}>
                        Current: {selected.storage.filename}
                      </Text>
                    ) : null}
                  </View>
                </>
              ) : (
                <>
                  <Text style={styles.modalTitle}>{selected?.title ?? ''}</Text>
                  <Text style={styles.metaRow}>
                    <Text style={styles.metaLabel}>Created: </Text>
                    {formatDisplayDate(selected?.created_at)}
                  </Text>
                  <Text style={styles.metaRow}>
                    <Text style={styles.metaLabel}>Tags: </Text>
                    {selected?.tags.length ? selected.tags.join(', ') : '—'}
                  </Text>
                  <Text style={styles.metaRow}>
                    <Text style={styles.metaLabel}>Issued: </Text>
                    {formatDisplayDate(selected?.issued_date)}
                  </Text>
                  <Text style={styles.metaRow}>
                    <Text style={styles.metaLabel}>Expires: </Text>
                    {formatDisplayDate(selected?.expire_date)}
                  </Text>
                  {selected ? (
                    <DocumentAlertsControl
                      key={selected.id}
                      alerts={alerts}
                      hasExpireDate={Boolean(selected.expire_date)}
                      onSuccess={(message) => {
                        showSuccess(message);
                        // A removed reminder can remove a fired alert.
                        onDocumentUpdated?.();
                      }}
                      onError={showError}
                      onDialogVisibleChange={setAlertsDialogVisible}
                    />
                  ) : null}
                  {selected?.storage?.provider === 'proton_drive' ? (
                    <DocumentProtonPreview
                      storage={selected.storage}
                      hasSession={Boolean(protonSession)}
                      protonSupported={protonSupported}
                      preview={protonPreview}
                      loading={protonPreviewLoading}
                      error={protonPreviewError}
                    />
                  ) : null}
                  <Text style={styles.modalContent}>{selected?.content ?? ''}</Text>
                </>
              )}
            </ScrollView>
            {selected != null ? feedbackBanner : null}
            <View style={styles.modalActions}>
              {isEditing ? (
                <>
                  <Button
                    variant="outline"
                    label={saving ? 'Saving…' : 'Save'}
                    onPress={() => void handleSave()}
                    disabled={
                      saving ||
                      extraction.extracting ||
                      overwriteProposal !== null ||
                      clearDateDialogVisible
                    }
                    accessibilityLabel="Save document"
                    style={styles.modalActionButton}
                    labelStyle={styles.modalActionText}
                  />
                  <View style={styles.modalActionDivider} />
                  <Button
                    variant="outline"
                    label="Cancel"
                    onPress={cancelEdit}
                    disabled={saving}
                    accessibilityLabel="Cancel edit"
                    style={styles.modalActionButton}
                    labelStyle={styles.modalActionText}
                  />
                </>
              ) : (
                <>
                  {isProtonStorage && isWeb && protonSupported ? (
                    <>
                      <Button
                        variant="outline"
                        label={protonDownloading ? 'Downloading…' : 'Download'}
                        onPress={() => void handleProtonDownload()}
                        disabled={
                          protonDownloading ||
                          !protonSession ||
                          protonPreviewLoading ||
                          deleting
                        }
                        accessibilityLabel="Download document from Proton Drive"
                        style={styles.modalActionButton}
                        labelStyle={styles.modalActionText}
                      />
                      <View style={styles.modalActionDivider} />
                    </>
                  ) : null}
                  <Button
                    variant="outline"
                    label="Edit"
                    onPress={startEdit}
                    disabled={deleting}
                    accessibilityLabel="Edit document"
                    style={styles.modalActionButton}
                    labelStyle={styles.modalActionText}
                  />
                  <View style={styles.modalActionDivider} />
                  <Button
                    variant="outline"
                    label={deleting ? 'Deleting…' : 'Delete'}
                    onPress={() => setDeleteDialogVisible(true)}
                    disabled={deleting}
                    accessibilityLabel="Delete document"
                    style={styles.modalActionButton}
                    labelStyle={styles.modalActionText}
                  />
                  <View style={styles.modalActionDivider} />
                  <Button
                    variant="outline"
                    label="Close"
                    onPress={closeModal}
                    disabled={deleting}
                    accessibilityLabel="Close document"
                    style={styles.modalActionButton}
                    labelStyle={styles.modalActionText}
                  />
                </>
              )}
            </View>
          </View>
        </View>
        {/* Inside this Modal: iOS can refuse a second Modal from the screen behind it. */}
        <ExtractionOverwriteModal
          visible={overwriteProposal !== null}
          overwrites={overwriteProposal ?? []}
          onConfirm={confirmOverwrites}
          onCancel={cancelOverwrites}
        />
        <ConfirmDialog
          visible={clearDateDialogVisible}
          title="Clear the expiry date?"
          message={
            remindersKnownOn
              ? 'The reminders of this document will be deleted.'
              : 'Any reminders of this document will be deleted.'
          }
          destructive
          onConfirm={confirmClearDate}
          onCancel={cancelClearDate}
        />
      </Modal>
      <ConfirmDialog
        visible={deleteDialogVisible}
        title="Delete document?"
        message={
          isProtonStorage
            ? `Delete "${selected?.title ?? 'this document'}" from Lifemancloud and move its file to Proton Drive trash? This cannot be undone in Lifemancloud.`
            : `Delete "${selected?.title ?? 'this document'}" from Lifemancloud? This cannot be undone.`
        }
        confirmLabel="Delete"
        cancelLabel="Cancel"
        destructive
        onCancel={() => {
          if (!deleting) {
            setDeleteDialogVisible(false);
          }
        }}
        onConfirm={() => void handleDeleteConfirm()}
      />
    </View>
  );
}
