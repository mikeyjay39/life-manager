import { describe, expect, it } from 'vitest';
import {
  applyExtractionOverwrites,
  buildCreateDocumentCommand,
  editExtractionBannerMessage,
  planEditExtraction,
  documentFromDraft,
  extractErrorMessage,
  extractionBannerMessage,
  formatIsoDateForInput,
  mergeExtractedFields,
  parseCreatedDocumentResponse,
  parseExtractErrorBody,
  parseExtractResponse,
  parseExtractionLimits,
  parseOptionalDateInput,
  parseTags,
  storageRefFromProtonUpload,
  type DocumentFormInput,
} from './document-create-form-utils';
import type { ExtractedDocumentFieldsDto } from '@/lib/api/types';

describe('parseOptionalDateInput', () => {
  it('returns null for empty or whitespace input', () => {
    expect(parseOptionalDateInput('')).toEqual({ ok: true, value: null });
    expect(parseOptionalDateInput('   ')).toEqual({ ok: true, value: null });
  });

  it('converts valid YYYY-MM-DD to naive datetime string', () => {
    expect(parseOptionalDateInput('2024-06-01')).toEqual({
      ok: true,
      value: '2024-06-01T00:00:00',
    });
    expect(parseOptionalDateInput(' 2026-12-31 ')).toEqual({
      ok: true,
      value: '2026-12-31T00:00:00',
    });
  });

  it('rejects invalid format or calendar dates', () => {
    expect(parseOptionalDateInput('06/01/2024')).toEqual({ ok: false });
    expect(parseOptionalDateInput('2024-6-1')).toEqual({ ok: false });
    expect(parseOptionalDateInput('2024-13-01')).toEqual({ ok: false });
    expect(parseOptionalDateInput('2024-02-30')).toEqual({ ok: false });
    expect(parseOptionalDateInput('not-a-date')).toEqual({ ok: false });
  });
});

describe('formatIsoDateForInput', () => {
  it('returns empty string for null or undefined', () => {
    expect(formatIsoDateForInput(null)).toBe('');
    expect(formatIsoDateForInput(undefined)).toBe('');
  });

  it('slices ISO datetime to YYYY-MM-DD', () => {
    expect(formatIsoDateForInput('2024-06-01T00:00:00')).toBe('2024-06-01');
  });
});

describe('parseTags', () => {
  it('splits comma-separated tags and trims empty entries', () => {
    expect(parseTags('tax, 2024, , finance')).toEqual(['tax', '2024', 'finance']);
  });
});

describe('parseCreatedDocumentResponse', () => {
  it('returns DocumentDto with id and title when body is valid', () => {
    // Given a create response with id and title
    const body = JSON.stringify({
      id: '550e8400-e29b-41d4-a716-446655440000',
      title: 'Policy',
      content: 'body',
      tags: ['car'],
      created_at: '2026-01-01T00:00:00',
      issued_date: null,
      expire_date: null,
      storage: null,
    });
    // When parsed
    const parsed = parseCreatedDocumentResponse(body);
    // Then id and title are present
    expect(parsed).toMatchObject({
      id: '550e8400-e29b-41d4-a716-446655440000',
      title: 'Policy',
    });
  });

  it('returns null when JSON is invalid', () => {
    expect(parseCreatedDocumentResponse('not-json')).toBeNull();
  });

  it('returns null when id is missing or blank', () => {
    expect(parseCreatedDocumentResponse(JSON.stringify({ title: 'X' }))).toBeNull();
    expect(
      parseCreatedDocumentResponse(JSON.stringify({ id: '  ', title: 'X' }))
    ).toBeNull();
  });
});

