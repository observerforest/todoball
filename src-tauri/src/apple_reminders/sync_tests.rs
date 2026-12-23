fn synthetic_item(id: &str, at: i64) -> MirrorItem {
    serde_json::from_value(json!({"id":id,"text":"task","remindAt":at,"status":"todo","deleted":false})).unwrap()
}

fn mixed_sync(case: &str) -> Result<Value, String> {
    let temp = tempfile::tempdir().unwrap();
    let settings = temp.path().join("settings.json");
    let _guard = process_lock(&settings, false)?;
    let mut config = Config::fresh();
    config.calendar_id = Some("list".into());
    config.enabled = true;
    let mut a = synthetic_item("desktop", 9000);
    let mut b = synthetic_item("phone", 13000);
    b.apple_reminder = case != "desktop_pending";
    if matches!(case, "deleted" | "done" | "cancelled" | "cleared") {
        config = synthetic_config(&b);
        config.apple_item_ids.insert(b.id.clone(), "phone-number".into());
        match case {
            "deleted" => b.deleted = true,
            "cleared" => b.remind_at = None,
            _ => b.status = case.to_owned(),
        }
    }
    if case == "unchanged_phone" {
        config.applied.insert(b.id.clone(), b.signature()?);
    }
    if case == "new_time" {
        let old = synthetic_item("phone", 15000);
        config.applied.insert(b.id.clone(), old.signature()?);
    }
    if case == "unchanged" { config = synthetic_config(&a); }
    if case == "changed_id" {
        config = synthetic_config(&a);
        a.text = "renamed".into();
    }
    save(&settings, &config)?;
    let raw = json!({"version":1,"items":[a,b]}).to_string();
    let tasks = temp.path().join(crate::storage::DATA_FILE);
    fs::write(&tasks, &raw).unwrap();
    let mut receipt = observed(&a);
    receipt["appleItemIds"] = json!({"desktop":"apple-number"});
    receipt["error"] = json!("pending_read_only");
    receipt["pendingIds"] = json!(["phone"]);
    if case.starts_with("duplicate") {
        receipt["errors"] = json!([{"id":"desktop","code":"duplicate_reminder"}]);
        receipt["applied"] = json!([]);
        receipt["managedReminders"] = json!([]);
        receipt["appleItemIds"] = json!({});
    }
    match case {
        "duplicate_no_proof" => receipt["error"] = Value::Null,
        "duplicate_overlap" => receipt["errors"][0]["id"] = json!("phone"),
        "duplicate_write_failure" => receipt["errors"][0]["code"] = json!("save_failed"),
        "overlap" => receipt["pendingIds"] = json!(["desktop","phone"]),
        "repeated" => receipt["pendingIds"] = json!(["phone","phone"]),
        "repeated_applied" => receipt["applied"] = json!([receipt["applied"][0],receipt["applied"][0]]),
        "foreign" => receipt["pendingIds"] = json!(["unrelated"]),
        "bad_signature" => receipt["applied"][0]["signature"] = json!("wrong"),
        "missing_id" => receipt["appleItemIds"] = json!({}),
        "changed_id" => receipt["appleItemIds"] = json!({"desktop":"new-number"}),
        "missing" => {
            receipt["applied"] = json!([]);
            receipt["managedReminders"] = json!([]);
            receipt["appleItemIds"] = json!({});
        }
        "error" => receipt["errors"] = json!([{"id":"desktop","code":"save_failed"}]),
        "conflicting_error" => receipt["errors"] = json!([{"id":"desktop","code":"fetch_failed"}]),
        "late_fetch_error" => receipt["error"] = json!("fetch_timeout"),
        _ => {}
    }
    let mut attempted = false;
    let mut pairs = Pairings::default();
    let status = json!({"authorization":"authorized","calendars":[{"id":"list","sourceId":"source"}]});
    let result = sync_using(Some(&raw), &mut config, &settings, false, &mut pairs, |request| {
        if request["operation"] == "sync" {
            assert!(!attempted && request["retry"] == false);
            attempted = true;
            if case == "replaced_before_save" { fs::write(&settings, b"{}").unwrap(); }
            return Ok(receipt.clone());
        }
        assert_eq!(request["operation"], "status");
        let mut next = status.clone();
        if attempted {
            match case {
                "lost_access" => next["authorization"] = json!("denied"),
                "new_list" => next["calendars"][0]["id"] = json!("other"),
                "new_source" | "duplicate_new_source" => next["calendars"][0]["sourceId"] = json!("other"),
                "status_error" => next["error"] = json!("pending_read_only"),
                "status_fetch_error" => next["error"] = json!("fetch_failed"),
                "replaced" | "duplicate_replaced" => fs::write(&settings, b"{}").unwrap(),
                _ => {}
            }
        }
        Ok(next)
    })?;
    if matches!(case, "ok" | "duplicate") {
        if case == "ok" { assert_eq!(load(&settings, "")?.apple_item_ids["desktop"], "apple-number"); }
        let before = fs::read(&settings).unwrap();
        for _ in 0..2 {
            let rechecked = sync_using(Some(&raw), &mut config, &settings, true, &mut pairs, |request| {
                if request["operation"] == "status" { return Ok(status.clone()); }
                assert_eq!(request["operation"], "sync");
                assert_eq!(request["retry"], true);
                Ok(receipt.clone())
            })?;
            assert_eq!(rechecked["pendingIds"], json!(["phone"]));
            assert_eq!(rechecked["error"], result["error"]);
            read_only::unchanged(temp.path(), &raw, &settings, &before)?;
        }
    }
    Ok(result)
}

