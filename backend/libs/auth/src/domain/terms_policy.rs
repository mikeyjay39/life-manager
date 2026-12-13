use std::fmt::Display;

pub const TERMS_MISSING_MESSAGE: &str = "You must accept the Terms of Service.";
pub const TERMS_OUTDATED_MESSAGE: &str =
    "The Terms of Service changed. Reload the page and accept the current version.";

/// The Terms of Service version that a tenant requires users to accept.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TermsPolicy {
    current_version: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TermsVersionError {
    Missing,
    Outdated,
}

impl TermsVersionError {
    pub fn message(&self) -> &'static str {
        match self {
            TermsVersionError::Missing => TERMS_MISSING_MESSAGE,
            TermsVersionError::Outdated => TERMS_OUTDATED_MESSAGE,
        }
    }
}

impl Display for TermsVersionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message())
    }
}

/// The Terms version a user accepted, and when.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TermsAcceptance {
    pub version: String,
    pub accepted_at: chrono::NaiveDateTime,
}

impl TermsPolicy {
    pub fn new(current_version: impl Into<String>) -> Self {
        Self {
            current_version: current_version.into(),
        }
    }

    pub fn current_version(&self) -> &str {
        &self.current_version
    }

    /// Missing means None, empty, or whitespace only.
    /// Outdated means a value that is not equal (after trim) to the current version.
    pub fn check_accepted_version(&self, accepted: Option<&str>) -> Result<(), TermsVersionError> {
        let accepted = accepted.map(str::trim).unwrap_or_default();
        if accepted.is_empty() {
            tracing::warn!("User did not accept the Terms of Service.");
            return Err(TermsVersionError::Missing);
        }
        if accepted != self.current_version {
            // The accepted value comes from the client, so it is not logged.
            tracing::warn!(
                "User accepted an outdated Terms of Service version. Current version: {}",
                self.current_version
            );
            return Err(TermsVersionError::Outdated);
        }
        Ok(())
    }

    /// True when the accepted version is the current version.
    pub fn is_accepted(&self, accepted: Option<&str>) -> bool {
        self.check_accepted_version(accepted).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn given_policy() -> TermsPolicy {
        TermsPolicy::new("2026-12-01")
    }

    #[test]
    fn given_current_version_when_checking_then_ok() {
        // Given
        let policy = given_policy();

        // When
        let result = policy.check_accepted_version(Some("2026-12-01"));

        // Then
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn given_padded_current_version_when_checking_then_ok() {
        // Given
        let policy = given_policy();

        // When
        let result = policy.check_accepted_version(Some(" 2026-12-01 "));

        // Then
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn given_no_version_when_checking_then_missing() {
        // Given
        let policy = given_policy();

        // When / Then
        for accepted in [None, Some(""), Some("   ")] {
            assert_eq!(
                policy.check_accepted_version(accepted),
                Err(TermsVersionError::Missing),
                "accepted = {accepted:?}"
            );
        }
    }

    #[test]
    fn given_other_version_when_checking_then_outdated() {
        // Given
        let policy = given_policy();

        // When
        let result = policy.check_accepted_version(Some("2026-01-01"));

        // Then
        assert_eq!(result, Err(TermsVersionError::Outdated));
    }

    #[test]
    fn given_versions_when_checking_is_accepted_then_only_current_is_true() {
        // Given
        let policy = given_policy();

        // When / Then
        assert!(policy.is_accepted(Some("2026-12-01")));
        assert!(!policy.is_accepted(Some("2026-01-01")));
        assert!(!policy.is_accepted(None));
    }

    #[test]
    fn given_errors_when_reading_message_then_returns_user_text() {
        // Given / When / Then
        assert_eq!(
            TermsVersionError::Missing.message(),
            "You must accept the Terms of Service."
        );
        assert_eq!(
            TermsVersionError::Outdated.message(),
            "The Terms of Service changed. Reload the page and accept the current version."
        );
    }
}
