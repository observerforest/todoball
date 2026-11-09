"""Exercise the package check with real universal binaries; never launch an app."""

import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


@unittest.skipUnless(sys.platform == "darwin", "codesign verification requires macOS")
class BundleSignatureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory(prefix="todoball-signature-tests-")
        cls.addClassCleanup(cls.temporary.cleanup)
        cls.root = Path(cls.temporary.name)
        source = cls.root / "fixture.c"
        source.write_text("int main(void) { return 0; }\n")
        cls.binary = cls.root / "fixture"
        subprocess.run(["/usr/bin/clang", "-arch", "arm64", "-arch", "x86_64",
                        "-mmacosx-version-min=11.0", str(source), "-o", str(cls.binary)], check=True)
        cls.checker = Path(__file__).resolve().parents[1] / "check-macos-bundle.py"

    def setUp(self):
        self.app = self.root / self._testMethodName / "Fixture.app"
        contents = self.app / "Contents"
        (contents / "MacOS").mkdir(parents=True)
        (contents / "Resources").mkdir()
        self.executable = contents / "MacOS" / "fixture"
        shutil.copy2(self.binary, self.executable)
        info = {"CFBundleIdentifier": "com.threavity.todoball", "CFBundleExecutable": "fixture",
                "CFBundlePackageType": "APPL", "NSRemindersUsageDescription": "Test fixture",
                "NSRemindersFullAccessUsageDescription": "Test fixture"}
        with (contents / "Info.plist").open("wb") as stream:
            plistlib.dump(info, stream)
        self.resource = contents / "Resources" / "test.txt"
        self.resource.write_text("Original resource\n")

    def sign(self, identifier="com.threavity.todoball"):
        subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", "--identifier", identifier,
                        str(self.app)], check=True, capture_output=True)

    def check(self, expected_error=None):
        result = subprocess.run([sys.executable, str(self.checker), str(self.app)],
                                capture_output=True, text=True)
        output = result.stdout + result.stderr
        if expected_error is None:
            self.assertEqual(result.returncode, 0, output)
            self.assertIn("arm64", output)
            self.assertIn("x86_64", output)
        else:
            self.assertNotEqual(result.returncode, 0, output)
            self.assertIn(expected_error, output)

    def test_valid_signed_app(self):
        self.sign()
        self.check()

    def test_linker_signature_is_not_an_app_signature(self):
        self.check("App signature verification failed")

    def test_mismatched_signed_identifier(self):
        self.sign("com.example.wrong-identity")
        self.check("Signed app identifier does not match")

    def test_mismatched_identifier_in_other_slice(self):
        self.sign()
        other_app = self.app.parent / "Other.app"
        shutil.copytree(self.app, other_app)
        subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", "--identifier",
                        "com.example.wrong-identity", str(other_app)], check=True, capture_output=True)
        thin = self.app.parent / "other-x86_64"
        subprocess.run(["/usr/bin/lipo", str(other_app / "Contents/MacOS/fixture"),
                        "-thin", "x86_64", "-output", str(thin)], check=True)
        combined = self.app.parent / "combined"
        subprocess.run(["/usr/bin/lipo", str(self.executable), "-replace", "x86_64", str(thin),
                        "-output", str(combined)], check=True)
        shutil.copy2(combined, self.executable)
        self.check("Signed app identifier does not match com.threavity.todoball (x86_64)")

    def test_tampered_resource(self):
        self.sign()
        self.resource.write_text("Changed after signing\n")
        self.check("App signature verification failed")

    def test_tampered_plist(self):
        self.sign()
        info_path = self.app / "Contents" / "Info.plist"
        with info_path.open("rb") as stream:
            info = plistlib.load(stream)
        info["CFBundleDisplayName"] = "Changed after signing"
        with info_path.open("wb") as stream:
            plistlib.dump(info, stream)
        self.check("App signature verification failed")


if __name__ == "__main__":
    unittest.main()
