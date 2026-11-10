#!/usr/bin/env python3
"""Build auditable, unsigned Apple Shortcuts from product-only definitions.

The generated files contain no account IDs, bookmarks, task data or contacts.
Signing is a separate explicit release step: Apple receives the definition.
"""

from __future__ import annotations

import argparse
import plistlib
from pathlib import Path
import uuid


ROOT = Path(__file__).resolve().parents[2]
NAMESPACE = uuid.UUID("24afe408-5755-4f46-965e-ea37f6d14c20")
UUID_PATTERN = r"^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$"
UUID_REPLACEMENT = "$1-$2-4$3-a$4-$5"
LABELS = {
    "zh": {
        "name": "记入待办球",
        "intro": "记入 TodoBall，可选择同时建立 iPhone 提醒。导入时选择一份 iCloud 提醒事项清单；如已在 Mac 开启联动，请选同一份。时间在下一步单独选择；不要在内容里写 @明天 等提醒指令。",
        "prompt": "记什么？可用 #work 等标签；提醒时间下一步选。",
        "menu": "需要到点提醒吗？",
        "plain": "仅记录",
        "remind": "设置提醒",
        "when": "什么时候提醒？",
        "empty": "请输入事项内容，再重新运行。",
        "setup": "选择一份 iCloud 提醒事项清单；如已在 Mac 开启联动，请选同一份。请勿选“在我的 iPhone 上”的本机清单。",
        "saved": "已记入 iCloud，桌面打开并同步后会导入 TodoBall。",
        "reminderSaved": "已建立手机提醒，并记入 iCloud。桌面打开并同步后会导入 TodoBall。",
    },
    "en": {
        "name": "TodoBall Capture",
        "intro": "Capture into TodoBall with an optional iPhone reminder. Choose an iCloud Reminders list during import; if Mac sync is already enabled, use the same list. Select the reminder time separately; @tomorrow-style text is not parsed here.",
        "prompt": "What to remember? Optional #work tag; choose reminder time next.",
        "menu": "Add a timed reminder?",
        "plain": "Just capture",
        "remind": "Add reminder",
        "when": "When should your iPhone remind you?",
        "empty": "Enter a task, then run the shortcut again.",
        "setup": "Choose an iCloud Reminders list. If Mac sync is already enabled, use that same list. Do not choose a local On My iPhone list.",
        "saved": "Saved to iCloud. TodoBall imports it when the desktop app is open and iCloud has synced.",
        "reminderSaved": "Phone reminder created and capture saved to iCloud. TodoBall imports it after the desktop app opens and iCloud syncs.",
    },
}


def action_id(name: str) -> str:
    """Return a stable build-time identifier; runtime task IDs are generated separately."""
    return str(uuid.uuid5(NAMESPACE, name)).upper()


def output(name: str) -> dict:
    """Reference an earlier action's output, without relying on implicit input."""
    return {"Type": "ActionOutput", "OutputUUID": action_id(name), "OutputName": name}


def attachment(value: dict) -> dict:
    """Serialize a Shortcuts magic-variable reference."""
    return {"Value": value, "WFSerializationType": "WFTextTokenAttachment"}


def conditional_input(value: dict) -> dict:
    """Serialize If's input selector; a bare attachment imports as an empty field."""
    return {"Type": "Variable", "Variable": attachment(value)}


def token(*parts: str | dict) -> dict:
    """Build a token string using Apple's UTF-16 attachment ranges."""
    text = ""
    ranges = {}
    for part in parts:
        if isinstance(part, str):
            text += part
        else:
            offset = len(text.encode("utf-16-le")) // 2
            ranges[f"{{{offset}, 1}}"] = part
            text += "\ufffc"
    value = {"string": text}
    if ranges:
        value["attachmentsByRange"] = ranges
    return {"Value": value, "WFSerializationType": "WFTextTokenString"}


