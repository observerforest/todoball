# Phone capture shortcut sources

These are generated, unsigned product definitions. They contain no personal
tasks, contacts, account identifiers or file bookmarks. Rebuild them with:

```sh
python3 scripts/shortcuts/generate.py
python3 -m unittest discover -s scripts/shortcuts -p 'test_*.py'
```

Two single-purpose shortcuts are available in Chinese and English:

| Purpose | Chinese name / installer basename | English name / installer basename |
| --- | --- | --- |
| Ask for text, save and finish; no Reminders access or list question | TodoBall速记 | TodoBall Capture |
| Ask for text, then a date and time; select an iCloud Reminders list during import | TodoBall速记提醒 | TodoBall Reminder |

The desktop prepares both localized `.shortcut` installers directly inside
**iCloud Drive → Shortcuts → TodoBall**, without a nested installer folder.
The old combined shortcut and installer folder are left untouched; users remove
them themselves. Only the reminder shortcut requires a Reminders list. If Mac
Reminders sync is enabled, choose that same iCloud list.

Say “TodoBall Capture” to Siri, then speak the content when it asks what to
remember. Say “TodoBall Reminder” for a timed alert. The Chinese names are
“TodoBall速记” and “TodoBall速记提醒”. Do not include the task content in the
initial Siri invocation. On first iCloud file access, choose **Always Allow**.

`@tomorrow` text is not parsed. The default Shortcuts folder is used for
`TodoBall/captures/<UUID>.json`. Success uses a non-blocking notification; the
reminder version also confirms that the reminder is set.

## Integration contract

Each capture is saved as a separate JSON file named after its task ID:

```json
{
  "kind": "todoball.capture",
  "version": 1,
  "id": "a UUID generated during this run",
  "text": "the entered task text",
  "createdAt": "an ISO 8601 date including time and UTC offset",
  "remindAt": null,
  "appleReminder": false
}
```

Both workflows save the full input to this ordinary capture before requesting a
time or accessing Reminders. A trimmed copy is used to check for blank input.
The inbox notification confirms the file write. The time prompt also explains
that cancelling or an Apple error leaves the original saved, even if Shortcuts
immediately stops the run.

After Apple returns a created reminder, the reminder workflow writes a second,
immutable file named `<UUID>.reminder.json`. Its only fields are `id` and
`remindAt` (the original alarm time in ISO 8601 format with a timezone).
Only then does it send the separate reminder success notification. The Apple
reminder carries `todoball://task/<id>` in both URL and notes. The desktop
matches the receipt to the task by ID and can wait for either file to arrive
first. It also reads the `.reminder.txt` variant when Shortcuts substitutes
a text extension. Older combined captures with `appleReminder:true` still
carry their original time in the capture itself. Earlier desktop versions
cannot process separate receipts. Upgrade every Mac with Apple Reminders sync
enabled before replacing the iPhone shortcut: an older mirror may otherwise
clear the alarm when it sees the initial task without a date.

Task IDs are generated at runtime from four random integers plus the capture
timestamp, SHA-256 and UUID-v4 formatting. The constant action UUIDs in the
definition only connect Shortcuts' magic variables; they are never task IDs.

The empty-text guard uses If's own input-selector format (`Type: Variable` with
the action-output attachment under `Variable`). A bare attachment can import as
an empty condition input on iPhone and stop with “Please choose a value for each
parameter in this action.” The condition is **Has Any Value** (integer `100`),
which needs no comparison value. Generator tests cover this serialization and
ensure all four checked-in workflow sources match the generator.

Date-field parameters (`format.date`'s `WFDate` and the reminder's
`WFAlertCustomTime`) use a one-variable `WFTextTokenString`, not a bare
attachment. The reminder references the original date-and-time selection;
the success receipt uses its separately formatted ISO 8601 value. Tests check both
bindings so a disconnected date field cannot silently pass the contract.

User text is placed in a native Dictionary and converted to JSON by Shortcuts.
The workflow removes JSON formatting line breaks after encoding, preserving
escaped line breaks inside text. Plain capture adds the fixed `remindAt:null`
property after serialization because the dictionary editor has no null type.

If the original cannot be saved, no Apple reminder is attempted. If receipt
storage fails after Apple succeeds, the original and the system reminder
survive; a desktop may lack the association. Check the system reminder before
running again: another capture would receive a new ID. The shortcuts impose
no text length check. The 0.6 desktop retains its 8,000 UTF-16 unit and
64 KiB limits; ineligible originals remain in the inbox.

## Signing and validation

Signing is separate from generation because Apple receives the definition for
validation. After reviewing the generated files, use Apple's official command
with **anyone** mode; **people-who-know-me** can embed contact information.

```sh
shortcuts sign --mode anyone --input mobile/shortcuts/TodoBall-Capture-zh.wflow --output src/phone/shortcuts/TodoBall-Capture-zh.shortcut
shortcuts sign --mode anyone --input mobile/shortcuts/TodoBall-Capture-en.wflow --output src/phone/shortcuts/TodoBall-Capture-en.shortcut
shortcuts sign --mode anyone --input mobile/shortcuts/TodoBall-Reminder-zh.wflow --output src/phone/shortcuts/TodoBall-Reminder-zh.shortcut
shortcuts sign --mode anyone --input mobile/shortcuts/TodoBall-Reminder-en.wflow --output src/phone/shortcuts/TodoBall-Reminder-en.shortcut
python3 scripts/shortcuts/verify_signed.py
```

The app distributes the signed `.shortcut` files, not the `.wflow` sources.
Generating, inspecting or signing a definition does not run it, grant reminder
permissions, prove an iPhone import, or verify an actual phone notification.
Those remain explicit end-to-end acceptance checks on a phone.

The verification helper uses macOS `aea` and `aa` to validate the archive's
signature and compare its extracted actions and settings to the generated
source. Run it on the Mac after signing and before committing: CI only runs
the generator contract tests and cannot detect stale signed files. All four
results must report `signatureAndPayloadMatch: true`. Apple's signer updates the client version and removes `WFWorkflowName`;
these are the only allowed differences. Export the installed files with friendly
names (the names in the table above, with `.shortcut`) because the filename
supplies the imported shortcut's name. The helper does not change system trust
or use a private signing key.

Source: [Apple — Run shortcuts from the command line](https://support.apple.com/guide/shortcuts-mac/run-shortcuts-from-the-command-line-apd455c82f02/mac).

The action names, parameters, dictionary types and import-question format were
checked against the bundled Shortcuts metadata on macOS 26.6. No private APIs
are used by the distributed workflow or the generator.
