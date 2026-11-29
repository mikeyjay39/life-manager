/// The bytes of one file of any type.
pub type FileBytes = Vec<u8>;

pub(super) const PDF_SIGNATURE: &[u8] = b"%PDF-";
pub(super) const JPEG_SIGNATURE: &[u8] = &[0xFF, 0xD8, 0xFF];

/// The bytes of a PDF file. `try_from` checks the `%PDF-` signature, so a
/// value of this type always starts like a PDF.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PdfBytes(FileBytes);

/// The bytes of a JPEG file. `try_from` checks the `FF D8 FF` signature, so
/// a value of this type always starts like a JPEG.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct JpegBytes(FileBytes);

impl PdfBytes {
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }

    pub fn into_bytes(self) -> FileBytes {
        self.0
    }
}

impl JpegBytes {
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }

    pub fn into_bytes(self) -> FileBytes {
        self.0
    }
}

/// The error gives the bytes back, so the caller can use them as another type.
impl TryFrom<FileBytes> for PdfBytes {
    type Error = FileBytes;

    fn try_from(bytes: FileBytes) -> Result<Self, Self::Error> {
        if !bytes.starts_with(PDF_SIGNATURE) {
            return Err(bytes);
        }
        Ok(Self(bytes))
    }
}

/// The error gives the bytes back, so the caller can use them as another type.
impl TryFrom<FileBytes> for JpegBytes {
    type Error = FileBytes;

    fn try_from(bytes: FileBytes) -> Result<Self, Self::Error> {
        if !bytes.starts_with(JPEG_SIGNATURE) {
            return Err(bytes);
        }
        Ok(Self(bytes))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn given_pdf_signature_when_pdf_try_from_then_ok_with_same_bytes() {
        let bytes = b"%PDF-1.7\n".to_vec();

        let pdf = PdfBytes::try_from(bytes.clone()).expect("pdf");

        assert_eq!(pdf.as_bytes(), bytes.as_slice());
        assert_eq!(pdf.into_bytes(), bytes);
    }

    #[test]
    fn given_other_or_short_bytes_when_pdf_try_from_then_err_with_same_bytes() {
        for bytes in [vec![0xFF, 0xD8, 0xFF, 0xE0], b"%PD".to_vec(), Vec::new()] {
            assert_eq!(PdfBytes::try_from(bytes.clone()), Err(bytes));
        }
    }

    #[test]
    fn given_jpeg_signature_when_jpeg_try_from_then_ok_with_same_bytes() {
        let bytes = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00];

        let jpeg = JpegBytes::try_from(bytes.clone()).expect("jpeg");

        assert_eq!(jpeg.as_bytes(), bytes.as_slice());
        assert_eq!(jpeg.into_bytes(), bytes);
    }

    #[test]
    fn given_other_or_short_bytes_when_jpeg_try_from_then_err_with_same_bytes() {
        for bytes in [b"%PDF-1.7\n".to_vec(), vec![0xFF, 0xD8], Vec::new()] {
            assert_eq!(JpegBytes::try_from(bytes.clone()), Err(bytes));
        }
    }
}
