"""Contract checks for the user-importable phone capture workflow."""

import hashlib
import plistlib
import re
import unittest
import uuid

from generate import LABELS, ROOT, UUID_PATTERN, UUID_REPLACEMENT, action_id, build_workflow, token


def walk(value):
    if isinstance(value, dict):
        yield value
        for entry in value.values():
            yield from walk(entry)
    elif isinstance(value, list):
        for entry in value:
            yield from walk(entry)


class CaptureShortcutContract(unittest.TestCase):
    def test_success_uses_nonblocking_notifications_after_the_capture_is_saved(self):
        messages = {
            "zh": "已记下，Mac 上的 TodoBall 会自动导入。",
            "en": "Saved. TodoBall on your Mac will pick it up.",
        }
        for language, message in messages.items():
            workflow = build_workflow(language)
            actions = workflow["WFWorkflowActions"]
            by_id = {a["WFWorkflowActionParameters"]["UUID"]: a for a in actions}
            for suffix in ("plain", "reminder"):
                action = by_id[action_id("Saved " + suffix)]
                self.assertEqual(action["WFWorkflowActionIdentifier"], "is.workflow.actions.notification")
                parameters = action["WFWorkflowActionParameters"]
                self.assertEqual(parameters["WFNotificationActionBody"], message)
                self.assertNotIn("Text", parameters)
                self.assertGreater(actions.index(action), actions.index(by_id[action_id("Save " + suffix)]))
            self.assertEqual(workflow["WFWorkflowName"], "记入待办球" if language == "zh" else "TodoBall Capture")

    def test_if_input_uses_the_condition_selector_instead_of_a_bare_attachment(self):
        for language in LABELS:
            actions = build_workflow(language)["WFWorkflowActions"]
            conditionals = [a["WFWorkflowActionParameters"] for a in actions
                            if a["WFWorkflowActionIdentifier"] == "is.workflow.actions.conditional"]
            start, otherwise, end = conditionals
            self.assertEqual([p["WFControlFlowMode"] for p in conditionals], [0, 1, 2])
            self.assertEqual(len({p["GroupingIdentifier"] for p in conditionals}), 1)
            self.assertEqual(start["WFCondition"], 100)  # Has Any Value: no comparison operand.
            self.assertEqual(start["WFInput"]["Type"], "Variable")
            variable = start["WFInput"]["Variable"]
            self.assertEqual(variable["WFSerializationType"], "WFTextTokenAttachment")
            self.assertEqual(variable["Value"]["Type"], "ActionOutput")
            self.assertEqual(variable["Value"]["OutputUUID"], action_id("Task text"))
            for key in ["WFNumberValue", "WFConditionalActionString", "WFConditions"]:
                self.assertNotIn(key, start)
            for branch in [otherwise, end]:
                self.assertNotIn("WFInput", branch)
                self.assertNotIn("WFCondition", branch)

    def test_committed_sources_match_the_generator(self):
        for language in LABELS:
            source = ROOT / "mobile" / "shortcuts" / f"TodoBall-Capture-{language}.wflow"
            self.assertEqual(plistlib.loads(source.read_bytes()), build_workflow(language))

    def test_date_fields_preserve_magic_variables_in_text_token_envelopes(self):
        # Date-field slots read text tokens even when they contain only one date
        # variable. Bare attachments leave the UI placeholder disconnected.
        bindings = [
            ("Capture time ISO", "WFDate", "Capture time"),
            ("Reminder time ISO", "WFDate", "Reminder time"),
            ("Apple reminder", "WFAlertCustomTime", "Reminder time"),
        ]
        for language in LABELS:
            actions = build_workflow(language)["WFWorkflowActions"]
            parameters = {a["WFWorkflowActionParameters"]["UUID"]:
                          a["WFWorkflowActionParameters"] for a in actions}
            for action, key, source in bindings:
                with self.subTest(language=language, action=action, parameter=key):
                    field = parameters[action_id(action)][key]
                    self.assertEqual(field["WFSerializationType"], "WFTextTokenString")
                    self.assertEqual(field["Value"]["string"], "\ufffc")
                    references = field["Value"]["attachmentsByRange"]
                    self.assertEqual(set(references), {"{0, 1}"})
                    self.assertEqual(references["{0, 1}"]["Type"], "ActionOutput")
                    self.assertEqual(references["{0, 1}"]["OutputUUID"], action_id(source))
            for action in ["Capture time ISO", "Reminder time ISO"]:
                self.assertEqual(parameters[action_id(action)]["WFDateFormatStyle"], "ISO 8601")
                self.assertTrue(parameters[action_id(action)]["WFISO8601IncludeTime"])

    def test_every_magic_variable_refers_to_an_earlier_action(self):
        for language in LABELS:
            seen = set()
            workflow = build_workflow(language)
            for action in workflow["WFWorkflowActions"]:
                parameters = action["WFWorkflowActionParameters"]
                for node in walk(parameters):
                    if node.get("Type") == "ActionOutput":
                        self.assertIn(node["OutputUUID"], seen, node)
                self.assertNotIn(parameters["UUID"], seen)
                seen.add(parameters["UUID"])

    def test_phone_record_is_written_after_apple_reminder_creation(self):
        for language in LABELS:
            actions = build_workflow(language)["WFWorkflowActions"]
            positions = {a["WFWorkflowActionParameters"]["UUID"]: i for i, a in enumerate(actions)}
            self.assertLess(positions[action_id("Apple reminder")], positions[action_id("Record reminder")])
            self.assertLess(positions[action_id("Record reminder")], positions[action_id("Save reminder")])
            reminder = actions[positions[action_id("Apple reminder")]]["WFWorkflowActionParameters"]
            self.assertEqual(reminder["WFURL"], reminder["WFCalendarItemNotes"])
            self.assertEqual(reminder["WFURL"]["Value"]["attachmentsByRange"]["{0, 1}"]["OutputUUID"], action_id("Reminder link"))
            self.assertEqual(reminder["WFAlertEnabled"], "Alert")
            self.assertEqual(reminder["WFAlertCondition"], "At Time")
            self.assertEqual(reminder["WFAlertCustomTime"]["Value"]["attachmentsByRange"]["{0, 1}"]["OutputUUID"], action_id("Reminder time"))

    def test_payload_uses_native_json_encoding_and_a_unique_file_per_record(self):
        actions = build_workflow("zh")["WFWorkflowActions"]
        by_id = {a["WFWorkflowActionParameters"]["UUID"]: a for a in actions}
        for suffix, reminder in [("plain", False), ("reminder", True)]:
            record = by_id[action_id("Record " + suffix)]
            fields = record["WFWorkflowActionParameters"]["WFItems"]["Value"]["WFDictionaryFieldValueItems"]
            fields = {field["WFKey"]["Value"]["string"]: field for field in fields}
            self.assertEqual(fields["kind"]["WFValue"]["Value"]["string"], "todoball.capture")
            self.assertEqual(fields["version"]["WFItemType"], 3)
            self.assertEqual(fields["appleReminder"]["WFItemType"], 4)
            self.assertEqual(fields["appleReminder"]["WFValue"]["Value"], reminder)
            self.assertEqual(fields["id"]["WFValue"]["Value"]["attachmentsByRange"]["{0, 1}"]["OutputUUID"], action_id("Task ID"))
            self.assertEqual(by_id[action_id("JSON " + suffix)]["WFWorkflowActionIdentifier"], "is.workflow.actions.detect.text")
            save = by_id[action_id("Save " + suffix)]["WFWorkflowActionParameters"]
            self.assertEqual(by_id[action_id("Save " + suffix)]["WFWorkflowActionIdentifier"], "is.workflow.actions.documentpicker.save")
            self.assertEqual(save["WFFileDestinationPath"]["Value"]["string"], "TodoBall/captures/\ufffc.json")
            self.assertEqual(save["WFFileDestinationPath"]["Value"]["attachmentsByRange"]["{18, 1}"]["OutputUUID"], action_id("Task ID"))
            self.assertFalse(save["WFAskWhereToSave"])
            self.assertFalse(save["WFSaveFileOverwrite"])
        replacement = by_id[action_id("Null reminder time")]["WFWorkflowActionParameters"]
        self.assertEqual(replacement["WFReplaceTextReplace"], ',"remindAt":null}')

    def test_import_question_selects_the_reminder_list_without_private_identifiers(self):
        for language in LABELS:
            workflow = build_workflow(language)
            question, = workflow["WFWorkflowImportQuestions"]
            target = workflow["WFWorkflowActions"][question["ActionIndex"]]
            self.assertEqual(target["WFWorkflowActionIdentifier"], "is.workflow.actions.addnewreminder")
            self.assertEqual(question["ParameterKey"], "WFCalendarDescriptor")
            self.assertNotIn("WFCalendarDescriptor", target["WFWorkflowActionParameters"])
            encoded = plistlib.dumps(workflow)
            self.assertEqual(plistlib.loads(encoded), workflow)
            for forbidden in [b"/Users/", b"x-apple-reminderkit", b"BookmarkData", b"icloud.com/shortcuts/"]:
                self.assertNotIn(forbidden, encoded)
            identifiers = {a["WFWorkflowActionIdentifier"] for a in workflow["WFWorkflowActions"]}
            self.assertFalse(any("url.open" in i or "downloadurl" in i or "script" in i for i in identifiers))
            self.assertNotIn("is.workflow.actions.file.append", identifiers)

    def test_generated_task_identifier_is_distinct_from_build_identifiers(self):
        pattern = re.compile(UUID_PATTERN)
        # ICU and Python use different capture-substitution syntax.
        replacement = re.sub(r"\$(\d)", r"\\g<\1>", UUID_REPLACEMENT)
        identifiers = set()
        for index in range(100):
            digest = hashlib.sha256(f"2026-11-08T15:00:00+08:00|{index}|7|21|88".encode()).hexdigest()
            identifier = pattern.sub(replacement, digest)
            self.assertEqual(uuid.UUID(identifier).version, 4)
            self.assertNotEqual(identifier.upper(), action_id("Task ID"))
            identifiers.add(identifier)
        self.assertEqual(len(identifiers), 100)

    def test_attachment_offsets_use_utf16_for_emoji_and_chinese(self):
        value = token("📌 提醒 ", {"Type": "Variable", "VariableName": "Title"})["Value"]
        self.assertEqual(set(value["attachmentsByRange"]), {"{6, 1}"})


if __name__ == "__main__":
    unittest.main()
