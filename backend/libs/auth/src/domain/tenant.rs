use serde::{Deserialize, Serialize};

/// The tenant of a mount (for example `life-manager`). A newtype, so the compiler stops a
/// username or other string from being passed as a tenant.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Tenant(String);

impl Tenant {
    pub fn new(name: impl Into<String>) -> Self {
        Self(name.into())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Display for Tenant {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn given_tenant_when_serializing_then_json_is_plain_string() {
        let json = serde_json::to_string(&Tenant::new("life-manager")).unwrap();

        assert_eq!(json, "\"life-manager\"");
    }

    #[test]
    fn given_json_string_when_deserializing_then_tenant_has_that_name() {
        let tenant: Tenant = serde_json::from_str("\"life-manager\"").unwrap();

        assert_eq!(tenant, Tenant::new("life-manager"));
    }
}