def dictionary_field(key: str, value: str | dict | bool | int) -> dict:
    """Serialize a typed dictionary value, allowing native JSON escaping at runtime."""
    if isinstance(value, bool):
        kind = 4
        encoded = {"Value": value, "WFSerializationType": "WFNumberSubstitutableState"}
    elif isinstance(value, int):
        kind = 3
        encoded = token(str(value))
    else:
        kind = 0
        encoded = token(value)
    return {"WFItemType": kind, "WFKey": token(key), "WFValue": encoded}


def build_workflow(language: str) -> dict:
    """Build one localized capture workflow; this function performs no external I/O."""
    labels = LABELS[language]
    actions = []

    def add(identifier: str, name: str, **parameters: object) -> None:
        actions.append({
            "WFWorkflowActionIdentifier": f"is.workflow.actions.{identifier}",
            "WFWorkflowActionParameters": {"UUID": action_id(name), **parameters},
        })

    def payload(with_reminder: bool) -> None:
        suffix = "reminder" if with_reminder else "plain"
        values = {
            "kind": "todoball.capture",
            "version": 1,
            "id": output("Task ID"),
            "text": output("Task text"),
            "createdAt": output("Capture time ISO"),
            "appleReminder": with_reminder,
        }
        if with_reminder:
            values["remindAt"] = output("Reminder time ISO")
        add("dictionary", f"Record {suffix}", WFItems={
            "Value": {"WFDictionaryFieldValueItems": [dictionary_field(k, v) for k, v in values.items()]},
            "WFSerializationType": "WFDictionaryFieldValue",
        })
        # Dictionary -> Text uses Shortcuts' JSON encoder, so quotes, slashes,
        # emoji and newlines in the user's text cannot inject another record.
        add("detect.text", f"JSON {suffix}", WFInput=attachment(output(f"Record {suffix}")))
        source = f"JSON {suffix}"
        if not with_reminder:
            # Shortcuts' dictionary editor has no null type. Add one fixed JSON
            # property after serialization; never interpolate unescaped text.
            add("text.replace", "Null reminder time", WFInput=token(output(source)),
                WFReplaceTextFind=r"\}\s*$", WFReplaceTextReplace=',"remindAt":null}',
                WFReplaceTextRegularExpression=True, WFReplaceTextCaseSensitive=True)
            source = "Null reminder time"
        add("text.replace", f"JSON line {suffix}", WFInput=token(output(source)),
            WFReplaceTextFind=r"[\r\n]", WFReplaceTextReplace="",
            WFReplaceTextRegularExpression=True, WFReplaceTextCaseSensitive=True)
        # Each capture has its own immutable file. A desktop acknowledgement
        # cannot overwrite a simultaneous capture from this or another phone.
        add("documentpicker.save", f"Save {suffix}", WFInput=attachment(output(f"JSON line {suffix}")),
            WFFileDestinationPath=token("TodoBall/captures/", output("Task ID"), ".json"),
            WFAskWhereToSave=False, WFSaveFileOverwrite=False)
        add("showresult", f"Saved {suffix}", Text=labels["reminderSaved" if with_reminder else "saved"])

    add("comment", "About", WFCommentActionText=labels["intro"])
    add("ask", "Provided text", WFAskActionPrompt=labels["prompt"], WFInputType="Text",
        WFAllowsMultilineText=True)
    add("text.trimwhitespace", "Task text", WFInput=token(output("Provided text")))
    nonempty = action_id("Non-empty task")
    add("conditional", "Check content", WFInput=conditional_input(output("Task text")),
        WFCondition=100, WFControlFlowMode=0, GroupingIdentifier=nonempty)
    add("date", "Capture time", WFDateActionMode="Current Date")
    # Date-field parameters require a text-token envelope even for one date
    # variable; a bare attachment can import as an unbound placeholder.
    add("format.date", "Capture time ISO", WFDate=token(output("Capture time")),
        WFDateFormatStyle="ISO 8601", WFISO8601IncludeTime=True)
    for index in range(4):
        add("number.random", f"Nonce {index}", WFRandomNumberMinimum=0, WFRandomNumberMaximum=2147483647)
    add("gettext", "ID entropy", WFTextActionText=token(
        output("Capture time ISO"), "|", output("Nonce 0"), "|", output("Nonce 1"),
        "|", output("Nonce 2"), "|", output("Nonce 3")))
    add("hash", "ID hash", WFInput=attachment(output("ID entropy")), WFHashType="SHA256")
    add("text.replace", "Task ID", WFInput=token(output("ID hash")),
        WFReplaceTextFind=UUID_PATTERN, WFReplaceTextReplace=UUID_REPLACEMENT,
        WFReplaceTextRegularExpression=True, WFReplaceTextCaseSensitive=True)
    add("gettext", "Reminder link", WFTextActionText=token("todoball://task/", output("Task ID")))
    # This also checks folder access before creating a system reminder. Both
    # folder parameters intentionally use Apple's default Shortcuts folder.
    add("file.createfolder", "Root folder", WFFilePath="TodoBall")
    add("file.createfolder", "Capture folder", WFFilePath="captures",
        WFFolder=attachment(output("Root folder")))
    menu = action_id("Reminder choice")
    add("choosefrommenu", "Reminder menu", WFMenuPrompt=labels["menu"],
        WFMenuItems=[labels["plain"], labels["remind"]], WFControlFlowMode=0, GroupingIdentifier=menu)
    add("choosefrommenu", "Plain branch", WFMenuItemTitle=labels["plain"],
        WFControlFlowMode=1, GroupingIdentifier=menu)
    payload(False)
    add("choosefrommenu", "Reminder branch", WFMenuItemTitle=labels["remind"],
        WFControlFlowMode=1, GroupingIdentifier=menu)
    add("ask", "Reminder time", WFAskActionPrompt=labels["when"], WFInputType="Date and Time")
    add("format.date", "Reminder time ISO", WFDate=token(output("Reminder time")),
        WFDateFormatStyle="ISO 8601", WFISO8601IncludeTime=True)
    reminder_index = len(actions)
    add("addnewreminder", "Apple reminder", WFCalendarItemTitle=token(output("Task text")),
        WFAlertEnabled="Alert", WFAlertCondition="At Time",
        WFAlertCustomTime=token(output("Reminder time")),
        WFURL=token(output("Reminder link")), WFCalendarItemNotes=token(output("Reminder link")))
    # If creation fails or permission is denied, Shortcuts stops here. The
    # appleReminder:true capture is never written before the system reminder.
    payload(True)
    add("choosefrommenu", "End menu", WFControlFlowMode=2, GroupingIdentifier=menu)
    add("conditional", "Empty branch", WFControlFlowMode=1, GroupingIdentifier=nonempty)
    add("showresult", "Empty content", Text=labels["empty"])
    add("conditional", "End content check", WFControlFlowMode=2, GroupingIdentifier=nonempty)
    return {
        "WFWorkflowName": labels["name"],
        "WFWorkflowClientVersion": "4018.0.4",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowIcon": {"WFWorkflowIconStartColor": 4282601983, "WFWorkflowIconGlyphNumber": 59511},
        "WFWorkflowActions": actions,
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowHasShortcutInputVariables": False,
        "WFWorkflowTypes": [],
        "WFQuickActionSurfaces": [],
        "WFWorkflowImportQuestions": [{
            "ActionIndex": reminder_index,
            "Category": "Parameter",
            "ParameterKey": "WFCalendarDescriptor",
            "Text": labels["setup"],
        }],
    }


def main() -> None:
    """Write reproducible unsigned product definitions, without signing or importing."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "mobile" / "shortcuts")
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for language in LABELS:
        path = args.output_dir / f"TodoBall-Capture-{language}.wflow"
        path.write_bytes(plistlib.dumps(build_workflow(language), sort_keys=False))
        print(path)


if __name__ == "__main__":
    main()
