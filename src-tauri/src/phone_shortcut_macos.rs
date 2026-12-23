//! Mac installer. File coordination protects cooperating writers, so also
//! compare file identities and contents on both sides of an atomic exchange.
use super::Pair;
#[path = "phone_shortcut_coordinate.rs"]
mod coordinate;
#[path = "phone_shortcut_files.rs"]
mod files;
pub(super) use files::Folder;
use files::{Snapshot, RENAME_EXCL, RENAME_SWAP};
use std::{fs::File, path::Path};

const CONFLICT: &str = "shortcut_exists";
const FAILED: &str = "shortcut_prepare_failed";
type Result<T> = std::result::Result<T, &'static str>;
type InstallResult = std::result::Result<bool, String>;

pub(super) fn install(
    folder: &Folder<'_>,
    workflows: &Pair<'_>,
    released: &[(&str, &[u8])],
) -> InstallResult {
    install_with(folder, workflows, released, coordinate::write)
}

fn install_with(
    folder: &Folder<'_>,
    workflows: &Pair<'_>,
    released: &[(&str, &[u8])],
    mut coordinate: impl FnMut(&Path, &mut dyn FnMut() -> Result<()>) -> Result<()>,
) -> InstallResult {
    let inspect = |(name, current)| {
        let mut allowed = vec![current];
        allowed.extend(released.iter().filter(|(n, _)| *n == name).map(|(_, bytes)| *bytes));
        folder.inspect(name, &allowed)
    };
    let originals = [inspect(workflows[0])?, inspect(workflows[1])?];
    let mut updated = false;
    let outcome = (|| -> Result<()> {
        for (&(name, current), original) in workflows.iter().zip(&originals) {
            match original {
                Some(old) if old.bytes == current => {}
                Some(old) => coordinate(&folder.path.join(name), &mut || {
                    publish(folder, name, current, Some(old))?;
                    updated = true;
                    Ok(())
                })?,
                None => publish(folder, name, current, None)?,
            }
        }
        // An earlier installer may have changed while handling its sibling.
        for &(name, current) in workflows {
            folder.inspect(name, &[current])?.ok_or(CONFLICT)?;
        }
        Ok(())
    })();
    // A retry may only create a missing sibling. Preserve a completed update
    // on this attempt without declaring the pair ready.
    match outcome {
        Ok(()) => Ok(updated),
        Err(reason) if updated => Err(format!("{reason}:updated")),
        Err(reason) => Err(reason.into()),
    }
}

fn publish(folder: &Folder<'_>, name: &str, current: &[u8], old: Option<&Snapshot>) -> Result<()> {
    let (temp, staged) = folder.stage(current)?;
    let result = (|| {
        folder.verify(&temp, &staged, current)?;
        match old {
            Some(original) => {
                folder.verify(name, &original.file, &original.bytes)?;
                folder.rename(&temp, name, RENAME_SWAP)?;
                finish_swap(folder, name, current, &temp, &staged, original)?;
            }
            None => {
                if folder.inspect(name, &[current])?.is_some() { return Err(CONFLICT); }
                folder.rename(&temp, name, RENAME_EXCL)?;
            }
        }
        folder.verify(name, &staged, current)
    })();
    if result.is_err() {
        // The temp name might now hold a different file or no longer exist.
        let _ = folder.discard(&temp, &staged, current);
    }
    result
}

fn finish_swap(
    folder: &Folder<'_>,
    name: &str,
    current: &[u8],
    temp: &str,
    staged: &File,
    original: &Snapshot,
) -> Result<()> {
    folder.verify(name, staged, current)?;
    if folder.verify(temp, &original.file, &original.bytes).is_err() {
        // A writer raced the swap. Restore the displaced item only while the
        // destination is still our file. Never delete an unrecognized item.
        folder.verify(name, staged, current)?;
        folder.rename(temp, name, RENAME_SWAP)?;
        return Err(CONFLICT);
    }
    folder.discard(temp, &original.file, &original.bytes)
}

#[cfg(test)]
#[path = "phone_shortcut_macos_tests.rs"]
mod tests;
