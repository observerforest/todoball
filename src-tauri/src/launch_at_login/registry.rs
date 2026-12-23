use super::{blocked, command, owned, wide_bytes, writable_key};
use super::super::{Check, Observed, Registration, Status};
use std::io;
use winreg::{
    enums::{KEY_CREATE_SUB_KEY, KEY_QUERY_VALUE, KEY_SET_VALUE, KEY_WOW64_64KEY,
            REG_BINARY, REG_CREATED_NEW_KEY, REG_OPTION_OPEN_LINK, REG_SZ},
    transaction::Transaction,
    RegKey, RegValue, HKCU,
};

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const NAME: &str = "TodoBall";
const READ: u32 = KEY_QUERY_VALUE | KEY_WOW64_64KEY;

fn optional<T>(result: io::Result<T>) -> Check<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(Status::Unavailable),
    }
}

fn override_disabled() -> Check<bool> {
    let key = optional(HKCU.open_subkey_with_options_flags(APPROVED, REG_OPTION_OPEN_LINK, READ))?;
    let Some(key) = key else { return Ok(false); };
    match optional(key.get_raw_value(NAME))? {
        Some(value) => blocked(value.vtype == REG_BINARY, &value.bytes),
        None => Ok(false),
    }
}

pub(in crate::launch_at_login) struct Run(String);

fn create_run_leaf(tx: &Transaction) -> Check<(RegKey, bool)> {
    // Pin each existing ancestor in the transaction. Do not create a path
    // through a registry link or recreate a missing parent.
    let mut keys = Vec::new();
    for part in ["Software", "Microsoft", "Windows", "CurrentVersion"] {
        let rights = if part == "CurrentVersion" { READ | KEY_CREATE_SUB_KEY } else { READ };
        let parent = keys.last().unwrap_or(HKCU);
        let key = parent.open_subkey_transacted_with_options_flags(
            part, tx, REG_OPTION_OPEN_LINK, rights,
        ).map_err(|_| Status::Unavailable)?;
        if optional(key.get_raw_value("SymbolicLinkValue"))?.is_some() {
            return Err(Status::Conflict);
        }
        keys.push(key);
    }
    let parent = keys.last().ok_or(Status::Unavailable)?;
    let (key, disposition) = parent.create_subkey_transacted_with_flags("Run", tx, READ | KEY_SET_VALUE)
        .map_err(|_| Status::Unavailable)?;
    Ok((key, disposition == REG_CREATED_NEW_KEY))
}

impl Run {
    pub(in crate::launch_at_login) fn current() -> Check<Self> {
        let exe = std::env::current_exe().map_err(|_| Status::Unavailable)?;
        let canonical = exe.canonicalize().map_err(|_| Status::Unavailable)?;
        let path = exe.to_str().ok_or(Status::Unavailable)?;
        let path = path.strip_prefix(r"\\?\").unwrap_or(path);
        let resolved = canonical.to_str().ok_or(Status::Unavailable)?;
        if resolved.strip_prefix(r"\\?\").unwrap_or(resolved) != path {
            return Err(Status::Unavailable);
        }
        command(path).map(Self)
    }

    fn registered(&self, key: &RegKey) -> Check<bool> {
        let Some(value) = optional(key.get_raw_value(NAME))? else { return Ok(false); };
        owned(&self.0, value.vtype == REG_SZ, &value.bytes)?;
        Ok(true)
    }
}

impl Registration for Run {
    fn read(&self) -> Check<Observed> {
        let key = optional(HKCU.open_subkey_with_options_flags(RUN, REG_OPTION_OPEN_LINK, READ))?;
        let registered = match key {
            Some(key) => self.registered(&key)?,
            None => false,
        };
        Ok(Observed { registered, blocked: override_disabled()? })
    }

    fn change(&mut self, enabled: bool) -> Check<()> {
        // Recheck ownership in the same transaction as the only write.
        // Dropping an uncommitted transaction rolls it back.
        let tx = Transaction::new().map_err(|_| Status::Unavailable)?;
        let existing = HKCU.open_subkey_transacted_with_options_flags(
            RUN, &tx, REG_OPTION_OPEN_LINK, READ | KEY_SET_VALUE,
        );
        let key = writable_key(enabled, existing, || create_run_leaf(&tx))?;
        if self.registered(&key)? == enabled { return Err(Status::Conflict); }
        if enabled {
            if override_disabled()? { return Err(Status::SystemDisabled); }
            let value = RegValue { vtype: REG_SZ, bytes: wide_bytes(&self.0).into() };
            key.set_raw_value(NAME, &value)
        } else {
            key.delete_value(NAME)
        }.map_err(|_| Status::Unavailable)?;
        if self.registered(&key)? != enabled { return Err(Status::Unavailable); }
        drop(key);
        tx.commit().map_err(|_| Status::Unavailable)
    }
}
