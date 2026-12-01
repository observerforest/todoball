"""Phone-side outcomes of the signed-source workflow with fault-injected system actions."""

import json
import plistlib
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from generate import ROOT
from workflow_fixture import WorkflowRun


class PhoneCaptureOutcomes(unittest.TestCase):
    REMINDER_CONFIRMED = {"zh": "原文已保存，Apple 提醒已设好。",
                          "en": "Your text is saved and your Apple reminder is set."}
    TEXT = '计划\n\n"line two" \\ 📌' + "长" * 23000

    def run_shortcut(self, language, variant, text=None, fail_at=None):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        source = ROOT / "mobile" / "shortcuts" / f"TodoBall-{variant}-{language}.wflow"
        actions = plistlib.loads(source.read_bytes())["WFWorkflowActions"]
        return WorkflowRun(Path(directory.name).resolve(), self.TEXT if text is None else text, fail_at).run(actions)

    def saved_capture(self, run):
        files = sorted((run.root / "TodoBall" / "captures").glob("*.json"))
        self.assertTrue(files, "original must already be in the phone inbox")
        # A separate success receipt may contain only reminder metadata.
        captures = [json.loads(file.read_text(encoding="utf8")) for file in files]
        bodies = [capture for capture in captures if "text" in capture]
        self.assertEqual(len(bodies), 1, "save just one copy of the task body")
        self.assertTrue(bodies[0]["text"] == run.text, "preserve every character and paragraph")
        self.assertTrue((files[0].parent / f'{bodies[0]["id"]}.json').is_file())
        return bodies[0]

    def receipts(self, run):
        return list((run.root / "TodoBall" / "captures").glob("*.reminder.json"))

    def assert_saved_notice(self, run, language):
        messages = run.messages + run.date_prompts
        self.assertTrue(any(("收件箱" in message or "原文已" in message) if language == "zh"
                            else ("inbox" in message.lower() or "saved" in message.lower())
                            for message in messages), "report that the original was saved to the inbox")
        self.assertFalse(any("自动导入" in message or "will pick it up" in message for message in run.messages))

    def test_plain_capture_saves_large_multiline_input_and_reports_only_the_inbox_write(self):
        for language in ("zh", "en"):
            with self.subTest(language=language):
                run = self.run_shortcut(language, "Capture")
                record = self.saved_capture(run)
                self.assertFalse(record["appleReminder"])
                self.assertIsNone(record["remindAt"])
                self.assertEqual(self.receipts(run), [])
                self.assertEqual(len(run.reminders), 0)
                self.assert_saved_notice(run, language)

    def test_unmodified_text_is_saved_with_internal_and_surrounding_whitespace(self):
        for variant in ("Capture", "Reminder"):
            with self.subTest(variant=variant):
                run = self.run_shortcut("zh", variant, text="  第一段\n\n第二段\t内容  ")
                self.saved_capture(run)

    def test_cancelled_time_or_failed_apple_action_retains_an_ordinary_capture(self):
        for language in ("zh", "en"):
            for stop in ("cancel date", "addnewreminder", "no reminder returned"):
                with self.subTest(language=language, stop=stop):
                    run = self.run_shortcut(language, "Reminder", fail_at=stop)
                    if stop != "no reminder returned":
                        self.assertEqual(run.stopped, stop)
                    self.assertEqual(self.receipts(run), [])
                    record = self.saved_capture(run)
                    self.assertFalse(record["appleReminder"], "an incomplete Apple action never owns the alarm")
                    self.assertIsNone(record["remindAt"])
                    self.assertEqual(len(run.reminders), 0)
                    self.assert_saved_notice(run, language)
                    self.assertNotIn(self.REMINDER_CONFIRMED[language], run.messages)
                    if stop == "no reminder returned":
                        missing = ("原文已保存，Apple 没有返回已建好的提醒。" if language == "zh"
                                   else "Your text is saved. Apple did not return a created reminder.")
                        self.assertIn(missing, run.messages)
                    prompt, = run.date_prompts
                    if language == "zh":
                        self.assertIn("取消", prompt)
                        self.assertIn("失败", prompt)
                    else:
                        self.assertIn("cancel", prompt.lower())
                        self.assertIn("fail", prompt.lower())

    def test_failed_save_never_creates_an_apple_reminder_or_reports_success(self):
        for language in ("zh", "en"):
            for variant in ("Capture", "Reminder"):
                with self.subTest(language=language, variant=variant):
                    run = self.run_shortcut(language, variant, fail_at="documentpicker.save")
                    self.assertEqual(run.stopped, "documentpicker.save")
                    self.assertEqual(run.writes, [])
                    self.assertEqual(len(run.reminders), 0)
                    self.assertEqual(run.messages, [])

    def test_receipt_write_failure_keeps_the_original_and_never_claims_desktop_sync(self):
        for language in ("zh", "en"):
            with self.subTest(language=language):
                run = self.run_shortcut(language, "Reminder", fail_at="receipt write")
                self.assertEqual(run.stopped, "receipt write")
                record = self.saved_capture(run)
                self.assertFalse(record["appleReminder"])
                self.assertEqual(self.receipts(run), [])
                self.assertEqual(len(run.reminders), 1)
                self.assertIn("todoball://task/" + record["id"], run.reminders[0].values())
                self.assert_saved_notice(run, language)
                self.assertFalse(any("同步成功" in notice or "synced" in notice.lower() for notice in run.messages))

    def test_successful_apple_reminder_uses_the_saved_task_id(self):
        for language in ("zh", "en"):
            with self.subTest(language=language):
                run = self.run_shortcut(language, "Reminder")
                record = self.saved_capture(run)
                self.assertEqual(len(run.reminders), 1)
                reminder = run.reminders[0]
                self.assertEqual(reminder["WFURL"], "todoball://task/" + record["id"])
                self.assertEqual(reminder["WFCalendarItemNotes"], reminder["WFURL"])
                self.assertEqual(reminder["WFAlertCustomTime"], run.remind_at)
                receipts = self.receipts(run)
                self.assertEqual(len(receipts), 1, "persist an Apple-success receipt after creation")
                receipt = receipts[0]
                self.assertEqual(receipt.name, f'{record["id"]}.reminder.json')
                self.assertEqual(json.loads(receipt.read_text(encoding="utf8")),
                                 {"id": record["id"], "remindAt": run.remind_at})
                self.assertEqual(len(run.writes), 2)
                self.assertIn(self.REMINDER_CONFIRMED[language], run.messages)
                self.assert_saved_notice(run, language)
