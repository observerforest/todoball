//! Parent labels are optional evidence, never permission to terminate a process.
pub(super) fn verified_name(child_created: u64, parent_created: u64, name: &str) -> Option<String> {
    (parent_created != 0 && child_created != 0 && parent_created < child_created
        && super::report::valid_parent_name(name)).then(|| name.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reused_or_unverifiable_parent_ids_never_acquire_a_client_label() {
        assert_eq!(verified_name(20, 10, "WorkBuddy.exe"), Some("WorkBuddy.exe".into()));
        assert_eq!(verified_name(20, 10, "客户端.exe"), Some("客户端.exe".into()));
        for (child, parent) in [(20, 30), (20, 20), (0, 10), (20, 0)] { assert_eq!(verified_name(child, parent, "WorkBuddy.exe"), None); }
        assert_eq!(verified_name(20, 10, r"C:\WorkBuddy.exe"), None);
    }
}
