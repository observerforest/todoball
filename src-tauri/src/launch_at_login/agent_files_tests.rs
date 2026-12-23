use super::*;

#[test]
fn a_racing_replacement_is_restored_once_without_overwriting_a_later_entry() {
    for newer in [false, true] {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().canonicalize().unwrap();
        let folder = Directory::open(&dir, dir.metadata().unwrap().uid()).unwrap().unwrap();
        let name = c"example.plist";
        let path = dir.join("example.plist");
        folder.install(name, b"mine").unwrap();
        let original = folder.inspect(name, b"mine").unwrap().unwrap();
        fs::remove_file(&path).unwrap();
        // Another file with identical bytes still has a different identity.
        fs::write(&path, b"mine").unwrap();
        let replacement = path.metadata().unwrap();
        let temp = c".retained.tmp";
        folder.move_exclusive(name, temp).unwrap();
        if newer { fs::write(&path, b"newer").unwrap(); }
        assert_eq!(folder.finish_removal(name, temp, &original, b"mine"), Err(Status::Conflict));
        if newer {
            assert_eq!(fs::read(&path).unwrap(), b"newer");
            assert!(same(&replacement, &dir.join(".retained.tmp").metadata().unwrap()));
        } else {
            assert!(same(&replacement, &path.metadata().unwrap()));
            assert!(!dir.join(".retained.tmp").exists());
        }
    }
}
