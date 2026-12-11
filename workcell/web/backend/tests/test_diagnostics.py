"""`GET /system/diagnostics`: the bundle support asks for downloads whatever the machine lacks."""

import io
import tarfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from anvil_web import diagnostics


def test_a_machine_without_the_tools_still_downloads_its_bundle_saying_what_was_missing(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A laptop or a Mac has no journalctl, ip or lsusb: each is a line in the bundle, never a failed download.
    monkeypatch.setattr(diagnostics, "COMMANDS", {"can.txt": ["anvil-no-such-tool", "link"]})
    reply = client.get("/api/v1/system/diagnostics")

    assert reply.status_code == 200
    assert reply.headers["content-disposition"].startswith('attachment; filename="anvil-diagnostics-')
    with tarfile.open(fileobj=io.BytesIO(reply.content), mode="r:gz") as archive:
        files = {member.name.split("/", 1)[1]: archive.extractfile(member).read().decode() for member in archive}
    assert files["can.txt"] == "not run: no anvil-no-such-tool on this machine\n"
    assert files["versions.txt"].startswith("anvil-web ")
    assert "web-app-recent.txt" in files


def test_the_bundle_carries_the_anvil_journals_newest_days_and_says_which_it_left_out(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The journal never leaves the box by itself, so a bundle without it sends support nothing of what the box and the
    # robot were doing; a bundle with every day of it would be months of lines.
    monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path))
    monkeypatch.setattr(diagnostics, "COMMANDS", {})
    journal = tmp_path / "anvil/journal"
    journal.mkdir(parents=True)
    for day in ["2026-11-28.jsonl.zst", "2026-11-29.jsonl.zst", "2026-11-30.jsonl.zst", "2026-12-01.jsonl"]:
        (journal / day).write_text(day)
    (journal / "system.lock").touch()
    _, data = diagnostics.bundle(recent=[])

    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        files = {member.name.split("/", 1)[1]: archive.extractfile(member).read().decode() for member in archive}
    days = {name: text for name, text in files.items() if name.startswith("anvil-journal/")}
    assert days == {
        "anvil-journal/2026-11-29.jsonl.zst": "2026-11-29.jsonl.zst",
        "anvil-journal/2026-11-30.jsonl.zst": "2026-11-30.jsonl.zst",
        "anvil-journal/2026-12-01.jsonl": "2026-12-01.jsonl",
    }
    assert files["anvil-journal.txt"].endswith("left out: 1 earlier day(s)\n")
