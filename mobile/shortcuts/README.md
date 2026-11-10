# Phone capture shortcut sources

These are generated, unsigned product definitions. They contain no personal
tasks, contacts, account identifiers or file bookmarks. Rebuild them with:

```sh
python3 scripts/shortcuts/generate.py
python3 -m unittest discover -s scripts/shortcuts -p 'test_*.py'
```

The workflow has Chinese and English versions. Both ask for task text, then let
the user choose **Just capture** or **Add reminder**. A reminder uses a separate
date-and-time picker; `@tomorrow` text is not parsed. During import, the user
chooses the same **iCloud** Reminders list selected in the desktop app. The
default Shortcuts folder is used for `TodoBall/captures/<UUID>.json`.

## Integration contract

Each capture is saved as a separate JSON file named after its task ID:

```json
{
  "kind": "todoball.capture",
  "version": 1,
  "id": "a UUID generated during this run",
  "text": "the entered task text",
  "createdAt": "an ISO 8601 date including time and UTC offset",
  "remindAt": "an ISO 8601 date including time and UTC offset, or null",
  "appleReminder": true
}
```

`appleReminder` is `false` for plain captures. The reminder branch creates the
Apple reminder **before** saving its record. If permission or creation fails,
Shortcuts stops and does not claim the capture was saved. Its URL and notes both
contain `todoball://task/<id>` so the desktop can locate the original reminder
even when iCloud delivers the capture file before the reminder record. Separate
files avoid shared append/consume races between phones and the desktop. The
shortcut does not overwrite existing files.

Task IDs are generated at runtime from four random integers plus the capture
timestamp, SHA-256 and UUID-v4 formatting. The constant action UUIDs in the
definition only connect Shortcuts' magic variables; they are never task IDs.

The empty-text guard uses If's own input-selector format (`Type: Variable` with
the action-output attachment under `Variable`). A bare attachment can import as
an empty condition input on iPhone and stop with “Please choose a value for each
parameter in this action.” The condition is **Has Any Value** (integer `100`),
which needs no comparison value. Generator tests cover this serialization and
ensure both checked-in workflow sources match the generator.

Date-field parameters (`format.date`'s `WFDate` and the reminder's
`WFAlertCustomTime`) use a one-variable `WFTextTokenString`, not a bare
attachment. The reminder references the original date-and-time selection;
the record uses its separately formatted ISO 8601 value. Tests check both
bindings so a disconnected date field cannot silently pass the contract.

User text is placed in a native Dictionary and converted to JSON by Shortcuts.
The workflow removes JSON formatting line breaks after encoding, preserving
escaped line breaks inside text. Plain capture adds the fixed `remindAt:null`
property after serialization because the dictionary editor has no null type.

If the final capture-file save fails after the Apple reminder was created, the phone
reminder remains and Shortcuts shows the write error. Do not automatically rerun
the capture: that would be a new task with a new ID. This flow is not a transaction
across Apple Reminders and iCloud Drive.

## Signing and validation

Signing is separate from generation because Apple receives the definition for
validation. After reviewing the generated files, use Apple's official command
with **anyone** mode; **people-who-know-me** can embed contact information.

```sh
shortcuts sign --mode anyone --input mobile/shortcuts/TodoBall-Capture-zh.wflow --output src/phone/shortcuts/TodoBall-Capture-zh.shortcut
shortcuts sign --mode anyone --input mobile/shortcuts/TodoBall-Capture-en.wflow --output src/phone/shortcuts/TodoBall-Capture-en.shortcut
python3 scripts/shortcuts/verify_signed.py
```

The app distributes the signed `.shortcut` files, not the `.wflow` sources.
Generating, inspecting or signing a definition does not run it, grant reminder
permissions, prove an iPhone import, or verify an actual phone notification.
Those remain explicit end-to-end acceptance checks on a phone.

The verification helper uses macOS `aea` and `aa` to validate the archive's
signature and compare its extracted actions and settings to the generated
source. Apple's signer updates the client version and removes `WFWorkflowName`;
these are the only allowed differences. Export the installed files with friendly
names (`记入待办球.shortcut` or `TodoBall Capture.shortcut`) because the filename
supplies the imported shortcut's name. The helper does not change system trust
or use a private signing key.

Source: [Apple — Run shortcuts from the command line](https://support.apple.com/guide/shortcuts-mac/run-shortcuts-from-the-command-line-apd455c82f02/mac).

The action names, parameters, dictionary types and import-question format were
checked against the bundled Shortcuts metadata on macOS 26.6. No private APIs
are used by the distributed workflow or the generator.
