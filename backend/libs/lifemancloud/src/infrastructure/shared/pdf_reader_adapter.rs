//! `PdfReader` adapter on `lopdf` and `pdf-extract`.

use std::error::Error;

use async_trait::async_trait;
use lopdf::{Document as PdfDocument, ObjectId};
use pdf_extract::PlainTextOutput;

use crate::domain::document::file_bytes::{JpegBytes, PdfBytes};
use crate::domain::document::pdf_reader::{PdfReader, PdfUnreadable};

type PdfResult<T> = Result<T, Box<dyn Error + Send + Sync>>;

const JPEG_FILTER: &str = "DCTDecode";

pub struct LopdfPdfReader;

#[async_trait]
impl PdfReader for LopdfPdfReader {
    async fn embedded_text(&self, pdf: PdfBytes) -> Result<Option<String>, PdfUnreadable> {
        run_blocking("embedded_text", move || get_text_from_pdf(&pdf)).await
    }

    async fn page_jpegs(
        &self,
        pdf: PdfBytes,
        max_pages: u32,
    ) -> Result<Vec<JpegBytes>, PdfUnreadable> {
        run_blocking("page_jpegs", move || get_page_jpegs(&pdf, max_pages)).await
    }
}

/// PDF parsing is CPU work and `pdf-extract` can panic on bad input. The
/// blocking pool keeps the async workers free, and the `JoinError` catches the panic.
async fn run_blocking<T, F>(operation: &'static str, work: F) -> Result<T, PdfUnreadable>
where
    T: Send + 'static,
    F: FnOnce() -> PdfResult<T> + Send + 'static,
{
    match tokio::task::spawn_blocking(work).await {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(err)) => {
            tracing::warn!("Cannot read PDF in {operation}: {err}");
            Err(PdfUnreadable)
        }
        Err(join_error) => {
            tracing::warn!("PDF reader failed in {operation}: {join_error}");
            Err(PdfUnreadable)
        }
    }
}

/// Loads the PDF and refuses an encrypted one: the extract endpoint cannot
/// send its pages or text without the password.
fn load_unencrypted(pdf: &PdfBytes) -> PdfResult<PdfDocument> {
    let document = PdfDocument::load_mem(pdf.as_bytes())?;
    if document.is_encrypted() {
        return Err("the PDF is encrypted".into());
    }
    Ok(document)
}

/// Returns the embedded text, or `None` when the PDF has no text (a scan).
///
/// Logs only the text length: document text can contain personal data.
fn get_text_from_pdf(pdf: &PdfBytes) -> PdfResult<Option<String>> {
    let document = load_unencrypted(pdf)?;
    let mut text = String::new();
    pdf_extract::output_doc(&document, &mut PlainTextOutput::new(&mut text))?;
    if text.trim().is_empty() {
        tracing::info!("No embedded text in PDF");
        return Ok(None);
    }
    tracing::info!("Extracted embedded PDF text, length: {}", text.len());
    Ok(Some(text))
}

/// Returns the JPEG of each of the first `max_pages` pages.
///
/// A scanner stores each page as one JPEG image (a `DCTDecode` stream). The
/// stream bytes are the JPEG file, so no image library or rendering is needed.
/// Other scans (two images on a page, or JBIG2/CCITT/Flate images) are refused:
/// the extraction provider reads images, not PDF files.
fn get_page_jpegs(pdf: &PdfBytes, max_pages: u32) -> PdfResult<Vec<JpegBytes>> {
    let document = load_unencrypted(pdf)?;
    let page_jpegs = document
        .get_pages()
        .into_iter()
        .take(usize::try_from(max_pages)?)
        .map(|(page_number, page_id)| get_single_page_jpeg(&document, page_number, page_id))
        .collect::<PdfResult<Vec<_>>>()?;
    if page_jpegs.is_empty() {
        return Err("the PDF has no pages".into());
    }
    Ok(page_jpegs)
}

fn get_single_page_jpeg(
    document: &PdfDocument,
    page_number: u32,
    page_id: ObjectId,
) -> PdfResult<JpegBytes> {
    let images = document.get_page_images(page_id)?;
    let [image] = images.as_slice() else {
        return Err(format!("page {page_number} has {} images, not 1", images.len()).into());
    };
    let not_a_jpeg = || {
        format!(
            "page {page_number} image is not a JPEG (filters {:?})",
            image.filters
        )
    };
    let is_jpeg_stream =
        matches!(image.filters.as_deref(), Some([filter]) if filter == JPEG_FILTER);
    if !is_jpeg_stream {
        return Err(not_a_jpeg().into());
    }
    JpegBytes::try_from(image.content.to_vec()).map_err(|_| not_a_jpeg().into())
}

