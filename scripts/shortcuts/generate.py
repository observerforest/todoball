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
VARIANTS = ("Capture", "Reminder")
LABELS = {
    "zh": {
        "Capture": "TodoBall速记",
        "Reminder": "TodoBall速记提醒",
        "intro": "记入 TodoBall，不访问提醒事项。可用 #work 等标签；时间文字不会自动变成提醒。",
        "reminderIntro": "记入 TodoBall 并建立 iPhone 提醒。导入时选择一份 iCloud 提醒事项清单；如已在 Mac 开启联动，请选同一份。时间单独选择；不要在内容里写 @明天 等提醒指令。",
        "prompt": "记什么？可用 #work 等标签。",
        "when": "原文已存入 TodoBall 收件箱。什么时候提醒？取消或创建提醒失败，原文仍会保留。",
        "empty": "请输入事项内容，再重新运行。",
        "setup": "选择一份 iCloud 提醒事项清单；如已在 Mac 开启联动，请选同一份。请勿选“在我的 iPhone 上”的本机清单。",
        "saved": "已存入 TodoBall 收件箱，等待 Mac 导入。",
        "reminderSaved": "原文已保存，Apple 提醒已设好。",
        "reminderMissing": "原文已保存，Apple 没有返回已建好的提醒。",
    },
    "en": {
        "Capture": "TodoBall Capture",
        "Reminder": "TodoBall Reminder",
        "intro": "Capture into TodoBall without accessing Reminders. Optional #work tags are supported; time text does not create reminders.",
        "reminderIntro": "Capture into TodoBall and create an iPhone reminder. Choose an iCloud Reminders list during import; if Mac sync is already enabled, use the same list. Select the reminder time separately; @tomorrow-style text is not parsed here.",
        "prompt": "What to remember? Optional #work tag.",
        "when": "Your text is saved in the TodoBall inbox. When should your iPhone remind you? If you cancel or the reminder fails, your text is still saved.",
        "empty": "Enter a task, then run the shortcut again.",
        "setup": "Choose an iCloud Reminders list. If Mac sync is already enabled, use that same list. Do not choose a local On My iPhone list.",
        "saved": "Saved to the TodoBall inbox. Waiting for your Mac to import it.",
        "reminderSaved": "Your text is saved and your Apple reminder is set.",
        "reminderMissing": "Your text is saved. Apple did not return a created reminder.",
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


def build_workflow(language: str, variant: str) -> dict:
    """Build one localized, single-purpose workflow without external I/O."""
    if variant not in VARIANTS:
        raise ValueError("Unknown shortcut variant")
    with_reminder = variant == "Reminder"
    labels = LABELS[language]
    actions = []

    def add(identifier: str, name: str, **parameters: object) -> None:
        actions.append({
            "WFWorkflowActionIdentifier": f"is.workflow.actions.{identifier}",
            "WFWorkflowActionParameters": {"UUID": action_id(name), **parameters},
        })

    def save_capture() -> None:
        values = {
            "kind": "todoball.capture",
            "version": 1,
            "id": output("Task ID"),
            "text": output("Provided text"),
            "createdAt": output("Capture time ISO"),
            "appleReminder": False,
        }
        add("dictionary", "Record plain", WFItems={
            "Value": {"WFDictionaryFieldValueItems": [dictionary_field(k, v) for k, v in values.items()]},
            "WFSerializationType": "WFDictionaryFieldValue",
        })
        # Dictionary -> Text uses Shortcuts' JSON encoder, so quotes, slashes,
        # emoji and newlines in the user's text cannot inject another record.
        add("detect.text", "JSON plain", WFInput=attachment(output("Record plain")))
        source = "JSON plain"
        # Shortcuts' dictionary editor has no null type. Add one fixed JSON
        # property after serialization; never interpolate unescaped text.
        add("text.replace", "Null reminder time", WFInput=token(output(source)),
            WFReplaceTextFind=r"\}\s*$", WFReplaceTextReplace=',"remindAt":null}',
            WFReplaceTextRegularExpression=True, WFReplaceTextCaseSensitive=True)
        source = "Null reminder time"
        add("text.replace", "JSON line plain", WFInput=token(output(source)),
            WFReplaceTextFind=r"[\r\n]", WFReplaceTextReplace="",
            WFReplaceTextRegularExpression=True, WFReplaceTextCaseSensitive=True)
        # Each capture has its own immutable file. A desktop acknowledgement
        # cannot overwrite a simultaneous capture from this or another phone.
        add("documentpicker.save", "Save plain", WFInput=attachment(output("JSON line plain")),
            WFFileDestinationPath=token("TodoBall/captures/", output("Task ID"), ".json"),
            WFAskWhereToSave=False, WFSaveFileOverwrite=False)
        add("notification", "Saved plain", WFNotificationActionBody=labels["saved"])

    add("comment", "About", WFCommentActionText=labels["reminderIntro" if with_reminder else "intro"])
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
    # This also checks folder access before creating a system reminder. Both
    # folder parameters intentionally use Apple's default Shortcuts folder.
    add("file.createfolder", "Root folder", WFFilePath="TodoBall")
    add("file.createfolder", "Capture folder", WFFilePath="captures",
        WFFolder=attachment(output("Root folder")))
    save_capture()
    import_questions = []
    if with_reminder:
        add("gettext", "Reminder link", WFTextActionText=token("todoball://task/", output("Task ID")))
        add("ask", "Reminder time", WFAskActionPrompt=labels["when"], WFInputType="Date and Time")
        add("format.date", "Reminder time ISO", WFDate=token(output("Reminder time")),
            WFDateFormatStyle="ISO 8601", WFISO8601IncludeTime=True)
        import_questions.append({
            "ActionIndex": len(actions),
            "Category": "Parameter",
            "ParameterKey": "WFCalendarDescriptor",
            "Text": labels["setup"],
        })
        add("addnewreminder", "Apple reminder", WFCalendarItemTitle=token(output("Task text")),
            WFAlertEnabled="Alert", WFAlertCondition="At Time",
            WFAlertCustomTime=token(output("Reminder time")),
            WFURL=token(output("Reminder link")), WFCalendarItemNotes=token(output("Reminder link")))
        # A hard system error stops Shortcuts. The file receipt and the time
        # prompt above have already told the user the original is safe.
        confirmed = action_id("Apple returned reminder")
        add("conditional", "Check Apple result", WFInput=conditional_input(output("Apple reminder")),
            WFCondition=100, WFControlFlowMode=0, GroupingIdentifier=confirmed)
        add("dictionary", "Reminder receipt", WFItems={
            "Value": {"WFDictionaryFieldValueItems": [
                dictionary_field("id", output("Task ID")),
                dictionary_field("remindAt", output("Reminder time ISO")),
            ]}, "WFSerializationType": "WFDictionaryFieldValue",
        })
        add("detect.text", "Receipt JSON", WFInput=attachment(output("Reminder receipt")))
        add("documentpicker.save", "Save reminder receipt", WFInput=attachment(output("Receipt JSON")),
            WFFileDestinationPath=token("TodoBall/captures/", output("Task ID"), ".reminder.json"),
            WFAskWhereToSave=False, WFSaveFileOverwrite=False)
        add("notification", "Apple reminder set", WFNotificationActionBody=labels["reminderSaved"])
        add("conditional", "Missing Apple result", WFControlFlowMode=1, GroupingIdentifier=confirmed)
        add("notification", "Reminder unavailable", WFNotificationActionBody=labels["reminderMissing"])
        add("conditional", "End Apple result", WFControlFlowMode=2, GroupingIdentifier=confirmed)
    add("conditional", "Empty branch", WFControlFlowMode=1, GroupingIdentifier=nonempty)
    add("showresult", "Empty content", Text=labels["empty"])
    add("conditional", "End content check", WFControlFlowMode=2, GroupingIdentifier=nonempty)
    return {
        "WFWorkflowName": labels[variant],
        "WFWorkflowClientVersion": "4018.0.4",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowIcon": {"WFWorkflowIconStartColor": 3031607807, "WFWorkflowIconGlyphNumber": 59511},
        "WFWorkflowActions": actions,
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowHasShortcutInputVariables": False,
        "WFWorkflowTypes": [],
        "WFQuickActionSurfaces": [],
        "WFWorkflowImportQuestions": import_questions,
    }


def main() -> None:
    """Write reproducible unsigned product definitions, without signing or importing."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "mobile" / "shortcuts")
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for language in LABELS:
        for variant in VARIANTS:
            path = args.output_dir / f"TodoBall-{variant}-{language}.wflow"
            path.write_bytes(plistlib.dumps(build_workflow(language, variant), sort_keys=False))
            print(path)


if __name__ == "__main__":
    main()