describe('buildCreateDocumentCommand', () => {
  const validInput = {
    title: '  Insurance  ',
    content: ' Policy ',
    tagsInput: 'car, insurance, ',
    issuedDateInput: '2026-01-02',
    expireDateInput: '',
  };

  it('builds a trimmed payload with null storage', () => {
    expect(buildCreateDocumentCommand(validInput)).toEqual({
      ok: true,
      value: {
        title: 'Insurance',
        content: 'Policy',
        tags: ['car', 'insurance'],
        issued_date: '2026-01-02T00:00:00',
        expire_date: null,
        storage: null,
      },
    });
  });

  it('rejects a blank title or content', () => {
    const message = 'Please enter a title and content.';
    expect(buildCreateDocumentCommand({ ...validInput, title: ' ' })).toEqual({
      ok: false,
      message,
    });
    expect(buildCreateDocumentCommand({ ...validInput, content: '' })).toEqual({
      ok: false,
      message,
    });
  });

  it('rejects invalid issue and expire dates', () => {
    expect(
      buildCreateDocumentCommand({ ...validInput, issuedDateInput: '2026-13-01' })
    ).toEqual({ ok: false, message: 'Issue date must be in YYYY-MM-DD format.' });
    expect(
      buildCreateDocumentCommand({ ...validInput, expireDateInput: '01/02/2026' })
    ).toEqual({ ok: false, message: 'Expire date must be in YYYY-MM-DD format.' });
  });
});

describe('storageRefFromProtonUpload', () => {
  it('maps the upload result to the API storage reference', () => {
    expect(
      storageRefFromProtonUpload({
        provider: 'proton_drive',
        shareId: 'share-1',
        nodeId: 'node-1',
        filename: 'policy.pdf',
        mimeType: null,
      })
    ).toEqual({
      provider: 'proton_drive',
      share_id: 'share-1',
      node_id: 'node-1',
      filename: 'policy.pdf',
      mime_type: null,
    });
  });
});

describe('documentFromDraft', () => {
  it('copies the draft fields and uses the response id', () => {
    const storage = {
      provider: 'proton_drive',
      share_id: 'share',
      node_id: 'node',
      filename: 'insurance.pdf',
      mime_type: 'application/pdf',
    };

    const document = documentFromDraft(
      'doc-1',
      {
        title: 'Insurance',
        content: 'Policy',
        tags: ['Car'],
        issued_date: '2026-01-01T00:00:00',
        expire_date: null,
        storage,
      },
      new Date('2026-11-25T10:20:30.000Z')
    );

    expect(document).toEqual({
      id: 'doc-1',
      title: 'Insurance',
      content: 'Policy',
      tags: ['Car'],
      created_at: '2026-11-25T10:20:30.000',
      issued_date: '2026-01-01T00:00:00',
      expire_date: null,
      storage,
    });
  });

  it('keeps a null storage', () => {
    const document = documentFromDraft('doc-2', {
      title: 'Receipt',
      content: '',
      tags: [],
      issued_date: null,
      expire_date: null,
      storage: null,
    });

    expect(document.storage).toBeNull();
  });
});

const emptyForm: DocumentFormInput = {
  title: '',
  content: '',
  tagsInput: '',
  issuedDateInput: '',
  expireDateInput: '',
};

const fullExtraction: ExtractedDocumentFieldsDto = {
  title: 'Home insurance',
  content: 'Policy text',
  tags: ['insurance', 'home'],
  issued_date: '2025-01-01',
  expire_date: '2026-01-01',
};

