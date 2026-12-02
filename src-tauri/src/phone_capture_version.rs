//! Inspect the format discriminator without reading beyond the existing capture-size limit.
use serde::de::{IgnoredAny, MapAccess, Visitor};
use serde::Deserializer;
use serde_json::value::RawValue;

struct Version<'a>(&'a mut Option<bool>);

impl<'de> Visitor<'de> for Version<'_> {
    type Value = ();

    fn expecting(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.write_str("a capture or receipt object")
    }

    fn visit_map<M: MapAccess<'de>>(self, mut fields: M) -> Result<Self::Value, M::Error> {
        while let Some(key) = fields.next_key::<std::borrow::Cow<'de, str>>()? {
            if key == "version" {
                let version: &'de RawValue = fields.next_value()?;
                *self.0 = Some(version.get().parse::<f64>() == Ok(1.0));
                return Ok(());
            }
            fields.next_value::<IgnoredAny>()?;
        }
        Ok(())
    }
}

/// Bodies have version 1. The existing reminder receipt has no version field.
/// An oversized prefix that ends before the discriminator cannot establish a malformed v1 record.
pub(super) fn deferred(name: &str, prefix: &[u8], oversized: bool) -> bool {
    let mut reader = serde_json::Deserializer::from_slice(prefix);
    let mut current_version = None;
    let result = reader.deserialize_map(Version(&mut current_version));
    // The discriminator is sufficient even if the remaining object exceeds the prefix.
    if let Some(current) = current_version { return name.contains(".reminder.") || !current; }
    oversized && result.is_err_and(|error| error.is_eof())
}
