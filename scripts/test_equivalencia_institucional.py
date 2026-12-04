"""Offline independent institutional equivalence gate for the 2022 semi-arid vintage."""
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / "validation/fontes-institucionais"
UF = {"21":"MA","22":"PI","23":"CE","24":"RN","25":"PB","26":"PE","27":"AL","28":"SE","29":"BA","31":"MG","32":"ES"}
TRANSITION_COUNTS = {"AL":4,"BA":4,"CE":4,"MG":8,"PB":10,"PE":5,"PI":1,"RN":7,"SE":7}


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def validated_codes(rows, field, expected, check_uf=False):
    if len(rows) != expected:
        raise ValueError(f"Expected {expected} rows, got {len(rows)}")
    codes = []
    for row in rows:
        code = row[field]
        if not isinstance(code, str) or not re.fullmatch(r"[0-9]{7}", code):
            raise ValueError(f"Invalid municipal code: {code!r}")
        if check_uf and UF.get(code[:2]) != row["uf"]:
            raise ValueError(f"UF mismatch: {code}, {row['uf']}")
        codes.append(code)
    if len(set(codes)) != len(codes):
        raise ValueError("Duplicate municipal codes")
    return set(codes)


class InstitutionalEquivalence(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.annex = load(EVIDENCE / "sudene-150-2021.json")
        cls.transition = load(EVIDENCE / "sudene-transicao-2022.json")
        cls.snapshot = load(ROOT / "src/data/recortes/semiarido.json")

    def test_source_identity_and_vintage(self):
        self.assertEqual(self.annex["ato"], "Resolução CONDEL/SUDENE 150/2021")
        self.assertTrue(self.annex["fonte_url"].startswith("https://www.gov.br/sudene/"))
        self.assertTrue(self.transition["fonte_url"].startswith("https://www.gov.br/sudene/"))
        self.assertEqual(self.transition["paginas_impressas"], [136,137])
        self.assertEqual(self.transition["referencia"], "2022-12-31")
        self.assertEqual(self.snapshot["tema"], "semiarido")
        self.assertEqual(self.snapshot["versao"], "2022")

    def test_annex_unique_and_valid(self):
        validated_codes(self.annex["registros"], "codigo", 1427, True)

    def test_transition_unique_and_valid(self):
        validated_codes(self.transition["registros"], "codigo", 50, True)
        from collections import Counter
        self.assertEqual(dict(Counter(r["uf"] for r in self.transition["registros"])), TRANSITION_COUNTS)

    def test_exact_union(self):
        a = validated_codes(self.annex["registros"], "codigo", 1427, True)
        b = validated_codes(self.transition["registros"], "codigo", 50, True)
        s = validated_codes(self.snapshot["registros"], "codigo_municipio", 1477)
        self.assertEqual(self.snapshot["total_registros"], 1477)
        self.assertFalse(a & b, f"Overlap: {sorted(a & b)}")
        self.assertEqual(a | b, s, f"Missing: {sorted((a|b)-s)}; extra: {sorted(s-(a|b))}")

    def test_reject_duplicate(self):
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            validated_codes([{"codigo":"2700102"},{"codigo":"2700102"}],"codigo",2)

    def test_reject_invalid_code(self):
        with self.assertRaisesRegex(ValueError, "Invalid municipal"):
            validated_codes([{"codigo":"27001"}],"codigo",1)

    def test_reject_uf_mismatch(self):
        with self.assertRaisesRegex(ValueError, "UF mismatch"):
            validated_codes([{"codigo":"2700102","uf":"BA"}],"codigo",1,True)


if __name__ == "__main__":
    unittest.main()