describe('mergeExtractedFields', () => {
  it('given a typed title when all fields are extracted then keeps the title and fills 4 fields', () => {
    // Given a form with only the title typed
    const current = { ...emptyForm, title: 'My policy' };
    // When the extraction returns all fields
    const result = mergeExtractedFields(current, fullExtraction, '');
    // Then the title stays and the other 4 fields fill
    expect(result.filledCount).toBe(4);
    expect(result.next).toEqual({
      title: 'My policy',
      content: 'Policy text',
      tagsInput: 'insurance, home',
      issuedDateInput: '2025-01-01',
      expireDateInput: '2026-01-01',
    });
  });

  it('given an empty form when all fields are extracted then fills 5 fields', () => {
    const result = mergeExtractedFields(emptyForm, fullExtraction, '');
    expect(result.filledCount).toBe(5);
    expect(result.next.title).toBe('Home insurance');
  });

  it('given nothing is extracted then fills no field', () => {
    const result = mergeExtractedFields(
      emptyForm,
      { title: null, content: null, tags: [], issued_date: null, expire_date: null },
      ''
    );
    expect(result.filledCount).toBe(0);
    expect(result.next).toEqual(emptyForm);
  });

  it('given whitespace-only extracted values then does not fill them', () => {
    const result = mergeExtractedFields(
      emptyForm,
      { title: '  ', content: '\n', tags: [' ', ''], issued_date: ' ', expire_date: null },
      ''
    );
    expect(result.filledCount).toBe(0);
    expect(result.next).toEqual(emptyForm);
  });

  it('given whitespace-only current values then treats them as empty', () => {
    const result = mergeExtractedFields(
      { ...emptyForm, title: '   ' },
      { ...fullExtraction, content: null, tags: [], issued_date: null, expire_date: null },
      ''
    );
    expect(result.filledCount).toBe(1);
    expect(result.next.title).toBe('Home insurance');
  });

  it('given tags equal to the initial tags then fills the union of both', () => {
    // Given the Car prefill tag is still unchanged
    const current = { ...emptyForm, tagsInput: 'insurance' };
    // When the extraction returns tags
    const result = mergeExtractedFields(
      current,
      { ...fullExtraction, tags: ['Insurance', 'car'] },
      'insurance'
    );
    // Then the prefill tag stays first and duplicates go away
    expect(result.next.tagsInput).toBe('insurance, car');
    expect(result.filledCount).toBe(5);
  });

  it('given tags edited by the user then keeps them', () => {
    const current = { ...emptyForm, tagsInput: 'mine' };
    const result = mergeExtractedFields(current, fullExtraction, 'insurance');
    expect(result.next.tagsInput).toBe('mine');
    expect(result.filledCount).toBe(4);
  });

  it('given duplicate extracted tags then de-duplicates them case-insensitively', () => {
    const result = mergeExtractedFields(
      emptyForm,
      { ...fullExtraction, tags: ['Tax', ' tax ', 'TAX', '2024'] },
      ''
    );
    expect(result.next.tagsInput).toBe('Tax, 2024');
  });

  it('given initial tags that already hold every extracted tag then counts no tag change', () => {
    const current = { ...emptyForm, tagsInput: 'insurance' };
    const result = mergeExtractedFields(
      current,
      { title: null, content: null, tags: ['INSURANCE'], issued_date: null, expire_date: null },
      'insurance'
    );
    expect(result.next.tagsInput).toBe('insurance');
    expect(result.filledCount).toBe(0);
  });
});

describe('extractionBannerMessage', () => {
  const SCAN_FILE = { kind: 'file', fileName: 'scan.jpg' } as const;

  it('uses the plural for more than one field', () => {
    expect(extractionBannerMessage(SCAN_FILE, 4)).toBe(
      'Filled 4 fields from scan.jpg. Review before you submit.'
    );
  });

  it('uses the singular for one field', () => {
    expect(extractionBannerMessage(SCAN_FILE, 1)).toBe(
      'Filled 1 field from scan.jpg. Review before you submit.'
    );
  });

  it('says no fields were found for zero', () => {
    expect(extractionBannerMessage(SCAN_FILE, 0)).toBe('No fields found in scan.jpg.');
  });

  it('names the scanned page for a camera scan', () => {
    expect(extractionBannerMessage({ kind: 'scan' }, 0)).toBe('No fields found in the scanned page.');
  });
});

describe('extractErrorMessage', () => {
  it('returns the backend message from an error body', () => {
    expect(
      extractErrorMessage({ error: 'payload_too_large', message: 'File is too large' }, 413)
    ).toBe('File is too large');
  });

  it('falls back to the status when there is no body or the message is blank', () => {
    expect(extractErrorMessage(null, 503)).toBe('Extraction failed (status 503).');
    expect(extractErrorMessage({ error: 'too_many_requests', message: '  ' }, 429)).toBe(
      'Extraction failed (status 429).'
    );
  });
});

