use std::fmt::Display;

use chrono::NaiveDate;

/// One part of the Terms of Service.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TermsSection {
    pub heading: String,
    pub body: String,
}

/// The Terms of Service that a tenant requires users to accept.
/// The fields are private, so each value passed the checks in `new`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TermsDocument {
    version: String,
    title: String,
    last_updated: NaiveDate,
    draft: bool,
    sections: Vec<TermsSection>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InvalidTermsDocument {
    BlankVersion,
    PaddedVersion,
    BlankTitle,
    NoSections,
    BlankSection,
}

impl Display for InvalidTermsDocument {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let reason = match self {
            InvalidTermsDocument::BlankVersion => "the version is blank",
            InvalidTermsDocument::PaddedVersion => "the version has spaces around it",
            InvalidTermsDocument::BlankTitle => "the title is blank",
            InvalidTermsDocument::NoSections => "there are no sections",
            InvalidTermsDocument::BlankSection => "a section has a blank heading or body",
        };
        write!(f, "Invalid Terms of Service: {reason}")
    }
}

impl std::error::Error for InvalidTermsDocument {}

fn is_blank(text: &str) -> bool {
    text.trim().is_empty()
}

impl TermsDocument {
    pub fn new(
        version: String,
        title: String,
        last_updated: NaiveDate,
        draft: bool,
        sections: Vec<TermsSection>,
    ) -> Result<Self, InvalidTermsDocument> {
        if is_blank(&version) {
            return Err(InvalidTermsDocument::BlankVersion);
        }
        // `TermsPolicy` trims only the client value, so a padded version can never match.
        if version != version.trim() {
            return Err(InvalidTermsDocument::PaddedVersion);
        }
        if is_blank(&title) {
            return Err(InvalidTermsDocument::BlankTitle);
        }
        if sections.is_empty() {
            return Err(InvalidTermsDocument::NoSections);
        }
        if sections
            .iter()
            .any(|section| is_blank(&section.heading) || is_blank(&section.body))
        {
            return Err(InvalidTermsDocument::BlankSection);
        }
        Ok(Self {
            version,
            title,
            last_updated,
            draft,
            sections,
        })
    }

    pub fn version(&self) -> &str {
        &self.version
    }

    pub fn title(&self) -> &str {
        &self.title
    }

    pub fn last_updated(&self) -> NaiveDate {
        self.last_updated
    }

    pub fn draft(&self) -> bool {
        self.draft
    }

    pub fn sections(&self) -> &[TermsSection] {
        &self.sections
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn given_section(heading: &str, body: &str) -> TermsSection {
        TermsSection {
            heading: heading.to_string(),
            body: body.to_string(),
        }
    }

    pub(crate) fn given_terms_document(version: &str) -> TermsDocument {
        TermsDocument::new(
            version.to_string(),
            "Terms of Service".to_string(),
            NaiveDate::from_ymd_opt(2026, 12, 1).unwrap_or_default(),
            false,
            vec![given_section("Acceptance", "You must accept these terms.")],
        )
        .unwrap_or_else(|err| panic!("{err}"))
    }

    fn new_document(
        version: &str,
        title: &str,
        sections: Vec<TermsSection>,
    ) -> Result<TermsDocument, InvalidTermsDocument> {
        TermsDocument::new(
            version.to_string(),
            title.to_string(),
            NaiveDate::default(),
            false,
            sections,
        )
    }

    #[test]
    fn given_valid_values_when_creating_then_keeps_them() {
        // Given
        let sections = vec![given_section("Heading", "Body")];

        // When
        let document = new_document("2026-12-01", "Title", sections.clone());

        // Then
        let document = document.unwrap_or_else(|err| panic!("{err}"));
        assert_eq!(document.version(), "2026-12-01");
        assert_eq!(document.title(), "Title");
        assert_eq!(document.last_updated(), NaiveDate::default());
        assert!(!document.draft());
        assert_eq!(document.sections(), sections);
    }

    #[test]
    fn given_invalid_values_when_creating_then_returns_error() {
        // Given
        let valid = || vec![given_section("Heading", "Body")];
        let cases = [
            (" ", "Title", valid(), InvalidTermsDocument::BlankVersion),
            (" v1", "Title", valid(), InvalidTermsDocument::PaddedVersion),
            ("v1 ", "Title", valid(), InvalidTermsDocument::PaddedVersion),
            ("v1", " ", valid(), InvalidTermsDocument::BlankTitle),
            ("v1", "Title", vec![], InvalidTermsDocument::NoSections),
            (
                "v1",
                "Title",
                vec![given_section(" ", "Body")],
                InvalidTermsDocument::BlankSection,
            ),
            (
                "v1",
                "Title",
                vec![given_section("Heading", "")],
                InvalidTermsDocument::BlankSection,
            ),
        ];

        for (version, title, sections, expected) in cases {
            // When
            let result = new_document(version, title, sections);

            // Then
            assert_eq!(result, Err(expected));
        }
    }
}
