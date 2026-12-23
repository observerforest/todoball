use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

pub(super) const MAX_BYTES: usize = 64 * 1024;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Notice {
    version: String,
    important: bool,
    title: String,
    summary: String,
    sections: Vec<Section>,
}

#[derive(Deserialize, Serialize)]
#[serde(untagged, deny_unknown_fields)]
enum Section {
    Text { title: String, paragraphs: Vec<String> },
    List { title: String, items: Vec<String> },
}

fn text(value: &str, max: usize) -> bool {
    !value.trim().is_empty() && value.chars().count() <= max && !value.contains('\0')
}

impl Section {
    fn valid(&self) -> bool {
        let (title, lines) = match self {
            Self::Text { title, paragraphs } => (title, paragraphs),
            Self::List { title, items } => (title, items),
        };
        text(title, 160) && (1..=32).contains(&lines.len()) && lines.iter().all(|s| text(s, 4096))
    }
}

pub(super) fn decode(data: &[u8]) -> Result<Notice, ()> {
    if data.len() > MAX_BYTES { return Err(()); }
    let notice: Notice = serde_json::from_slice(data).map_err(|_| ())?;
    let date = NaiveDate::parse_from_str(&notice.version, "%Y-%m-%d").map_err(|_| ())?;
    if notice.version.len() != 10 || notice.version.starts_with("0000")
        || date.to_string() != notice.version
        || !text(&notice.title, 80) || !text(&notice.summary, 4096)
        || !(1..=32).contains(&notice.sections.len())
        || !notice.sections.iter().all(Section::valid)
    {
        return Err(());
    }
    Ok(notice)
}
