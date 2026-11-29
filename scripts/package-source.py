#!/usr/bin/env python3
"""Package reviewable source, excluding runtimes, fixtures and test captures."""
from pathlib import Path
import hashlib
import json
import zipfile

root = Path(__file__).resolve().parent.parent
version = json.loads((root / "package.json").read_text())["version"]
destination = root / "deliverables" / f"WASH-v{version}-source.zip"
destination.parent.mkdir(exist_ok=True)
excluded = {"target", "node_modules", "tools", "test-results", "deliverables", ".git", "__pycache__"}
files = []
for path in sorted(root.rglob("*")):
    relative = path.relative_to(root)
    if any(part in excluded for part in relative.parts):
        continue
    if relative.parts[:3] == ("packages", "tui", "dist"):
        continue
    if relative.as_posix() == "docs/WORK-STATE.md":
        continue
    if path.name.startswith("upstream-") and path.suffix == ".txt":
        continue
    if path.is_file() and not path.is_symlink():
        files.append(path)
with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
    for path in files:
        archive.write(path, f"WASH-v{version}/{path.relative_to(root)}")
with zipfile.ZipFile(destination) as archive:
    assert archive.testzip() is None
    assert len(archive.namelist()) == len(files)
digest = hashlib.sha256(destination.read_bytes()).hexdigest()
destination.with_suffix(".zip.sha256").write_text(f"{digest}  {destination.name}\n")
print(json.dumps({"path": str(destination), "files": len(files), "sha256": digest}))
