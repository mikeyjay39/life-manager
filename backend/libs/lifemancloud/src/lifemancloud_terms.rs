use anyhow::Context;
use auth::{TermsDocument, TermsSection};
use chrono::NaiveDate;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TermsFile {
    version: String,
    title: String,
    last_updated: NaiveDate,
    draft: bool,
    sections: Vec<TermsFileSection>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TermsFileSection {
    heading: String,
    body: String,
}

fn parse_terms(json: &str) -> anyhow::Result<TermsDocument> {
    let file: TermsFile = serde_json::from_str(json)?;
    let sections = file
        .sections
        .into_iter()
        .map(|section| TermsSection {
            heading: section.heading,
            body: section.body,
        })
        .collect();
    Ok(TermsDocument::new(
        file.version,
        file.title,
        file.last_updated,
        file.draft,
        sections,
    )?)
}

/// The Terms of Service of the lifemancloud tenant.
///
/// `lifemancloud_terms.json` is the only source of the version and text.
/// A new `version` makes every user accept again at next login.
pub fn lifemancloud_terms() -> anyhow::Result<TermsDocument> {
    load_terms(include_str!("lifemancloud_terms.json"))
}

fn load_terms(json: &str) -> anyhow::Result<TermsDocument> {
    parse_terms(json).context("Invalid content in lifemancloud_terms.json")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn given_terms() -> TermsDocument {
        lifemancloud_terms().unwrap_or_else(|err| panic!("{err:?}"))
    }

    fn body_of<'a>(terms: &'a TermsDocument, heading: &str) -> &'a str {
        terms
            .sections()
            .iter()
            .find(|section| section.heading == heading)
            .map(|section| section.body.as_str())
            .unwrap_or_else(|| panic!("no section {heading}"))
    }

    fn given_json(version: &str, sections: &str) -> String {
        format!(
            r#"{{"version":"{version}","title":"Terms","last_updated":"2026-12-01","draft":false,"sections":{sections}}}"#
        )
    }

    const ONE_SECTION: &str = r#"[{"heading":"Heading","body":"Body"}]"#;

    #[test]
    fn given_valid_json_when_parsing_then_ok() {
        assert!(parse_terms(&given_json("2026-12-01", ONE_SECTION)).is_ok());
    }

    #[test]
    fn given_malformed_json_when_parsing_then_error() {
        assert!(parse_terms("{").is_err());
    }

    #[test]
    fn given_blank_version_when_parsing_then_error() {
        for version in ["", "   "] {
            assert!(parse_terms(&given_json(version, ONE_SECTION)).is_err());
        }
    }

    #[test]
    fn given_no_sections_when_parsing_then_error() {
        assert!(parse_terms(&given_json("2026-12-01", "[]")).is_err());
    }

    #[test]
    fn given_invalid_json_when_loading_then_error_shows_content_problem_and_cause() {
        let cases = [
            (given_json(" ", ONE_SECTION), "the version is blank"),
            ("{".to_string(), "line 1 column 1"),
        ];

        for (json, cause) in cases {
            // When
            let Err(err) = load_terms(&json) else {
                panic!("expected an error for {json}");
            };

            // Then
            assert_eq!(
                err.to_string(),
                "Invalid content in lifemancloud_terms.json"
            );
            assert!(format!("{err:?}").contains(cause), "{err:?}");
        }
    }

    #[test]
    fn given_unknown_key_when_parsing_then_error() {
        let sections = r#"[{"heading":"Heading","body":"Body","extra":1}]"#;

        assert!(parse_terms(&given_json("2026-12-01", sections)).is_err());
    }

    #[test]
    fn given_terms_file_when_reading_then_is_a_draft() {
        assert!(given_terms().draft());
    }

    #[test]
    fn given_terms_file_when_reading_first_section_then_names_lifemancloud() {
        assert!(given_terms().sections()[0].body.contains("Lifemancloud"));
    }

    #[test]
    fn given_terms_file_when_reading_headings_then_has_every_required_section() {
        let terms = given_terms();

        let headings: Vec<&str> = terms
            .sections()
            .iter()
            .map(|section| section.heading.as_str())
            .collect();

        assert_eq!(
            headings,
            [
                "Acceptance of the terms",
                "Service \"as is\"",
                "Limitation of liability",
                "Not professional advice",
                "Your content and backups",
                "AI and OCR use",
                "Third-party storage",
                "Email reminders",
                "Account end and data removal",
                "Changes to the terms",
            ]
        );
    }

    #[test]
    fn given_terms_file_when_reading_then_tells_about_email_reminders() {
        let terms = given_terms();

        assert_eq!(terms.version(), "2026-12-31");
        let body = body_of(&terms, "Email reminders");
        for text in [
            "the email address of your account",
            "the title of the document, its expiry date, and the days left",
            "The email provider, Resend, receives",
            "does not have the content or the file",
            "A reminder can be late or can fail.",
        ] {
            assert!(body.contains(text), "{text}");
        }
    }

    #[test]
    fn given_terms_file_when_reading_then_tells_about_encrypted_backups() {
        let terms = given_terms();

        assert!(body_of(&terms, "Your content and backups").contains(
            "The app keeps encrypted backups of its database in Cloudflare R2. \
             Cloudflare cannot read them. \
             The backups are for recovery of the service. \
             They do not replace your own backups. \
             Data that you delete can stay in backups for up to 12 months."
        ));
        assert!(
            body_of(&terms, "Account end and data removal")
                .contains("Copies in backups expire within 12 months.")
        );
    }
}
