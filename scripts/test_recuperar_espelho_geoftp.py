import hashlib
import json
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

import recuperar_espelho_geoftp as m


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        (root / "src/data/recortes").mkdir(parents=True)
        self.data = b"PK" + b"x" * 6000
        self.url = "https://geoftp.ibge.gov.br/source.ods"
        sha = hashlib.sha256(self.data).hexdigest()
        cat = root / "catalog.json"
        cat.write_text(json.dumps({"fontes":{"costeiro":{"url":self.url,"versao":"2021"}}}))
        (root / "src/data/recortes/costeiro.json").write_text(json.dumps({"fonte_url":self.url,"versao":"2021","sha256_fonte":sha}))
        for key, value in [("ROOT",root),("CATALOG",cat)]:
            p = patch.object(m,key,value)
            p.start()
            self.addCleanup(p.stop)

    def test_primary_valid(self):
        data, meta = m.recover("costeiro",fetch=lambda url:self.data)
        self.assertEqual(data,self.data)
        self.assertEqual(meta["origin"],"primary")

    def test_transport_fallback(self):
        def fetch(url):
            if url == self.url:
                raise urllib.error.URLError("offline")
            return self.data
        _, meta = m.recover("costeiro",fetch=fetch)
        self.assertEqual(meta["origin"],"mirror")
        self.assertEqual(len(meta["previous_failures"]),1)

    def test_corrupt_primary_never_falls_back(self):
        calls=[]
        def fetch(url):
            calls.append(url)
            return self.data+b"altered"
        with self.assertRaises(m.IntegrityError):
            m.recover("costeiro",fetch=fetch)
        self.assertEqual(calls,[self.url])

    def test_corrupt_mirror(self):
        with self.assertRaises(m.IntegrityError):
            m.recover("costeiro",mode="mirror",fetch=lambda url:b"PK"+b"z"*6000)

    def test_both_unavailable(self):
        def fetch(url):
            raise TimeoutError("offline")
        with self.assertRaisesRegex(RuntimeError,"BLOCKED_TRANSPORT"):
            m.recover("costeiro",fetch=fetch)

    def test_permanent_http_error(self):
        calls=[]
        def fetch(url):
            calls.append(url)
            raise urllib.error.HTTPError(url,404,"missing",{},None)
        with self.assertRaises(urllib.error.HTTPError):
            m.recover("costeiro",fetch=fetch)
        self.assertEqual(calls,[self.url])

    def test_transient_http_error(self):
        def fetch(url):
            if url == self.url:
                raise urllib.error.HTTPError(url,503,"unavailable",{},None)
            return self.data
        _,meta=m.recover("costeiro",fetch=fetch)
        self.assertEqual(meta["origin"],"mirror")

    def test_invalid_mode(self):
        with self.assertRaises(ValueError):
            m.recover("costeiro",mode="invalid")


if __name__ == "__main__":
    unittest.main()