#[test]
fn only_an_independent_confirmed_phone_wait_can_coexist_with_a_duplicate() {
    let result = mixed_sync("duplicate").unwrap();
    assert_eq!(result["error"], "duplicate_reminder");
    assert_eq!(result["pendingIds"], json!(["phone"]));
    for case in ["duplicate_no_proof", "duplicate_overlap", "duplicate_write_failure",
                 "duplicate_new_source", "duplicate_replaced"] {
        if let Ok(result) = mixed_sync(case) {
            assert_eq!(result["pendingIds"], json!([]), "{case}");
        }
    }
}

#[test]
fn confirmed_mixed_batch_can_only_request_a_read_only_check() {
    for case in ["ok", "unchanged"] {
        assert_eq!(mixed_sync(case).unwrap()["error"], "pending_read_only", "{case}");
    }
}

#[test]
fn mixed_batch_rejects_ambiguous_receipts_and_changes_after_commit() {
    for case in ["unchanged_phone", "new_time", "desktop_pending", "overlap", "repeated", "repeated_applied",
        "foreign", "bad_signature", "missing_id", "changed_id", "missing", "error", "conflicting_error",
        "lost_access", "new_list", "new_source", "replaced", "status_error", "status_fetch_error", "late_fetch_error",
        "deleted", "done", "cancelled", "cleared"] {
        if let Ok(output) = mixed_sync(case) {
            assert!(!matches!(output["error"].as_str(), Some("pending_read_only" | "fetch_failed" | "fetch_timeout")), "{case}");
        }
    }
}

#[test]
fn replacing_settings_while_the_batch_is_running_prevents_follow_up() {
    assert!(mixed_sync("replaced_before_save").is_err());
}

#[test]
fn only_the_original_directory_and_exact_task_snapshot_allow_a_pending_check() {
    let temp = tempfile::tempdir().unwrap();
    let original = fs::canonicalize(temp.path()).unwrap().join("original");
    let other = temp.path().join("other");
    let raw = r#"{"version":1,"items":[]}"#;
    let file = original.join(crate::storage::DATA_FILE);
    fs::create_dir(&original).unwrap();
    fs::write(&file, raw).unwrap();
    let library = pending::Library::capture(&original).unwrap();
    library.verify(&original, raw).unwrap();
    fs::write(&file, format!("{raw}\n")).unwrap();
    assert!(library.verify(&original, raw).is_err());
    fs::write(&file, raw).unwrap();
    fs::rename(&original, &other).unwrap();
    assert!(library.verify(&other, raw).is_err());
    fs::create_dir(&original).unwrap();
    fs::write(&file, raw).unwrap();
    assert!(library.verify(&original, raw).is_err());
}

