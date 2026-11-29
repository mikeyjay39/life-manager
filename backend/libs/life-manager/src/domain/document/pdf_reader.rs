use async_trait::async_trait;

/// The PDF is damaged, encrypted, or the reader failed on it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PdfUnreadable;

/// The bytes of one JPEG file.
pub type JpegBytes = Vec<u8>;

/// Port to read PDFs. It keeps the PDF libraries out of the application layer.
#[async_trait]
pub trait PdfReader: Send + Sync {
    /// Returns `Ok(None)` when the PDF has no embedded text.
    async fn embedded_text(&self, bytes: Vec<u8>) -> Result<Option<String>, PdfUnreadable>;

    /// Returns the JPEG image of each of the first `max_pages` pages of a
    /// scanned PDF. Returns `PdfUnreadable` when a page is not exactly one
    /// JPEG image, because the extraction provider cannot read a PDF file.
    async fn page_jpegs(
        &self,
        bytes: Vec<u8>,
        max_pages: u32,
    ) -> Result<Vec<JpegBytes>, PdfUnreadable>;
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::Mutex;

    use super::*;

    /// `PdfReader` with configured results. It records the `max_pages`
    /// values that `page_jpegs` gets.
    pub(crate) struct FakePdfReader {
        embedded_text: Result<Option<String>, PdfUnreadable>,
        page_jpegs: Result<Vec<JpegBytes>, PdfUnreadable>,
        page_jpegs_calls: Mutex<Vec<u32>>,
    }

    impl FakePdfReader {
        pub(crate) fn with_text(text: &str) -> Self {
            Self::new(Ok(Some(text.to_string())), Err(PdfUnreadable))
        }

        pub(crate) fn scanned(page_jpegs: Vec<JpegBytes>) -> Self {
            Self::new(Ok(None), Ok(page_jpegs))
        }

        /// A scan whose pages are not single JPEG images.
        pub(crate) fn scanned_without_jpegs() -> Self {
            Self::new(Ok(None), Err(PdfUnreadable))
        }

        pub(crate) fn unreadable() -> Self {
            Self::new(Err(PdfUnreadable), Err(PdfUnreadable))
        }

        fn new(
            embedded_text: Result<Option<String>, PdfUnreadable>,
            page_jpegs: Result<Vec<JpegBytes>, PdfUnreadable>,
        ) -> Self {
            Self {
                embedded_text,
                page_jpegs,
                page_jpegs_calls: Mutex::new(Vec::new()),
            }
        }

        pub(crate) fn page_jpegs_calls(&self) -> Vec<u32> {
            self.page_jpegs_calls.lock().expect("calls lock").clone()
        }
    }

    #[async_trait]
    impl PdfReader for FakePdfReader {
        async fn embedded_text(&self, _bytes: Vec<u8>) -> Result<Option<String>, PdfUnreadable> {
            self.embedded_text.clone()
        }

        async fn page_jpegs(
            &self,
            _bytes: Vec<u8>,
            max_pages: u32,
        ) -> Result<Vec<JpegBytes>, PdfUnreadable> {
            self.page_jpegs_calls
                .lock()
                .expect("calls lock")
                .push(max_pages);
            self.page_jpegs.clone()
        }
    }
}