describe('parseExtractionLimits', () => {
  it('returns the limits from a valid body', () => {
    const limits = {
      daily_limit_per_user: 20,
      remaining_today: 3,
      max_file_bytes: 10485760,
      max_pdf_pages: 5,
    };
    expect(parseExtractionLimits(JSON.stringify(limits))).toEqual(limits);
  });

  it('returns null for invalid JSON or missing numbers', () => {
    expect(parseExtractionLimits('nope')).toBeNull();
    expect(parseExtractionLimits(JSON.stringify({ remaining_today: 1 }))).toBeNull();
  });
});

const sampleLimits = {
  daily_limit_per_user: 20,
  remaining_today: 7,
  max_file_bytes: 10485760,
  max_pdf_pages: 5,
};

describe('parseExtractResponse', () => {
  it('returns the fields and the limits from a valid body', () => {
    expect(
      parseExtractResponse(JSON.stringify({ fields: fullExtraction, limits: sampleLimits }))
    ).toEqual({ fields: fullExtraction, limits: sampleLimits });
  });

  it('maps missing or non-string field values to null and drops non-string tags', () => {
    const body = JSON.stringify({
      fields: { title: 5, tags: ['a', 3], issued_date: null },
      limits: sampleLimits,
    });
    expect(parseExtractResponse(body)?.fields).toEqual({
      title: null,
      content: null,
      tags: ['a'],
      issued_date: null,
      expire_date: null,
    });
  });

  it('returns null when fields or limits are missing, or the body is not an object', () => {
    expect(parseExtractResponse(JSON.stringify(fullExtraction))).toBeNull();
    expect(parseExtractResponse(JSON.stringify({ fields: fullExtraction }))).toBeNull();
    expect(
      parseExtractResponse(JSON.stringify({ fields: fullExtraction, limits: { remaining_today: 1 } }))
    ).toBeNull();
    expect(parseExtractResponse('nope')).toBeNull();
    expect(parseExtractResponse('[]')).toBeNull();
    expect(parseExtractResponse('null')).toBeNull();
  });
});

describe('parseExtractErrorBody', () => {
  it('returns error, message, and limits from an error body after the reserve', () => {
    const body = {
      error: 'too_many_requests',
      message: 'You have no extractions left today.',
      limits: { ...sampleLimits, remaining_today: 0 },
    };
    expect(parseExtractErrorBody(JSON.stringify(body))).toEqual(body);
  });

  it('returns no limits for an error body before the reserve or with incomplete limits', () => {
    const body = { error: 'payload_too_large', message: 'Too large' };
    expect(parseExtractErrorBody(JSON.stringify(body))).toEqual(body);
    expect(
      parseExtractErrorBody(JSON.stringify({ ...body, limits: { remaining_today: 1 } }))
    ).toEqual(body);
  });

  it('returns null when error or message is missing, or the body is not JSON', () => {
    expect(parseExtractErrorBody(JSON.stringify({ message: 'Too large' }))).toBeNull();
    expect(parseExtractErrorBody('bad gateway')).toBeNull();
    expect(parseExtractErrorBody('')).toBeNull();
  });
});

