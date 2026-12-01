"""Execute the supported Shortcut actions with a disposable filesystem and fake Apple services."""

import hashlib
import json
from pathlib import Path
import re


class WorkflowRun:
    """Interpret actions in order; an injected OS failure stops the workflow immediately."""

    def __init__(self, root, text, fail_at=None):
        self.root = Path(root)
        self.text = text
        self.fail_at = fail_at
        self.stopped = None
        self.values = {}
        self.writes = []
        self.messages = []
        self.date_prompts = []
        self.reminders = []
        self.nonce = 0
        self.created_at = "2026-12-01T09:00:00+08:00"
        self.remind_at = "2026-12-02T10:00:00+08:00"

    def value(self, parameter):
        if isinstance(parameter, str):
            return parameter
        value = parameter["Value"]
        if parameter["WFSerializationType"] == "WFTextTokenAttachment":
            return self.values[value["OutputUUID"]]
        assert parameter["WFSerializationType"] == "WFTextTokenString"
        template = value["string"]

        def substitute(match):
            offset = len(template[:match.start()].encode("utf-16-le")) // 2
            reference = value["attachmentsByRange"][f"{{{offset}, 1}}"]
            return str(self.values[reference["OutputUUID"]])

        return re.sub("\ufffc", substitute, template)

    def run(self, actions):
        # Each If may contain nested actions in its then/otherwise branch.
        branches = []
        for action in actions:
            name = action["WFWorkflowActionIdentifier"].removeprefix("is.workflow.actions.")
            params = action["WFWorkflowActionParameters"]
            if name == "conditional":
                mode = params["WFControlFlowMode"]
                if mode == 0:
                    assert params["WFCondition"] == 100  # Has Any Value
                    branches.append(all(branches) and bool(self.value(params["WFInput"]["Variable"])))
                elif mode == 1:
                    branches[-1] = not branches[-1]
                else:
                    assert mode == 2
                    branches.pop()
                continue
            if not all(branches):
                continue
            if name == "ask" and params["WFInputType"] == "Date and Time":
                self.date_prompts.append(self.value(params["WFAskActionPrompt"]))
                if self.fail_at == "cancel date":
                    self.stopped = "cancel date"
                    return self
            if (name == "documentpicker.save" and self.fail_at == "receipt write"
                    and self.value(params["WFFileDestinationPath"]).endswith(".reminder.json")):
                self.stopped = "receipt write"
                return self
            if self.fail_at == name:
                self.stopped = name
                return self
            if name == "addnewreminder" and self.fail_at == "no reminder returned":
                self.values[params["UUID"]] = None
                continue
            self.values[params["UUID"]] = self.execute(name, params)
        return self

    def execute(self, name, p):
        if name == "comment":
            return
        if name == "ask":
            return {"Text": self.text, "Date and Time": self.remind_at}[p["WFInputType"]]
        if name == "text.trimwhitespace":
            return self.value(p["WFInput"]).strip()
        if name == "date":
            return self.created_at
        if name == "format.date":
            return self.value(p["WFDate"])
        if name == "number.random":
            self.nonce += 1
            return self.nonce
        if name == "gettext":
            return self.value(p["WFTextActionText"])
        if name == "hash":
            return hashlib.sha256(self.value(p["WFInput"]).encode()).hexdigest()
        if name == "text.replace":
            replacement = re.sub(r"\$(\d+)", r"\\g<\1>", p["WFReplaceTextReplace"])
            return re.sub(p["WFReplaceTextFind"], replacement, self.value(p["WFInput"]))
        if name == "file.createfolder":
            parent = self.value(p["WFFolder"]) if "WFFolder" in p else self.root
            folder = parent / p["WFFilePath"]
            assert self.root in folder.resolve().parents
            folder.mkdir(exist_ok=True)
            return folder
        if name == "dictionary":
            result = {}
            for field in p["WFItems"]["Value"]["WFDictionaryFieldValueItems"]:
                kind = field["WFItemType"]
                if kind == 4:
                    value = field["WFValue"]["Value"]
                elif kind == 3:
                    value = int(self.value(field["WFValue"]))
                else:
                    assert kind == 0
                    value = self.value(field["WFValue"])
                result[self.value(field["WFKey"])] = value
            return result
        if name == "detect.text":
            return json.dumps(self.value(p["WFInput"]), ensure_ascii=False)
        if name == "documentpicker.save":
            path = self.root / self.value(p["WFFileDestinationPath"])
            assert self.root in path.resolve().parents
            with path.open("w" if p["WFSaveFileOverwrite"] else "x", encoding="utf8") as file:
                file.write(self.value(p["WFInput"]))
            self.writes.append(path)
            return path
        if name == "addnewreminder":
            reminder = {key: self.value(p[key]) for key in (
                "WFCalendarItemTitle", "WFAlertCustomTime", "WFURL", "WFCalendarItemNotes")}
            self.reminders.append(reminder)
            return reminder
        if name == "notification":
            self.messages.append(self.value(p["WFNotificationActionBody"]))
            return
        if name == "showresult":
            self.messages.append(self.value(p["Text"]))
            return
        raise AssertionError(f"Unsupported Shortcut action: {name}")
