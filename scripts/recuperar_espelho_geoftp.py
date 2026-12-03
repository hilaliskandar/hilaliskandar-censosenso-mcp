"""Recover a pinned IBGE source from GeoFTP or its verified public mirror."""
from __future__ import annotations

import hashlib
import json
import urllib.error
import urllib.request
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parents[1]
MIRROR = "https://github.com/hilaliskandar/hilaliskandar-censosenso-mcp/releases/download/ibge-fontes-ca52c2129f9d6767"
CATALOG = ROOT / "scripts/fontes_recortes_ibge.json"


class IntegrityError(RuntimeError):
    pass


def download(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "CensoSenso-source-audit/1.0"})
    with urllib.request.urlopen(req, timeout=60) as response:
        return response.read()


def recover(tema: str, *, mode: str = "auto", fetch: Callable[[str], bytes] = download) -> tuple[bytes, dict]:
    if mode not in {"auto", "mirror", "primary"}:
        raise ValueError("invalid recovery mode")
    entry = json.loads(CATALOG.read_text(encoding="utf-8"))["fontes"][tema]
    snap = json.loads((ROOT / "src/data/recortes" / f"{tema}.json").read_text(encoding="utf-8"))
    primary = entry["url"]
    expected = snap["sha256_fonte"]
    if snap["fonte_url"] != primary or snap["versao"] != entry["versao"]:
        raise IntegrityError("snapshot and manifest disagree")
    mirror = f"{MIRROR}/{expected}{Path(primary).suffix}"
    failures = []
    candidates = [("primary", primary), ("mirror", mirror)] if mode == "auto" else [(mode, primary if mode == "primary" else mirror)]
    for origin, url in candidates:
        try:
            data = fetch(url)
        except urllib.error.HTTPError as exc:
            if exc.code not in {429, 500, 502, 503, 504}:
                raise
            failures.append({"origin": origin, "error": f"HTTP {exc.code}"})
            continue
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            failures.append({"origin": origin, "error": type(exc).__name__})
            continue
        observed = hashlib.sha256(data).hexdigest()
        if observed != expected or len(data) <= 5000 or data[:2] != b"PK":
            raise IntegrityError(f"{tema}: {origin} bytes differ from pinned source ({observed})")
        return data, {"tema": tema, "versao": snap["versao"], "fonte_url": primary,
                      "retrieved_from": url, "origin": origin, "sha256": observed,
                      "bytes": len(data), "previous_failures": failures}
    raise RuntimeError(f"{tema}: BLOCKED_TRANSPORT {failures}")


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["primary", "mirror", "auto"], default="mirror")
    parser.add_argument("--simulate-primary-failure", action="store_true")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.simulate_primary_failure and args.mode != "auto":
        parser.error("simulation requires auto mode")
    def simulated(url: str) -> bytes:
        if args.simulate_primary_failure and url.startswith("https://geoftp.ibge.gov.br/"):
            raise urllib.error.URLError("simulated transport outage")
        return download(url)
    args.out.mkdir(parents=True, exist_ok=True)
    records = []
    for tema, entry in sorted(json.loads(CATALOG.read_text(encoding="utf-8"))["fontes"].items()):
        if not entry.get("snapshot_pronto"):
            continue
        data, meta = recover(tema, mode=args.mode, fetch=simulated)
        filename = meta["sha256"] + Path(meta["fonte_url"]).suffix
        (args.out / filename).write_bytes(data)
        records.append(meta)
        print(json.dumps(meta, ensure_ascii=False), flush=True)
    (args.out / "recovery.json").write_text(json.dumps(records, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
