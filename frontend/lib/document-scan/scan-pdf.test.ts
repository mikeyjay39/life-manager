import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { buildScanPdf } from './scan-pdf';

// The backend test of `pdf_reader_adapter.rs` reads this file. After a change of
// buildScanPdf, write it again:
//   UPDATE_SCAN_PDF_FIXTURE=1 npx vitest run lib/document-scan/scan-pdf.test.ts
const FIXTURE_PATH = path.resolve(__dirname, '../../../backend/tests/resources/app_scan_3_pages.pdf');

// A JPEG header only: SOI, SOF0 (8 bits, size, 3 components), EOI. It has no picture,
// and it is enough for the PDF structure. The backend test makes the same bytes.
function syntheticJpeg(width: number, height: number): Uint8Array {
  const word = (value: number) => [value >> 8, value & 0xff];
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 0x08, ...word(height), ...word(width),
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9,
  ]);
}

const PAGE_SIZES = [
  { width: 100, height: 140 },
  { width: 200, height: 280 },
  { width: 300, height: 200 },
];
const threePages = () => PAGE_SIZES.map(({ width, height }) => syntheticJpeg(width, height));

function pageImages(pdf: PDFDocument, pageIndex: number): PDFRawStream[] {
  const resources = pdf.getPage(pageIndex).node.Resources()!;
  const xObjects = resources.lookup(PDFName.of('XObject'), PDFDict);
  return xObjects.keys().map((key) => xObjects.lookup(key) as PDFRawStream);
}

describe('buildScanPdf', () => {
  it('given 3 JPEG pages, when built, then each PDF page has that one DCTDecode image in order', async () => {
    // Given
    const jpegs = threePages();

    // When
    const pdf = await PDFDocument.load(await buildScanPdf(jpegs));

    // Then
    expect(pdf.getPages().map((page) => page.getSize())).toEqual(PAGE_SIZES);
    jpegs.forEach((jpeg, index) => {
      const images = pageImages(pdf, index);
      expect(images).toHaveLength(1);
      expect(images[0].dict.get(PDFName.of('Filter'))).toBe(PDFName.of('DCTDecode'));
      expect(Array.from(images[0].contents)).toEqual(Array.from(jpeg));
      // pdf-lib can add an empty font dictionary.
      const fonts = pdf.getPage(index).node.Resources()!.lookupMaybe(PDFName.of('Font'), PDFDict);
      expect(fonts?.keys() ?? []).toEqual([]);
    });
  });

  it('given the fixture pages, when built, then the bytes equal the backend fixture', async () => {
    // Given / When
    const pdf = await buildScanPdf(threePages());

    // Then
    if (process.env.UPDATE_SCAN_PDF_FIXTURE === '1') writeFileSync(FIXTURE_PATH, pdf);
    expect(Buffer.from(pdf).equals(readFileSync(FIXTURE_PATH))).toBe(true);
  });
});
