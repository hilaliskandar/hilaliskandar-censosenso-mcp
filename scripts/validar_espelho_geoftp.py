"""Validate an entire GeoFTP artifact before publishing a data-only release."""
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source, dest = map(Path, sys.argv[1:3])
run = json.loads(Path("source-run.json").read_text(encoding="utf-8"))
catalog = json.loads((root / "scripts/fontes_recortes_ibge.json").read_text(encoding="utf-8"))["fontes"]
dest.mkdir(parents=True, exist_ok=False)
records = []
for tema, entry in sorted(catalog.items()):
    if not entry.get("snapshot_pronto"):
        continue
    snapshot = json.loads((root / "src/data/recortes" / f"{tema}.json").read_text(encoding="utf-8"))
    meta = json.loads((source / f"{tema}.json").read_text(encoding="utf-8"))
    sha = snapshot["sha256_fonte"]
    ext = Path(entry["url"]).suffix
    filename = sha + ext
    assert meta["tema"] == tema
    assert meta["url"] == entry["url"] == snapshot["fonte_url"]
    assert meta["versao"] == entry["versao"] == snapshot["versao"]
    assert meta["sha256"] == sha and meta["arquivo"] == filename
    assert str(meta["run"]) == os.environ["SOURCE_RUN"]
    assert meta["commit"] == run["head_sha"]
    data = (source / filename).read_bytes()
    assert len(data) == meta["bytes"] and len(data) > 5000
    assert data[:2] == b"PK" and hashlib.sha256(data).hexdigest() == sha
    shutil.copyfile(source / filename, dest / filename)
    records.append(meta)
assert len(records) == 7 and len({m["arquivo"] for m in records}) == 6
(dest / "manifest.json").write_text(json.dumps({"schema": 1, "fontes": records}, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
print("Verified seven recortes and six distinct original files")