fn synthetic_config(item: &MirrorItem) -> Config {
    let mut config = Config::fresh();
    config.enabled = true;
    config.calendar_id = Some("list".to_string());
    config.applied.insert(item.id.clone(), item.signature().unwrap());
    config.managed_ids.insert(item.id.clone());
    config.apple_item_ids.insert(item.id.clone(), "apple-number".into());
    config.last_synced_at = Some(123);
    config
}

fn synthetic_run(item: &MirrorItem, config: &mut Config, path: &Path, observing: bool, response: Value) -> Value {
    let raw = json!({"version":1,"items":[item]}).to_string();
    sync_using(Some(&raw), config, path, observing, &mut Pairings::default(), |request| match request["operation"].as_str() {
        Some("status") => Ok(json!({"authorization":"authorized","calendars":[{"id":"list","title":"Test"}]})),
        Some("sync") => {
            assert_eq!(request["retry"], observing);
            assert_eq!(request["calendarId"], "list");
            assert_eq!(request["appleItemIds"][&item.id], "apple-number");
            Ok(response.clone())
        }
        _ => panic!("unexpected operation in isolated test"),
    }).unwrap()
}

fn observed(item: &MirrorItem) -> Value {
    json!({
        "applied":[{"id":item.id,"signature":item.signature().unwrap()}],
        "appleItemIds":{},"movedReminders":[],"managedReminders":[{"id":item.id,"at":item.remind_at}],
        "errors":[],"pendingIds":[],
    })
}

#[test]
fn a_read_only_move_requires_fresh_evidence_and_changes_no_files() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("settings.json");
    let item = synthetic_item("sample", 9000);
    let mut config = synthetic_config(&item);
    let before = serde_json::to_vec(&config).unwrap();
    let mut result = observed(&item);
    result["movedReminders"] = result["managedReminders"].clone();
    let output = synthetic_run(&item, &mut config, &path, true, result);
    assert_eq!(output["movedReminders"], json!([{"id":"sample","at":9000}]));
    assert!(output.get("appleItemIds").is_none());
    assert_eq!(serde_json::to_vec(&config).unwrap(), before);
    let output = synthetic_run(&item, &mut config, &path, true, json!({"error":"fetch_failed"}));
    assert_eq!(output["movedReminders"], json!([]));
    assert_eq!(output["managedReminders"], json!([{"id":"sample","at":9000}]));
    assert!(process_lock(&path, true).is_err());
    assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 0);
}

#[test]
fn no_change_pass_preserves_the_timestamp_and_does_not_write_a_configuration() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("settings.json");
    let item = synthetic_item("sample", 9000);
    let mut config = synthetic_config(&item);
    let output = synthetic_run(&item, &mut config, &path, false, observed(&item));
    assert_eq!(output["lastSyncedAt"], 123);
    assert!(!path.exists());
}

#[test]
fn a_partial_failure_keeps_prior_ownership_and_never_reassigns_it_to_a_changed_time() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("settings.json");
    let item = synthetic_item("sample", 9000);
    let later = synthetic_item("sample", 15000);
    let mut config = synthetic_config(&item);
    let failure = json!({"applied":[],"pendingIds":[],"appleItemIds":{},"movedReminders":[],
        "errors":[{"id":"sample","code":"save_failed"}],"managedReminders":[]});
    let output = synthetic_run(&later, &mut config, &path, false, failure);
    assert_eq!(output["error"], "save_failed");
    assert_eq!(output["managedReminders"], json!([{"id":"sample","at":9000}]));
    assert_eq!(output["movedReminders"], json!([]));
    assert!(!path.exists());
}

