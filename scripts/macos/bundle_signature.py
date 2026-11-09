"""Read-only verification of the identity macOS derives from a packaged app."""

import re
import subprocess


def _run(arguments, purpose):
    result = subprocess.run(arguments, capture_output=True, text=True, timeout=60)
    output = result.stdout + result.stderr
    if result.returncode:
        raise SystemExit(f"{purpose} failed:\n{output.strip()}")
    return output


def verify_bundle_signature(app, executable, expected):
    """Check the whole resource seal and every executable slice, without running the app."""
    _run(["/usr/bin/codesign", "--verify", "--deep", "--strict", "--all-architectures", str(app)],
         "App signature verification")
    architectures = _run(["/usr/bin/lipo", "-archs", str(executable)], "Executable architecture check").split()
    if not architectures:
        raise SystemExit("Built app has no executable architectures")
    for architecture in architectures:
        details = _run(["/usr/bin/codesign", "--display", "--verbose=4", "--arch", architecture, str(app)],
                       f"Signature identity check ({architecture})")
        fields = dict(line.split("=", 1) for line in details.splitlines() if "=" in line)
        if fields.get("Identifier") != expected:
            raise SystemExit(f"Signed app identifier does not match {expected} ({architecture})")
        # Linker-generated signatures sign only the executable. They can have a
        # plausible identifier while leaving the app's identity and resources unbound.
        if not re.search(r"^Info\.plist entries=[1-9][0-9]*$", details, re.MULTILINE):
            raise SystemExit(f"App signature does not bind Info.plist ({architecture})")
        if not re.search(r"^Sealed Resources version=[0-9]+ ", details, re.MULTILINE):
            raise SystemExit(f"App signature does not seal bundle resources ({architecture})")
    return architectures
