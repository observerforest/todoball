use semver::Version;

/// Keep the updater's default SemVer ordering explicit: no same-version reinstall or downgrade.
pub(super) fn is_newer(current: &Version, candidate: &Version) -> bool {
    candidate > current
}

#[cfg(test)]
mod tests {
    use super::is_newer;
    use semver::Version;

    #[test]
    fn releases_use_semver_order_and_reject_same_version_or_downgrade() {
        let v060 = Version::parse("0.6.0").unwrap();
        let v061 = Version::parse("0.6.1").unwrap();
        let v0100 = Version::parse("0.10.0").unwrap();
        assert!(is_newer(&v060, &v061));
        assert!(is_newer(&v061, &v0100));
        assert!(!is_newer(&v0100, &v061));
        assert!(!is_newer(&v061, &v061));
    }
}