#[test]
fn a_normal_pass_updates_moved_evidence_without_publishing_an_apple_identifier() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("settings.json");
    let item = synthetic_item("sample", 9000);
    let mut config = synthetic_config(&item);
    let mut result = observed(&item);
    result["movedReminders"] = result["managedReminders"].clone();
    let output = synthetic_run(&item, &mut config, &path, false, result);
    assert_eq!(output["movedReminders"], json!([{"id":"sample","at":9000}]));
    assert!(!output.to_string().contains("apple-number"));
    let mut reloaded = load(&path, "").unwrap();
    assert_eq!(reloaded.moved_reminders.len(), 1);
    assert_eq!(reloaded.apple_item_ids["sample"], "apple-number");
    let output = synthetic_run(&item, &mut reloaded, &path, true, observed(&item));
    assert_eq!(output["movedReminders"], json!([]));
    let output = synthetic_run(&item, &mut reloaded, &path, false, observed(&item));
    assert_eq!(output["movedReminders"], json!([]));
    assert!(load(&path, "").unwrap().moved_reminders.is_empty());
}

#[test]
fn recheck_rejects_changed_tasks_or_settings_and_creates_no_lock_in_the_library() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("settings.json");
    fs::write(&path, b"initial").unwrap();
    let raw = r#"{"version":1,"items":[]}"#;
    let tasks = temp.path().join(crate::storage::DATA_FILE);
    fs::write(&tasks, raw).unwrap();
    let first = process_lock(&path, false).unwrap();
    // Model a descriptor briefly inherited during a concurrent process launch.
    // Release this test's lock explicitly rather than depending on the last close.
    let _other_handle = first.try_clone().unwrap();
    assert_eq!(process_lock(&path, true).unwrap_err(), "sync_busy");
    first.unlock().unwrap();
    drop(first);
    let _existing = process_lock(&path, true).unwrap();
    let before = read_only::snapshot(temp.path()).unwrap();
    read_only::unchanged(temp.path(), &before, &path, b"initial").unwrap();
    fs::write(&path, b"later").unwrap();
    assert!(read_only::unchanged(temp.path(), &before, &path, b"initial").is_err());
    fs::write(&tasks, format!("{raw}\n")).unwrap();
    assert!(read_only::unchanged(temp.path(), &before, &path, b"later").is_err());
    assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 3);
}

#[test]
fn the_same_occurrence_cannot_be_rebound_to_a_different_apple_item() {
    let item = synthetic_item("one", 8000);
    let config = synthetic_config(&item);
    let mut result = observed(&item);
    result["appleItemIds"] = json!({"one":"different"});
    let candidate = reconcile::observe(std::slice::from_ref(&item), &result, &config)
        .and_then(|seen| reconcile::reconcile(std::slice::from_ref(&item), &result, &seen, &config));
    assert!(candidate.is_err());
    assert_eq!(config.apple_item_ids["one"], "apple-number");
    assert!(config.managed_ids.contains("one"));
}

#[test]
fn a_delayed_phone_handoff_is_reused_in_this_session_without_writing_settings() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("settings.json");
    let mut item = synthetic_item("phone", 9000);
    item.apple_reminder = true;
    let raw = json!({"version":1,"items":[item]}).to_string();
    let mut config = Config::fresh();
    config.enabled = true;
    config.store_identity = "library".into();
    config.calendar_id = Some("list".into());
    let before = serde_json::to_vec(&config).unwrap();
    let mut pairs = Pairings::default();
    for phase in 0..4 {
        if phase == 2 { config.calendar_id = Some("another-list".into()); }
        if phase == 3 { config.store_identity = "another-library".into(); }
        let selected = config.calendar_id.clone().unwrap();
        let output = sync_using(Some(&raw), &mut config, &path, true, &mut pairs, |request| {
            if request["operation"] == "status" {
                return Ok(json!({"authorization":"authorized","calendars":[{"id":selected}]}));
            }
            let mut response = observed(&item);
            if phase == 1 {
                assert_eq!(request["appleItemIds"]["phone"], "late-id");
                assert_eq!(request["entries"][0]["previouslyManaged"], true);
                response["movedReminders"] = response["managedReminders"].clone();
            } else {
                assert!(request["appleItemIds"]["phone"].is_null());
                response["appleItemIds"] = json!({"phone":"late-id"});
            }
            Ok(response)
        }).unwrap();
        assert_eq!(output["movedReminders"].as_array().unwrap().len(), usize::from(phase == 1));
        if phase < 2 { assert_eq!(serde_json::to_vec(&config).unwrap(), before); }
        assert!(!path.exists() && !output.to_string().contains("late-id"));
    }
}