describe('planEditExtraction', () => {
  const filled: DocumentFormInput = {
    title: 'Old title',
    content: 'Old content',
    tagsInput: 'a, b',
    issuedDateInput: '2024-01-01',
    expireDateInput: '2025-01-01',
  };

  it('given empty fields when extracted then fills them and lists no overwrite', () => {
    const plan = planEditExtraction(emptyForm, fullExtraction);
    expect(plan.filledCount).toBe(5);
    expect(plan.overwrites).toEqual([]);
    expect(plan.next.title).toBe('Home insurance');
  });

  it('given different non-empty values when extracted then lists before and after', () => {
    const plan = planEditExtraction(filled, fullExtraction);
    expect(plan.filledCount).toBe(0);
    expect(plan.next).toEqual(filled);
    expect(plan.overwrites.map((o) => o.field)).toEqual([
      'title',
      'content',
      'tagsInput',
      'issuedDateInput',
      'expireDateInput',
    ]);
    expect(plan.overwrites[0]).toEqual({
      field: 'title',
      label: 'Title',
      before: 'Old title',
      after: 'Home insurance',
    });
    expect(plan.overwrites[2].after).toBe('a, b, insurance, home');
  });

  it('given an equal title after trim when extracted then does not list the title', () => {
    const plan = planEditExtraction(filled, { ...fullExtraction, title: '  Old title ' });
    expect(plan.overwrites.map((o) => o.field)).not.toContain('title');
  });

  it('given null or empty extracted values when extracted then lists nothing for them', () => {
    const plan = planEditExtraction(filled, {
      title: null,
      content: '  ',
      tags: [],
      issued_date: null,
      expire_date: '',
    });
    expect(plan.overwrites).toEqual([]);
    expect(plan.next).toEqual(filled);
  });

  it('given tags that differ only in order or case when extracted then does not list tags', () => {
    const plan = planEditExtraction(filled, { ...fullExtraction, tags: ['B', 'a'] });
    expect(plan.overwrites.map((o) => o.field)).not.toContain('tagsInput');
  });

  it('given empty content and other equal values when extracted then fills content only', () => {
    const current = { ...filled, content: '' };
    const plan = planEditExtraction(current, {
      title: 'Old title',
      content: 'New content',
      tags: ['a', 'b'],
      issued_date: '2024-01-01',
      expire_date: '2025-01-01',
    });
    expect(plan.filledCount).toBe(1);
    expect(plan.next.content).toBe('New content');
    expect(plan.overwrites).toEqual([]);
  });
});

describe('applyExtractionOverwrites', () => {
  it('given a selected subset when applied then replaces only those fields', () => {
    const values = { ...emptyForm, title: 'Old', content: 'Old content' };
    const next = applyExtractionOverwrites(values, [
      { field: 'content', label: 'Content', before: 'Old content', after: 'New' },
    ]);
    expect(next).toEqual({ ...values, content: 'New' });
    expect(values.content).toBe('Old content');
  });
});

describe('editExtractionBannerMessage', () => {
  const PDF_FILE = { kind: 'file', fileName: 'a.pdf' } as const;
  const proposal = { field: 'title', label: 'Title', before: 'a', after: 'b' } as const;
  const banner = (filledCount: number, overwriteCount: number, usableCount = 5) =>
    editExtractionBannerMessage(PDF_FILE, {
      filledCount,
      usableCount,
      overwrites: Array.from({ length: overwriteCount }, () => proposal),
    });

  it('given fills only then asks the user to review before save', () => {
    expect(banner(2, 0)).toBe('Filled 2 fields from a.pdf. Review before you save.');
  });

  it('given fills and one overwrite then appends the review prompt', () => {
    expect(banner(1, 1)).toBe(
      'Filled 1 field from a.pdf. Review before you save. Review 1 proposed change.'
    );
  });

  it('given no fills and overwrites then names the proposed changes', () => {
    expect(banner(0, 2)).toBe('Found 2 proposed changes in a.pdf.');
  });

  it('given usable values that the form already shows then says there are no new values', () => {
    expect(banner(0, 0, 2)).toBe('No new values in a.pdf. The form already shows them.');
  });

  it('given no usable values then says that no fields were found', () => {
    expect(banner(0, 0, 0)).toBe('No fields found in a.pdf.');
  });
});

describe('planEditExtraction tags', () => {
  const current: DocumentFormInput = { ...emptyForm, tagsInput: 'insurance, home' };

  it('given new tags then proposes the union so no current tag is lost', () => {
    const plan = planEditExtraction(current, { ...fullExtraction, tags: ['Home', 'car'] });
    expect(plan.overwrites.find((o) => o.field === 'tagsInput')?.after).toBe(
      'insurance, home, car'
    );
  });

  it('given extracted tags that the form already has then does not list tags', () => {
    const plan = planEditExtraction(current, { ...fullExtraction, tags: ['HOME'] });
    expect(plan.overwrites.map((o) => o.field)).not.toContain('tagsInput');
  });
});
