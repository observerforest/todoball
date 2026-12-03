//! Show the current home directory as ~ in outgoing tool content only.
use std::path::Path;

use serde_json::Value;

pub struct DisplayHome {
    prefixes: Vec<String>,
    windows: bool,
}

fn drive_path(path: &str) -> bool {
    let bytes = path.as_bytes();
    bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1..3] == *b":/"
}

fn separator(c: char) -> bool {
    matches!(c, '/' | '\\')
}

fn starts_token_after(c: char) -> bool {
    c.is_whitespace() || "\"'`()[]{}<>=:;,#!?*~|：，；。！？、（）【】《》“”‘’「」".contains(c)
}

fn ends_token_at(c: char) -> bool {
    c.is_whitespace() || "\"'`)]}<>:;,!?*~|：，；。！？、）】》“”‘’」".contains(c)
}

fn closing_quote(open: char) -> Option<char> {
    "\"'`([{<（【《“‘「".chars().zip("\"'`)]}>）】》”’」".chars())
        .find_map(|(opening, closing)| (open == opening).then_some(closing))
}

fn home_ends_here(before: &str, rest: &str, windows: bool) -> bool {
    let is_separator = |c| c == '/' || windows && c == '\\';
    let mut chars = rest.chars();
    let Some(next) = chars.next() else { return true; };
    let closing = before.chars().next_back().and_then(closing_quote);
    if is_separator(next) || closing == Some(next) { return true; }
    if next == '.' {
        if !chars.next().is_none_or(ends_token_at) { return false; }
    } else if !ends_token_at(next) { return false; }

    // Spaces and punctuation can belong to the next sibling's name, e.g.
    // "Profile Archive/data". Only shorten a bare home if a later slash
    // starts another path, rather than continuing that directory component.
    if closing.is_some_and(|quote| rest.split(['\n', '\r']).next().unwrap_or_default().contains(quote)) {
        return false;
    }
    if let Some((end, ch)) = rest.char_indices().find(|&(_, c)| is_separator(c) || matches!(c, '\n' | '\r')) {
        return !is_separator(ch) || rest[..end].ends_with(|c: char| c.is_whitespace() || "\"'`=:(<[{“‘：（【《「".contains(c));
    }
    true
}

// Windows API diagnostics and JSON-formatted validation errors can quote the
// same path with different case, forward slashes or doubled backslashes.
fn windows_prefix_length(prefix: &str, text: &str) -> Option<usize> {
    let mut chars = text.chars();
    let prefix = if let Some(unc) = prefix.strip_prefix("//") {
        if !separator(chars.next()?) || !separator(chars.next()?) { return None; }
        chars = chars.as_str().trim_start_matches(separator).chars();
        unc
    } else { prefix };
    for part in prefix.split_inclusive('/') {
        let component = part.trim_end_matches('/');
        for expected in component.chars() {
            let actual = chars.next()?;
            if actual != expected && !actual.to_lowercase().eq(expected.to_lowercase()) {
                return None;
            }
        }
        if part.ends_with('/') {
            if !separator(chars.next()?) { return None; }
            chars = chars.as_str().trim_start_matches(separator).chars();
        }
    }
    Some(text.len() - chars.as_str().len())
}

impl DisplayHome {
    pub fn new(home: &Path) -> Self {
        let path = home.to_string_lossy();
        let normalized = path.replace('\\', "/");
        let windows = drive_path(&normalized) || normalized.starts_with("//");
        let mut prefixes = Vec::new();
        if windows {
            let mut base = normalized.trim_end_matches('/').to_owned();
            if let Some(extended) = base.strip_prefix("//?/") {
                base = match extended.get(..4) {
                    Some(head) if head.eq_ignore_ascii_case("UNC/") => format!("//{}", &extended[4..]),
                    _ => extended.to_owned(),
                };
            }
            if let Some(unc) = base.strip_prefix("//") {
                if !unc.is_empty() { prefixes.push(format!("//?/UNC/{unc}")); }
            } else if drive_path(&base) {
                prefixes.push(format!("//?/{base}"));
            }
            if !prefixes.is_empty() { prefixes.push(base); }
        } else if path.starts_with('/') {
            let base = path.trim_end_matches('/');
            if !base.is_empty() {
                prefixes.push(base.to_owned());
                // A nested JSON diagnostic can also escape quotes in a POSIX directory name.
                let escaped = serde_json::to_string(base).expect("string is valid JSON");
                if &escaped[1..escaped.len() - 1] != base {
                    prefixes.push(escaped[1..escaped.len() - 1].to_owned());
                }
            }
        }
        Self { prefixes, windows }
    }