#[cfg(test)]
pub(crate) mod tests {
    use lopdf::{Object, Stream, dictionary};

    use super::*;
    use crate::domain::document::file_bytes::FileBytes;

    const HELLO_WORLD_PDF: &[u8] = include_bytes!("../../../../../tests/resources/hello_world.pdf");

    /// The app code wrote this file: `frontend/lib/document-scan/scan-pdf.test.ts`.
    const APP_SCAN_PDF: &[u8] =
        include_bytes!("../../../../../tests/resources/app_scan_3_pages.pdf");

    /// The same synthetic JPEG as `syntheticJpeg` in `scan-pdf.test.ts`.
    fn app_scan_jpeg(width: u16, height: u16) -> JpegBytes {
        let [width_high, width_low] = width.to_be_bytes();
        let [height_high, height_low] = height.to_be_bytes();
        #[rustfmt::skip]
        let bytes = vec![
            0xFF, 0xD8,
            0xFF, 0xC0, 0x00, 0x11, 0x08, height_high, height_low, width_high, width_low,
            0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
            0xFF, 0xD9,
        ];
        JpegBytes::try_from(bytes).expect("jpeg")
    }

    /// Builds a PDF with `pages` empty pages and no text, like a scan with no OCR layer.
    pub(crate) fn build_blank_pdf(pages: u32) -> Vec<u8> {
        let mut document = blank_pdf_document(pages);
        let mut bytes = Vec::new();
        document.save_to(&mut bytes).expect("save blank pdf");
        bytes
    }

    /// Builds a scanned PDF: each page shows the images in its list, with no text.
    fn build_scanned_pdf(pages: Vec<Vec<Stream>>) -> Vec<u8> {
        let mut document = pdf_document_with_page_images(pages);
        let mut bytes = Vec::new();
        document.save_to(&mut bytes).expect("save scanned pdf");
        bytes
    }

    fn jpeg_page(page_marker: u8) -> Vec<Stream> {
        vec![image_stream("DCTDecode", jpeg_bytes(page_marker))]
    }

    fn jpeg_bytes(page_marker: u8) -> FileBytes {
        vec![0xFF, 0xD8, 0xFF, 0xE0, page_marker, 0xFF, 0xD9]
    }

    fn jpeg(page_marker: u8) -> JpegBytes {
        JpegBytes::try_from(jpeg_bytes(page_marker)).expect("jpeg")
    }

    fn pdf(bytes: FileBytes) -> PdfBytes {
        PdfBytes::try_from(bytes).expect("pdf signature")
    }

