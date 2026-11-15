#!/usr/bin/env python3
"""Verify signed shortcut integrity and compare its payload to reviewed sources.

macOS only. Reads public signing certificates from the artifact, checks the AEA
signature with that public key, and compares the extracted workflow. This does
not import/run a shortcut, access contacts/reminders, or alter system trust.
"""

from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path
import plistlib
import struct
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[2]


def run(*command: str, data: bytes | None = None) -> bytes:
    """Run a bounded local verification command and return captured bytes."""
    return subprocess.run(command, input=data, check=True, capture_output=True, timeout=30).stdout


def verify(language: str, variant: str) -> dict:
    """Validate one signed artifact against its matching generated definition."""
    signed = ROOT / "src" / "phone" / "shortcuts" / f"TodoBall-{variant}-{language}.shortcut"
    source = ROOT / "mobile" / "shortcuts" / f"TodoBall-{variant}-{language}.wflow"
    blob = signed.read_bytes()
    if len(blob) < 12 or blob[:4] != b"AEA1":
        raise ValueError("Expected an Apple Encrypted Archive signature envelope")
    metadata_size = struct.unpack("<I", blob[8:12])[0]
    if metadata_size > len(blob) - 12:
        raise ValueError("Invalid envelope metadata size")
    metadata = plistlib.loads(blob[12:12 + metadata_size])
    if set(metadata) != {"SigningCertificateChain"}:
        raise ValueError("Unexpected signed metadata; review before distributing")
    certificate = metadata["SigningCertificateChain"][0]
    public_pem = run("openssl", "x509", "-inform", "DER", "-pubkey", "-noout", data=certificate)
    public_der = run("openssl", "pkey", "-pubin", "-outform", "DER", data=public_pem)
    # The Shortcuts signing envelope uses a P-256 uncompressed EC point.
    if len(public_der) != 91 or public_der[-65] != 4:
        raise ValueError("Unexpected signing public key format")
    key = "base64:" + base64.b64encode(public_der[-65:]).decode("ascii")
    archive = run("/usr/bin/aea", "decrypt", "-i", str(signed), "-sign-pub-value", key)
    entries = json.loads(run("/usr/bin/aa", "list", "-list-format", "json", data=archive))
    if len(entries) != 2 or {(entry["TYP"], entry["PAT"]) for entry in entries} != {
        ("D", ""), ("F", "Shortcut.wflow"),
    }:
        raise ValueError("Unexpected archive paths or entry types")
    with tempfile.TemporaryDirectory(prefix="todoball-shortcut-verify-") as temporary:
        run("/usr/bin/aa", "extract", "-d", temporary, data=archive)
        actual = plistlib.loads(Path(temporary, "Shortcut.wflow").read_bytes())
    expected = plistlib.loads(source.read_bytes())
    # Apple's sign command removes the display name (the import filename supplies
    # it) and records the current signer client version. All behavior must match.
    for document in (actual, expected):
        document.pop("WFWorkflowName", None)
        document.pop("WFWorkflowClientVersion", None)
    if actual != expected:
        raise ValueError("Signed shortcut behavior differs from the generated source")
    return {
        "file": signed.name,
        "bytes": len(blob),
        "sha256": hashlib.sha256(blob).hexdigest(),
        "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "signatureAndPayloadMatch": True,
    }


if __name__ == "__main__":
    for language in ("zh", "en"):
        for variant in ("Capture", "Reminder"):
            print(json.dumps(verify(language, variant)))
