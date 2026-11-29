/// File types that the extract endpoint accepts. The type comes from the
/// file's magic number, not from the file name or the client's content type.
/// HEIC/HEIF is not here: the extraction provider cannot read it (#316).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExtractionMediaType {
    Png,
    Jpeg,
    Webp,
    Pdf,
}

const PNG_SIGNATURE: &[u8] = &[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
const JPEG_SIGNATURE: &[u8] = &[0xFF, 0xD8, 0xFF];
const PDF_SIGNATURE: &[u8] = b"%PDF-";
const HEIF_BRANDS: [&[u8]; 8] = [
    b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"mif1", b"msf1",
];

impl ExtractionMediaType {
    pub fn mime_type(&self) -> &'static str {
        match self {
            ExtractionMediaType::Png => "image/png",
            ExtractionMediaType::Jpeg => "image/jpeg",
            ExtractionMediaType::Webp => "image/webp",
            ExtractionMediaType::Pdf => "application/pdf",
        }
    }

    /// Returns `None` when the bytes do not start with a known signature.
    pub fn detect(bytes: &[u8]) -> Option<Self> {
        if bytes.starts_with(PNG_SIGNATURE) {
            return Some(ExtractionMediaType::Png);
        }
        if bytes.starts_with(JPEG_SIGNATURE) {
            return Some(ExtractionMediaType::Jpeg);
        }
        if bytes.starts_with(PDF_SIGNATURE) {
            return Some(ExtractionMediaType::Pdf);
        }
        if bytes.get(0..4) == Some(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
            return Some(ExtractionMediaType::Webp);
        }
        None
    }
}

/// True for a HEIC or HEIF image, so the caller can say that this type is
/// not supported. These files use the ISO base media file format: an `ftyp`
/// box at byte 4 with the major brand at bytes 8..12.
pub fn is_heif(bytes: &[u8]) -> bool {
    if bytes.get(4..8) != Some(b"ftyp") {
        return false;
    }
    bytes
        .get(8..12)
        .is_some_and(|brand| HEIF_BRANDS.contains(&brand))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn iso_bmff(brand: &[u8; 4]) -> Vec<u8> {
        let mut bytes = vec![0x00, 0x00, 0x00, 0x18];
        bytes.extend_from_slice(b"ftyp");
        bytes.extend_from_slice(brand);
        bytes.extend_from_slice(&[0u8; 8]);
        bytes
    }

    #[test]
    fn given_png_signature_when_detect_then_png() {
        let bytes = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00];
        assert_eq!(
            ExtractionMediaType::detect(&bytes),
            Some(ExtractionMediaType::Png)
        );
    }

    #[test]
    fn given_jpeg_signature_when_detect_then_jpeg() {
        let bytes = [0xFF, 0xD8, 0xFF, 0xE0, 0x00];
        assert_eq!(
            ExtractionMediaType::detect(&bytes),
            Some(ExtractionMediaType::Jpeg)
        );
    }

    #[test]
    fn given_webp_signature_when_detect_then_webp() {
        let bytes = b"RIFF\x24\x00\x00\x00WEBPVP8 ";
        assert_eq!(
            ExtractionMediaType::detect(bytes),
            Some(ExtractionMediaType::Webp)
        );
    }

    #[test]
    fn given_pdf_signature_when_detect_then_pdf() {
        assert_eq!(
            ExtractionMediaType::detect(b"%PDF-1.7\n"),
            Some(ExtractionMediaType::Pdf)
        );
    }

    #[test]
    fn given_heic_and_heif_brands_when_detect_then_none_and_is_heif() {
        for brand in [
            b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"mif1", b"msf1",
        ] {
            let bytes = iso_bmff(brand);
            assert_eq!(ExtractionMediaType::detect(&bytes), None);
            assert!(is_heif(&bytes), "brand {brand:?}");
        }
    }

    #[test]
    fn given_other_iso_bmff_brand_when_is_heif_then_false() {
        assert!(!is_heif(&iso_bmff(b"mp42")));
    }

    #[test]
    fn given_short_or_jpeg_input_when_is_heif_then_false() {
        assert!(!is_heif(&[0x00, 0x00, 0x00, 0x18, b'f', b't']));
        assert!(!is_heif(&[0xFF, 0xD8, 0xFF, 0xE0, 0x00]));
    }

    #[test]
    fn given_short_input_when_detect_then_none() {
        assert_eq!(ExtractionMediaType::detect(&[0xFF, 0xD8]), None);
        assert_eq!(ExtractionMediaType::detect(b"RIFF"), None);
        assert_eq!(ExtractionMediaType::detect(&[]), None);
    }

    #[test]
    fn given_text_bytes_when_detect_then_none() {
        assert_eq!(
            ExtractionMediaType::detect(b"hello, this is a text file\n"),
            None
        );
    }

    #[test]
    fn given_each_type_when_mime_type_then_expected_value() {
        assert_eq!(ExtractionMediaType::Png.mime_type(), "image/png");
        assert_eq!(ExtractionMediaType::Jpeg.mime_type(), "image/jpeg");
        assert_eq!(ExtractionMediaType::Webp.mime_type(), "image/webp");
        assert_eq!(ExtractionMediaType::Pdf.mime_type(), "application/pdf");
    }
}
