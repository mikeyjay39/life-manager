import type {
  CreateDocumentCommand,
  DocumentDto,
  DocumentStorageRefDto,
  ExtractDocumentErrorDto,
  ExtractDocumentResponseDto,
  ExtractedDocumentFieldsDto,
  ExtractionLimitsDto,
} from '@/lib/api/types';
import type { ProtonStorageUploadResult } from '@/lib/proton-drive/types';

const DATE_INPUT_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type ParseOptionalDateResult =
  | { ok: true; value: string | null }
  | { ok: false };

/** Parses one Document from a GET /documents or PUT /documents/{id} response. */
export function parseDocumentDto(item: unknown): DocumentDto {
  const d = item as Record<string, unknown>;
  const storageRaw = d.storage as Record<string, unknown> | null | undefined;
  const storage =
    storageRaw && typeof storageRaw === 'object'
      ? {
          provider: String(storageRaw.provider ?? ''),
          share_id: String(storageRaw.share_id ?? ''),
          node_id: String(storageRaw.node_id ?? ''),
          filename: String(storageRaw.filename ?? ''),
          mime_type:
            storageRaw.mime_type != null ? String(storageRaw.mime_type) : null,
        }
      : null;

  return {
    id: String(d.id ?? ''),
    title: String(d.title ?? ''),
    content: String(d.content ?? ''),
    tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
    created_at: String(d.created_at ?? ''),
    issued_date: d.issued_date != null ? String(d.issued_date) : null,
    expire_date: d.expire_date != null ? String(d.expire_date) : null,
    storage,
  };
}

/**
 * Parses a create-document response body.
 * Returns null when JSON is invalid or id is missing — never invents an id.
 */
export function parseCreatedDocumentResponse(bodyText: string): DocumentDto | null {
  try {
    const raw = JSON.parse(bodyText) as unknown;
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const d = raw as Record<string, unknown>;
    const id = typeof d.id === 'string' ? d.id.trim() : '';
    if (!id) {
      return null;
    }
    const title = typeof d.title === 'string' ? d.title : '';
    const storageRaw = d.storage as Record<string, unknown> | null | undefined;
    const storage =
      storageRaw && typeof storageRaw === 'object'
        ? {
            provider: String(storageRaw.provider ?? ''),
            share_id: String(storageRaw.share_id ?? ''),
            node_id: String(storageRaw.node_id ?? ''),
            filename: String(storageRaw.filename ?? ''),
            mime_type:
              storageRaw.mime_type != null ? String(storageRaw.mime_type) : null,
          }
        : null;

    return {
      id,
      title,
      content: typeof d.content === 'string' ? d.content : '',
      tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
      created_at: typeof d.created_at === 'string' ? d.created_at : '',
      issued_date: d.issued_date != null ? String(d.issued_date) : null,
      expire_date: d.expire_date != null ? String(d.expire_date) : null,
      storage,
    };
  } catch {
    return null;
  }
}

export function parseOptionalDateInput(value: string): ParseOptionalDateResult {
  const trimmed = value.trim();
  if (trimmed === '') {
    return { ok: true, value: null };
  }

  if (!DATE_INPUT_PATTERN.test(trimmed)) {
    return { ok: false };
  }

  const [year, month, day] = trimmed.split('-').map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return { ok: false };
  }

  return { ok: true, value: `${trimmed}T00:00:00` };
}

/** Converts an ISO datetime string (or null) to YYYY-MM-DD for date inputs. */
export function formatIsoDateForInput(iso: string | null | undefined): string {
  if (!iso) {
    return '';
  }
  return iso.slice(0, 10);
}