    pub fn text(&self, text: &str) -> String {
        let mut output = String::new();
        let mut copied = 0;
        for (start, _) in text.char_indices() {
            if start < copied { continue; }
            let before = &text[..start];
            if !before.chars().next_back().is_none_or(starts_token_after)
                && !before.ends_with("file://") && !before.ends_with("file:///") { continue; }
            let rest = &text[start..];
            let Some(length) = self.prefixes.iter().find_map(|prefix| {
                if self.windows { windows_prefix_length(prefix, rest) }
                else { rest.starts_with(prefix).then_some(prefix.len()) }
            }) else { continue; };
            if home_ends_here(before, &rest[length..], self.windows) {
                output.push_str(&text[copied..start]);
                output.push('~');
                copied = start + length;
            }
        }
        output.push_str(&text[copied..]);
        output
    }

    pub fn apply(&self, value: &mut Value) {
        match value {
            Value::String(s) => *s = self.text(s),
            Value::Array(items) => items.iter_mut().for_each(|item| self.apply(item)),
            Value::Object(fields) => fields.values_mut().for_each(|field| self.apply(field)),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn posix_paths_only_abbreviate_current_home_components() {
        let home = DisplayHome::new(Path::new("/Users/Test Profile"));
        assert_eq!(home.text("数据文件：/Users/Test Profile/Library/任务.json"), "数据文件：~/Library/任务.json");
        assert_eq!(home.text("read '/Users/Test Profile' or /Users/Test Profile."), "read '~' or ~.");
        assert_eq!(home.text("**/Users/Test Profile/文稿**"), "**~/文稿**");
        assert_eq!(home.text("见附件。/Users/Test Profile/文稿"), "见附件。~/文稿");
        for other in ["/mnt/Users/Test Profile/a", "/Users/Test Profile-backup", "/Users/Test Profile.data/a",
                      "/Users/Test Profile Archive/Documents", "/Users/Test Profile, Archive/Documents",
                      "/Users/Test Profile (other)/Documents", "read '/Users/Test Profile Archive'",
                      "/Users/test profile/a", "Test Profile"] {
            assert_eq!(home.text(other), other);
        }
        assert_eq!(DisplayHome::new(Path::new("/")).text("/root/file"), "/root/file");
    }

    #[test]
    fn windows_handles_actual_profiles_unc_and_encoded_error_text() {
        let home = DisplayHome::new(Path::new(r"D:\Profiles\Fïxture 人"));
        for (raw, shown) in [
            (r"D:\Profiles\Fïxture 人\AppData\TodoBall", r"~\AppData\TodoBall"),
            ("d:/pRofiLes/FÏXTURE 人/AppData", "~/AppData"),
            (r"failed '\\?\D:\Profiles\Fïxture 人\file'", r"failed '~\file'"),
            (r#"invalid {"path":"D:\\Profiles\\Fïxture 人\\file"}"#, r#"invalid {"path":"~\\file"}"#),
        ] {
            assert_eq!(home.text(raw), shown);
        }
        let unc = DisplayHome::new(Path::new(r"\\server\Profiles\Example"));
        for path in [r"\\server\Profiles\Example\file", r"\\?\UNC\SERVER\profiles\example\file"] {
            assert_eq!(unc.text(path), r"~\file");
        }
        assert_eq!(unc.text(r#"{"key":"\\\\server\\Profiles\\Example\\file"}"#), r#"{"key":"~\\file"}"#);
        for other in [r"D:\Profiles\Fïxture 人.bak\file", r"D:\Profiles\Fïxture 人 Archive\file",
                      r"\\server\Profiles\Example, Archive\file", r"\server\Profiles\Example\file"] {
            assert_eq!(home.text(other), other);
            assert_eq!(unc.text(other), other);
        }
    }
}
