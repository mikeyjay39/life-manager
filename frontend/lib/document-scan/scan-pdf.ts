import { PDFDocument } from 'pdf-lib';

/**
 * Makes a PDF with one JPEG on each page and no text. The backend reads such a PDF
 * as a scan: it sends the JPEG of each page to the extraction provider.
 * `pdf-lib` keeps the JPEG bytes unchanged.
 */
export async function buildScanPdf(pages: Uint8Array[]): Promise<Uint8Array> {
  // No dates in the metadata, so that equal input gives equal bytes.
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (const jpeg of pages) {
    const image = await pdf.embedJpg(jpeg);
    const { width, height } = image;
    pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  }
  return pdf.save({ useObjectStreams: false });
}
