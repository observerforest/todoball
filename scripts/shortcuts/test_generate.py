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


def variants():
    for language in LABELS:
        for variant in ("Capture", "Reminder"):
            yield language, variant


class CaptureShortcutContract(unittest.TestCase):
    def test_all_shortcuts_use_the_selected_gray_green_icon(self):
        for language, variant in variants():
            self.assertEqual(build_workflow(language, variant)["WFWorkflowIcon"]["WFWorkflowIconStartColor"], 3031607807)

    def test_plain_capture_has_no_reminders_access_or_extra_questions(self):
        for language in LABELS:
            workflow = build_workflow(language, "Capture")
            actions = workflow["WFWorkflowActions"]
            identifiers = [a["WFWorkflowActionIdentifier"] for a in actions]
            asks = [a["WFWorkflowActionParameters"]["WFInputType"] for a in actions
                    if a["WFWorkflowActionIdentifier"] == "is.workflow.actions.ask"]
            self.assertEqual(asks, ["Text"])
            self.assertEqual(workflow["WFWorkflowImportQuestions"], [])
            self.assertNotIn("is.workflow.actions.addnewreminder", identifiers)
            self.assertNotIn("is.workflow.actions.choosefrommenu", identifiers)
            self.assertNotIn(b"todoball://task/", plistlib.dumps(workflow))

    def test_reminder_asks_text_then_time_without_a_mode_menu(self):
        for language in LABELS:
            workflow = build_workflow(language, "Reminder")
            actions = workflow["WFWorkflowActions"]
            asks = [a["WFWorkflowActionParameters"]["WFInputType"] for a in actions
                    if a["WFWorkflowActionIdentifier"] == "is.workflow.actions.ask"]
            self.assertEqual(asks, ["Text", "Date and Time"])
            self.assertEqual(sum(a["WFWorkflowActionIdentifier"] == "is.workflow.actions.addnewreminder"
                                 for a in actions), 1)
            self.assertFalse(any(a["WFWorkflowActionIdentifier"] == "is.workflow.actions.choosefrommenu"
                                 for a in actions))

    def test_save_receipt_names_the_inbox_and_preserves_the_installed_shortcut_names(self):
        receipts = {"zh": "已存入 TodoBall 收件箱，等待 Mac 导入。",
                    "en": "Saved to the TodoBall inbox. Waiting for your Mac to import it."}
        names = {"zh": {"Capture": "TodoBall速记", "Reminder": "TodoBall速记提醒"},
                 "en": {"Capture": "TodoBall Capture", "Reminder": "TodoBall Reminder"}}
        for language, variant in variants():
            with self.subTest(language=language, variant=variant):
                workflow = build_workflow(language, variant)
                actions = workflow["WFWorkflowActions"]
                self.assertEqual(workflow["WFWorkflowName"], names[language][variant])
                save = next(i for i, action in enumerate(actions)
                            if action["WFWorkflowActionIdentifier"] == "is.workflow.actions.documentpicker.save")
                receipts_after_save = [action["WFWorkflowActionParameters"]["WFNotificationActionBody"]
                                       for action in actions[save + 1:]
                                       if action["WFWorkflowActionIdentifier"] == "is.workflow.actions.notification"]
                if variant == "Capture":
                    self.assertEqual(receipts_after_save, [receipts[language]])
                else:
                    self.assertTrue(receipts_after_save)

    def test_if_input_uses_the_condition_selector_instead_of_a_bare_attachment(self):
        for language, variant in variants():
            actions = build_workflow(language, variant)["WFWorkflowActions"]
            conditionals = [a["WFWorkflowActionParameters"] for a in actions
                            if a["WFWorkflowActionIdentifier"] == "is.workflow.actions.conditional"]
            start = next(p for p in conditionals if p["WFControlFlowMode"] == 0
                         and p.get("WFInput", {}).get("Variable", {}).get("Value", {}).get("OutputUUID") == action_id("Task text"))
            conditionals = [p for p in conditionals if p["GroupingIdentifier"] == start["GroupingIdentifier"]]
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
        for language, variant in variants():
            source = ROOT / "mobile" / "shortcuts" / f"TodoBall-{variant}-{language}.wflow"
            self.assertEqual(plistlib.loads(source.read_bytes()), build_workflow(language, variant))

    def test_date_fields_preserve_magic_variables_in_text_token_envelopes(self):
        # Date-field slots read text tokens even when they contain only one date
        # variable. Bare attachments leave the UI placeholder disconnected.
        bindings = [
            ("Capture time ISO", "WFDate", "Capture time"),
            ("Reminder time ISO", "WFDate", "Reminder time"),
            ("Apple reminder", "WFAlertCustomTime", "Reminder time"),
        ]
        for language in LABELS:
            actions = build_workflow(language, "Reminder")["WFWorkflowActions"]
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
        for language, variant in variants():
            seen = set()
            workflow = build_workflow(language, variant)
            for action in workflow["WFWorkflowActions"]:
                parameters = action["WFWorkflowActionParameters"]
                for node in walk(parameters):
                    if node.get("Type") == "ActionOutput":
                        self.assertIn(node["OutputUUID"], seen, node)
                self.assertNotIn(parameters["UUID"], seen)
                seen.add(parameters["UUID"])

    def test_phone_record_is_saved_before_apple_reminder_creation(self):
        for language in LABELS:
            actions = build_workflow(language, "Reminder")["WFWorkflowActions"]
            positions = {a["WFWorkflowActionParameters"]["UUID"]: i for i, a in enumerate(actions)}
            saves = [index for index, action in enumerate(actions)
                     if action["WFWorkflowActionIdentifier"] == "is.workflow.actions.documentpicker.save"]
            self.assertLess(saves[0], positions[action_id("Apple reminder")],
                            "save the capture before a denied or interrupted Apple action")
            reminder = actions[positions[action_id("Apple reminder")]]["WFWorkflowActionParameters"]
            self.assertEqual(reminder["WFURL"], reminder["WFCalendarItemNotes"])
            self.assertEqual(reminder["WFURL"]["Value"]["attachmentsByRange"]["{0, 1}"]["OutputUUID"], action_id("Reminder link"))
            self.assertEqual(reminder["WFAlertEnabled"], "Alert")
            self.assertEqual(reminder["WFAlertCondition"], "At Time")
            self.assertEqual(reminder["WFAlertCustomTime"]["Value"]["attachmentsByRange"]["{0, 1}"]["OutputUUID"], action_id("Reminder time"))

    def test_initial_capture_uses_native_json_encoding_and_a_unique_file_per_task(self):
        for language, variant in variants():
            with self.subTest(language=language, variant=variant):
                actions = build_workflow(language, variant)["WFWorkflowActions"]
                save = next(action for action in actions
                            if action["WFWorkflowActionIdentifier"] == "is.workflow.actions.documentpicker.save")
                before_save = {action["WFWorkflowActionIdentifier"]: action["WFWorkflowActionParameters"]
                               for action in actions[:actions.index(save)]}
                fields = before_save["is.workflow.actions.dictionary"]["WFItems"]["Value"]["WFDictionaryFieldValueItems"]
                fields = {field["WFKey"]["Value"]["string"]: field for field in fields}
                self.assertEqual(fields["kind"]["WFValue"]["Value"]["string"], "todoball.capture")
                self.assertEqual(fields["version"]["WFItemType"], 3)
                self.assertEqual(fields["appleReminder"]["WFItemType"], 4)
                self.assertFalse(fields["appleReminder"]["WFValue"]["Value"])
                id_token = fields["id"]["WFValue"]["Value"]["attachmentsByRange"]["{0, 1}"]
                self.assertEqual(id_token["OutputUUID"], action_id("Task ID"))
                self.assertIn("is.workflow.actions.detect.text", before_save)
                path = save["WFWorkflowActionParameters"]["WFFileDestinationPath"]["Value"]
                self.assertEqual(path["string"], "TodoBall/captures/\ufffc.json")
                self.assertEqual(path["attachmentsByRange"]["{18, 1}"]["OutputUUID"], id_token["OutputUUID"])
                self.assertFalse(save["WFWorkflowActionParameters"]["WFAskWhereToSave"])
                self.assertFalse(save["WFWorkflowActionParameters"]["WFSaveFileOverwrite"])

    def test_import_question_selects_the_reminder_list_without_private_identifiers(self):
        for language in LABELS:
            workflow = build_workflow(language, "Reminder")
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