export function parseTags(input: string): string[] {
  return input
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

/** Raw text values of the Document create form. */
export type DocumentFormInput = {
  title: string;
  content: string;
  tagsInput: string;
  issuedDateInput: string;
  expireDateInput: string;
};

export type BuildCreateDocumentCommandResult =
  | { ok: true; value: CreateDocumentCommand }
  | { ok: false; message: string };

/**
 * Validates the form text and builds the create payload with `storage: null`.
 * The caller sets `storage` after a Proton upload.
 */
export function buildCreateDocumentCommand(
  input: DocumentFormInput
): BuildCreateDocumentCommandResult {
  const title = input.title.trim();
  const content = input.content.trim();
  if (!title || !content) {
    return { ok: false, message: 'Please enter a title and content.' };
  }

  const issuedDate = parseOptionalDateInput(input.issuedDateInput);
  if (!issuedDate.ok) {
    return { ok: false, message: 'Issue date must be in YYYY-MM-DD format.' };
  }

  const expireDate = parseOptionalDateInput(input.expireDateInput);
  if (!expireDate.ok) {
    return { ok: false, message: 'Expire date must be in YYYY-MM-DD format.' };
  }

  return {
    ok: true,
    value: {
      title,
      content,
      tags: parseTags(input.tagsInput),
      issued_date: issuedDate.value,
      expire_date: expireDate.value,
      storage: null,
    },
  };
}

/**
 * Builds the Document that a Car or maintenance write created from `draft`.
 * The write response gives only the id, and the client already has the rest,
 * so it does not read the Document again. `created_at` is the client time in
 * the server format (naive UTC). The next GET /documents list replaces it.
 */
export function documentFromDraft(
  id: string,
  draft: CreateDocumentCommand,
  createdAt: Date = new Date()
): DocumentDto {
  return {
    id,
    title: draft.title,
    content: draft.content,
    tags: [...draft.tags],
    created_at: createdAt.toISOString().replace(/Z$/, ''),
    issued_date: draft.issued_date,
    expire_date: draft.expire_date,
    storage: draft.storage ? { ...draft.storage } : null,
  };
}

/** Maps a Proton Drive upload result to the API storage reference. */
export function storageRefFromProtonUpload(
  upload: ProtonStorageUploadResult
): DocumentStorageRefDto {
  return {
    provider: upload.provider,
    share_id: upload.shareId,
    node_id: upload.nodeId,
    filename: upload.filename,
    mime_type: upload.mimeType,
  };
}

export type MergeExtractedFieldsResult = {
  next: DocumentFormInput;
  filledCount: number;
};

type TextFieldKey = 'title' | 'content' | 'issuedDateInput' | 'expireDateInput';

function nonEmptyTrimmed(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/** Joins tags in order and drops later case-insensitive duplicates. */
function unionTags(tags: string[]): string {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const tag of tags) {
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(tag);
    }
  }
  return unique.join(', ');
}

/**
 * Tags fill only while the user has not changed them. The extracted tags are
 * added after the current tags, so a Car prefill tag (for example `insurance`)
 * stays on the Document.
 */
function mergeTags(
  currentTagsInput: string,
  extractedTags: string[],
  initialTags: string
): string | null {
  const untouched =
    currentTagsInput.trim() === '' || currentTagsInput === initialTags;
  const usableTags = extractedTags.map((t) => t.trim()).filter((t) => t !== '');
  if (!untouched || usableTags.length === 0) {
    return null;
  }
  const merged = unionTags([...parseTags(currentTagsInput), ...usableTags]);
  return merged === currentTagsInput ? null : merged;
}

/**
 * Puts extracted values into the empty form fields only. A value that the
 * user typed always wins, so an extraction never overwrites their work.
 */
export function mergeExtractedFields(
  current: DocumentFormInput,
  extracted: ExtractedDocumentFieldsDto,
  initialTags: string
): MergeExtractedFieldsResult {
  const extractedText: Record<TextFieldKey, string | null> = {
    title: extracted.title,
    content: extracted.content,
    issuedDateInput: extracted.issued_date,
    expireDateInput: extracted.expire_date,
  };
  const next: DocumentFormInput = { ...current };
  let filledCount = 0;

  for (const key of Object.keys(extractedText) as TextFieldKey[]) {
    const value = nonEmptyTrimmed(extractedText[key]);
    if (current[key].trim() === '' && value !== null) {
      next[key] = value;
      filledCount += 1;
    }
  }

  const tags = mergeTags(current.tagsInput, extracted.tags, initialTags);
  if (tags !== null) {
    next.tagsInput = tags;
    filledCount += 1;
  }

  return { next, filledCount };
}

export type FileName = string;

/** Where the extracted fields came from. */
export type ExtractOrigin = { kind: 'file'; fileName: FileName } | { kind: 'scan' };

