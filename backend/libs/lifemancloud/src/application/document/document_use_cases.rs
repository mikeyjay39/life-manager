use std::sync::Arc;

use crate::application::document::document_alerts_writer::DocumentAlertsWriter;
use crate::application::document::document_repository::DocumentRepository;
use crate::application::document::extraction_limits::ExtractionLimitsReader;
use crate::application::document::extraction_usage::ExtractionUsage;
use crate::domain::document::document_extractor::DocumentExtractor;
use crate::domain::document::pdf_reader::PdfReader;

#[derive(Clone)]
pub struct DocumentUseCases {
    pub document_repository: Arc<dyn DocumentRepository>,
    /// Writes a Document together with its Alert.
    pub document_alerts_writer: Arc<dyn DocumentAlertsWriter>,
    pub extraction_limits_reader: Arc<dyn ExtractionLimitsReader>,
    pub extraction_usage: Arc<dyn ExtractionUsage>,
    /// `None` when no provider is configured. The extract endpoint then returns 503.
    pub document_extractor: Option<Arc<dyn DocumentExtractor>>,
    pub pdf_reader: Arc<dyn PdfReader>,
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::application::document::document_alerts_writer::tests::RecordingDocumentAlertsWriter;
    use crate::application::document::document_repository::tests::DocumentCollection;
    use crate::application::document::extraction_limits::tests::{
        FixedExtractionLimits, SEEDED_LIMITS,
    };
    use crate::application::document::extraction_usage::tests::InMemoryExtractionUsage;
    use crate::domain::document::pdf_reader::tests::FakePdfReader;

    /// Fakes for every port, with no extractor. Override fields as needed.
    pub(crate) fn given_document_use_cases(documents: Arc<DocumentCollection>) -> DocumentUseCases {
        DocumentUseCases {
            document_alerts_writer: Arc::new(RecordingDocumentAlertsWriter::new(documents.clone())),
            document_repository: documents,
            extraction_limits_reader: Arc::new(FixedExtractionLimits(Some(SEEDED_LIMITS))),
            extraction_usage: Arc::new(InMemoryExtractionUsage::new()),
            document_extractor: None,
            pdf_reader: Arc::new(FakePdfReader::unreadable()),
        }
    }
}