fn duplicate_sync(path: &Path, pairs: &mut Pairings, phase: &str) -> Result<Value, String> {
    let duplicate = synthetic_item("duplicate", 8000);
    let mut phone = synthetic_item("phone", 9000);
    phone.apple_reminder = true;
    let mut items = vec![&duplicate, &phone];
    let failed = synthetic_item("failed", 11000);
    if phase == "failed" { items.push(&failed); }
    let raw = json!({"version":1,"items":items}).to_string();
    let mut config = synthetic_config(&duplicate);
    let mut synced = false;
    sync_using(Some(&raw), &mut config, path, true, pairs, |request| {
        if request["operation"] == "status" {
            let mut status = json!({"authorization":"authorized","calendars":[{"id":"list","sourceId":"source"}]});
            if synced && phase == "new_source" { status["calendars"][0]["sourceId"] = json!("changed"); }
            if synced && phase == "revoked" { status["authorization"] = json!("denied"); }
            return Ok(status);
        }
        assert!(!synced && request["operation"] == "sync" && request["retry"] == true);
        synced = true;
        let mut result = observed(&phone);
        result["errors"] = json!([{"id":"duplicate","code":"duplicate_reminder"}]);
        if phase == "match" {
            assert!(request["appleItemIds"]["phone"].is_null());
            result["applied"] = json!([]);
            result["appleItemIds"] = json!({"phone":"late-id"});
        } else {
            assert_eq!(request["appleItemIds"]["phone"], "late-id");
            result["movedReminders"] = result["managedReminders"].clone();
            match phase {
                "overlap" => result["errors"][0]["id"] = json!("phone"),
                "foreign" => result["errors"][0]["id"] = json!("foreign"),
                "failed" => result["errors"].as_array_mut().unwrap().push(json!({"id":"failed","code":"save_failed"})),
                _ => {}
            }
        }
        Ok(result)
    })
}

#[test]
fn a_duplicate_does_not_mask_an_independent_read_only_handoff_or_later_move() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("settings.json");
    let mut pairs = Pairings::default();
    let seen = duplicate_sync(&path, &mut pairs, "match").unwrap();
    assert_eq!(seen["error"], "duplicate_reminder");
    assert!(seen["managedReminders"].as_array().unwrap().contains(&json!({"id":"phone","at":9000})));
    assert_eq!(seen["movedReminders"], json!([]));
    let moved = duplicate_sync(&path, &mut pairs, "moved").unwrap();
    assert_eq!(moved["error"], "duplicate_reminder");
    assert_eq!(moved["movedReminders"], json!([{"id":"phone","at":9000}]));
    assert!(!path.exists() && !moved.to_string().contains("late-id"));
}

#[test]
fn ambiguous_duplicate_batches_cannot_authorize_a_move() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("settings.json");
    let mut pairs = Pairings::default();
    duplicate_sync(&path, &mut pairs, "match").unwrap();
    let failed = duplicate_sync(&path, &mut pairs, "failed").unwrap();
    assert_eq!(failed["error"], "save_failed");
    assert_eq!(failed["movedReminders"], json!([]));
    for phase in ["overlap","foreign","new_source","revoked"] {
        if let Ok(result) = duplicate_sync(&path, &mut pairs, phase) {
            assert_eq!(result["movedReminders"], json!([]), "{phase}");
        }
    }
    assert!(!path.exists());
}