/** Text for the origin in the middle of a banner sentence. */
export function describeExtractOrigin(origin: ExtractOrigin): string {
  const { kind } = origin;
  switch (kind) {
    case 'file':
      return origin.fileName;
    case 'scan':
      return 'the scanned page';
    default:
      return kind satisfies never;
  }
}

export type ExtractionOverwriteField = keyof DocumentFormInput;

export type ExtractionOverwrite = {
  field: ExtractionOverwriteField;
  label: string;
  /** Current form value (raw form string). */
  before: string;
  /** Extracted value. Trimmed. Tags join with ", ". */
  after: string;
};

export type EditExtractionPlan = {
  /** Current values plus fills of empty fields only. */
  next: DocumentFormInput;
  filledCount: number;
  /** Fields for which the extraction returned a usable value. */
  usableCount: number;
  /** Non-empty fields whose extracted value differs. */
  overwrites: ExtractionOverwrite[];
};

const OVERWRITE_FIELDS: { field: ExtractionOverwriteField; label: string }[] = [
  { field: 'title', label: 'Title' },
  { field: 'content', label: 'Content' },
  { field: 'tagsInput', label: 'Tags' },
  { field: 'issuedDateInput', label: 'Issue date' },
  { field: 'expireDateInput', label: 'Expire date' },
];

function sortedLowercaseTags(tags: string[]): string[] {
  return tags.map((tag) => tag.toLowerCase()).sort();
}

function sameTagSet(left: string[], right: string[]): boolean {
  const a = sortedLowercaseTags(left);
  const b = sortedLowercaseTags(right);
  return a.length === b.length && a.every((tag, index) => tag === b[index]);
}

/** The extracted value of one field as form text, or null when unusable. */
function extractedFormValue(
  field: ExtractionOverwriteField,
  extracted: ExtractedDocumentFieldsDto
): string | null {
  switch (field) {
    case 'title':
      return nonEmptyTrimmed(extracted.title);
    case 'content':
      return nonEmptyTrimmed(extracted.content);
    case 'issuedDateInput':
      return nonEmptyTrimmed(extracted.issued_date);
    case 'expireDateInput':
      return nonEmptyTrimmed(extracted.expire_date);
    case 'tagsInput': {
      const usable = extracted.tags.map((t) => t.trim()).filter((t) => t !== '');
      return usable.length === 0 ? null : unionTags(usable);
    }
    default:
      return field satisfies never;
  }
}

function isDifferentValue(
  field: ExtractionOverwriteField,
  currentValue: string,
  extractedValue: string
): boolean {
  if (field === 'tagsInput') {
    return !sameTagSet(parseTags(currentValue), parseTags(extractedValue));
  }
  return currentValue.trim() !== extractedValue;
}

/**
 * Plans an edit-form extraction. Empty fields fill at once. A non-empty field
 * with a different extracted value becomes a proposed overwrite that the user
 * must confirm. Tags are proposed as a union, so no current tag is lost.
 */
export function planEditExtraction(
  current: DocumentFormInput,
  extracted: ExtractedDocumentFieldsDto
): EditExtractionPlan {
  const { next, filledCount } = mergeExtractedFields(current, extracted, '');
  const overwrites: ExtractionOverwrite[] = [];
  let usableCount = 0;

  for (const { field, label } of OVERWRITE_FIELDS) {
    const value = extractedFormValue(field, extracted);
    const currentValue = current[field];
    if (value !== null) {
      usableCount += 1;
    }
    if (value === null || currentValue.trim() === '') {
      continue;
    }
    const after =
      field === 'tagsInput' ? unionTags([...parseTags(currentValue), ...parseTags(value)]) : value;
    if (isDifferentValue(field, currentValue, after)) {
      overwrites.push({ field, label, before: currentValue, after });
    }
  }

  return { next, filledCount, usableCount, overwrites };
}

/** Returns the values with each selected proposal applied. */
export function applyExtractionOverwrites(
  values: DocumentFormInput,
  selected: ExtractionOverwrite[]
): DocumentFormInput {
  const next = { ...values };
  for (const overwrite of selected) {
    next[overwrite.field] = overwrite.after;
  }
  return next;
}