    fn image_stream(filter: &str, content: Vec<u8>) -> Stream {
        Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => 1,
                "Height" => 1,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => filter,
            },
            content,
        )
    }

    fn blank_pdf_document(pages: u32) -> PdfDocument {
        pdf_document_with_page_images((0..pages).map(|_| Vec::new()).collect())
    }

    fn pdf_document_with_page_images(pages: Vec<Vec<Stream>>) -> PdfDocument {
        let mut document = PdfDocument::with_version("1.5");
        let pages_id = document.new_object_id();
        let page_count = pages.len();
        let kids: Vec<Object> = pages
            .into_iter()
            .map(|images| {
                let mut xobjects = lopdf::Dictionary::new();
                for (index, image) in images.into_iter().enumerate() {
                    let image_id = document.add_object(image);
                    xobjects.set(format!("Im{index}"), image_id);
                }
                let content_id = document.add_object(Stream::new(dictionary! {}, Vec::new()));
                document
                    .add_object(dictionary! {
                        "Type" => "Page",
                        "Parent" => pages_id,
                        "Contents" => content_id,
                        "Resources" => dictionary! { "XObject" => xobjects },
                        "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
                    })
                    .into()
            })
            .collect();
        document.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => kids,
                "Count" => i64::try_from(page_count).expect("page count"),
            }),
        );
        let catalog_id = document.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        document.trailer.set("Root", catalog_id);
        document
    }

    fn build_encrypted_pdf() -> Vec<u8> {
        let mut document = blank_pdf_document(2);
        let encrypt_id = document.add_object(dictionary! {
            "Filter" => "Standard",
            "V" => 1,
            "R" => 2,
        });
        document.trailer.set("Encrypt", encrypt_id);
        let mut bytes = Vec::new();
        document.save_to(&mut bytes).expect("save encrypted pdf");
        bytes
    }

    #[tokio::test]
    async fn given_hello_world_pdf_when_embedded_text_then_returns_text() {
        let text = LopdfPdfReader
            .embedded_text(pdf(HELLO_WORLD_PDF.to_vec()))
            .await
            .expect("readable")
            .expect("has text");

        assert!(text.to_lowercase().contains("hello"), "text was {text:?}");
    }

    #[tokio::test]
    async fn given_blank_pdf_when_embedded_text_then_none() {
        let text = LopdfPdfReader
            .embedded_text(pdf(build_blank_pdf(12)))
            .await
            .expect("readable");

        assert_eq!(text, None);
    }

    #[tokio::test]
    async fn given_scanned_pdf_when_embedded_text_then_none() {
        let scan = build_scanned_pdf(vec![jpeg_page(1)]);

        assert_eq!(LopdfPdfReader.embedded_text(pdf(scan)).await, Ok(None));
    }

    #[tokio::test]
    async fn given_app_scan_pdf_when_embedded_text_then_none() {
        let text = LopdfPdfReader
            .embedded_text(pdf(APP_SCAN_PDF.to_vec()))
            .await;

        assert_eq!(text, Ok(None));
    }

    #[tokio::test]
    async fn given_app_scan_pdf_when_page_jpegs_then_returns_the_jpegs_in_page_order() {
        let page_jpegs = LopdfPdfReader
            .page_jpegs(pdf(APP_SCAN_PDF.to_vec()), 5)
            .await;

        assert_eq!(
            page_jpegs,
            Ok(vec![
                app_scan_jpeg(100, 140),
                app_scan_jpeg(200, 280),
                app_scan_jpeg(300, 200),
            ])
        );
    }

    #[tokio::test]
    async fn given_one_jpeg_page_when_page_jpegs_then_returns_the_jpeg_bytes() {
        let scan = build_scanned_pdf(vec![jpeg_page(1)]);

        let page_jpegs = LopdfPdfReader.page_jpegs(pdf(scan), 5).await;

        assert_eq!(page_jpegs, Ok(vec![jpeg(1)]));
    }

    #[tokio::test]
    async fn given_3_jpeg_pages_when_page_jpegs_2_then_first_2_in_page_order() {
        let scan = build_scanned_pdf(vec![jpeg_page(1), jpeg_page(2), jpeg_page(3)]);

        let page_jpegs = LopdfPdfReader.page_jpegs(pdf(scan), 2).await;

        assert_eq!(page_jpegs, Ok(vec![jpeg(1), jpeg(2)]));
    }

    #[tokio::test]
    async fn given_page_without_image_when_page_jpegs_then_unreadable() {
        assert_eq!(
            LopdfPdfReader.page_jpegs(pdf(build_blank_pdf(2)), 5).await,
            Err(PdfUnreadable)
        );
    }

    #[tokio::test]
    async fn given_flate_image_page_when_page_jpegs_then_unreadable() {
        let scan = build_scanned_pdf(vec![
            jpeg_page(1),
            vec![image_stream("FlateDecode", vec![0x78, 0x9C, 0x03, 0x00])],
        ]);

        assert_eq!(
            LopdfPdfReader.page_jpegs(pdf(scan), 5).await,
            Err(PdfUnreadable)
        );
    }

    #[tokio::test]
    async fn given_page_with_two_images_when_page_jpegs_then_unreadable() {
        let two_images = vec![
            image_stream("DCTDecode", jpeg_bytes(1)),
            image_stream("DCTDecode", jpeg_bytes(2)),
        ];
        let scan = build_scanned_pdf(vec![two_images]);

        assert_eq!(
            LopdfPdfReader.page_jpegs(pdf(scan), 5).await,
            Err(PdfUnreadable)
        );
    }

    #[tokio::test]
    async fn given_garbage_with_pdf_prefix_when_read_then_unreadable() {
        let garbage = pdf(b"%PDF-1.7\nthis is not a pdf body".to_vec());

        assert_eq!(
            LopdfPdfReader.embedded_text(garbage.clone()).await,
            Err(PdfUnreadable)
        );
        assert_eq!(
            LopdfPdfReader.page_jpegs(garbage, 5).await,
            Err(PdfUnreadable)
        );
    }

    #[tokio::test]
    async fn given_encrypted_pdf_when_read_then_unreadable() {
        let encrypted = pdf(build_encrypted_pdf());

        assert_eq!(
            LopdfPdfReader.embedded_text(encrypted.clone()).await,
            Err(PdfUnreadable)
        );
        assert_eq!(
            LopdfPdfReader.page_jpegs(encrypted, 5).await,
            Err(PdfUnreadable)
        );
    }
}