/** Success banner text after an edit-form extraction. */
export function editExtractionBannerMessage(
  origin: ExtractOrigin,
  { filledCount, usableCount, overwrites }: Omit<EditExtractionPlan, 'next'>
): string {
  const source = describeExtractOrigin(origin);
  const changes = pluralize(overwrites.length, 'proposed change');
  if (filledCount === 0 && overwrites.length > 0) {
    return `Found ${changes} in ${source}.`;
  }
  if (filledCount === 0) {
    return usableCount === 0
      ? `No fields found in ${source}.`
      : `No new values in ${source}. The form already shows them.`;
  }
  const review = overwrites.length > 0 ? ` Review ${changes}.` : '';
  return `Filled ${pluralize(filledCount, 'field')} from ${source}. Review before you save.${review}`;
}

/** Banner text after the user accepts proposed overwrites. */
export function overwritesAppliedMessage(count: number): string {
  return `Replaced ${pluralize(count, 'value')} from the extraction. Review before you save.`;
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** Success banner text after an extraction. */
export function extractionBannerMessage(origin: ExtractOrigin, filledCount: number): string {
  const source = describeExtractOrigin(origin);
  if (filledCount === 0) {
    return `No fields found in ${source}.`;
  }
  return `Filled ${pluralize(filledCount, 'field')} from ${source}. Review before you submit.`;
}

function asJsonObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function parseJsonObject(bodyText: string): Record<string, unknown> | null {
  try {
    return asJsonObject(JSON.parse(bodyText));
  } catch {
    return null;
  }
}

/** The backend message of an extract error body, else a status fallback. */
export function extractErrorMessage(
  body: ExtractDocumentErrorDto | null,
  status: number
): string {
  if (body && body.message.trim() !== '') {
    return body.message;
  }
  return `Extraction failed (status ${status}).`;
}

/** Reads an ExtractionLimitsDto object. Null when a number is missing. */
function readExtractionLimits(value: unknown): ExtractionLimitsDto | null {
  const raw = asJsonObject(value);
  if (!raw) {
    return null;
  }
  const { daily_limit_per_user, remaining_today, max_file_bytes, max_pdf_pages } = raw;
  if (
    typeof daily_limit_per_user !== 'number' ||
    typeof remaining_today !== 'number' ||
    typeof max_file_bytes !== 'number' ||
    typeof max_pdf_pages !== 'number'
  ) {
    return null;
  }
  return { daily_limit_per_user, remaining_today, max_file_bytes, max_pdf_pages };
}

/** Parses GET /documents/extract/limits. Null when a number is missing. */
export function parseExtractionLimits(bodyText: string): ExtractionLimitsDto | null {
  return readExtractionLimits(parseJsonObject(bodyText));
}

/**
 * Parses a POST /documents/extract error body. Null when `error` or
 * `message` is not a string. Only errors after the daily reserve carry
 * `limits`; an incomplete `limits` object is dropped.
 */
export function parseExtractErrorBody(bodyText: string): ExtractDocumentErrorDto | null {
  const raw = parseJsonObject(bodyText);
  if (!raw || typeof raw.error !== 'string' || typeof raw.message !== 'string') {
    return null;
  }
  const limits = readExtractionLimits(raw.limits);
  return {
    error: raw.error,
    message: raw.message,
    ...(limits ? { limits } : {}),
  };
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function readExtractedFields(value: unknown): ExtractedDocumentFieldsDto | null {
  const raw = asJsonObject(value);
  if (!raw) {
    return null;
  }
  return {
    title: stringOrNull(raw.title),
    content: stringOrNull(raw.content),
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter((tag): tag is string => typeof tag === 'string')
      : [],
    issued_date: stringOrNull(raw.issued_date),
    expire_date: stringOrNull(raw.expire_date),
  };
}

/**
 * Parses a POST /documents/extract success body. Null when `fields` is not an
 * object or `limits` is incomplete.
 */
export function parseExtractResponse(bodyText: string): ExtractDocumentResponseDto | null {
  const raw = parseJsonObject(bodyText);
  const fields = readExtractedFields(raw?.fields);
  const limits = readExtractionLimits(raw?.limits);
  if (!fields || !limits) {
    return null;
  }
  return { fields, limits };
}
