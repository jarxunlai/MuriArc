import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import check_fixture_catalog as catalog
import check_release_readiness as readiness
import compatibility_matrix as matrix
import release_driver_common as driver
import release_fixture_producer as producer


class ReleaseJsonContracts(unittest.TestCase):
    def test_readers_reject_nested_duplicates_with_their_command_error(self):
        readers = [
            (catalog.load_json, catalog.CatalogError),
            (readiness.read_json, readiness.ReadinessError),
            (lambda p: driver.read_json(p, "input"), driver.DriverError),
            (lambda p: producer.load_json(p, "input"), producer.ProducerError),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "fixture.json"
            path.write_text('{"records": [{"value": 1, "value": 2}]}', encoding="utf-8")
            for read, error in readers:
                with self.subTest(error=error.__name__), self.assertRaisesRegex(error, "duplicate JSON key: value"):
                    read(path)

    def test_matrix_evidence_retains_original_utf8_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "report.json"
            raw = '{\r\n "label": "小鼠"\r\n}\r\n'.encode()
            path.write_bytes(raw)
            with patch.object(Path, "open", autospec=True, side_effect=Path.open) as opened:
                parsed, original = matrix._load_report(path)
                opened.assert_called_once()
            self.assertEqual(parsed, {"label": "小鼠"})
            self.assertEqual(original, raw)

    def test_bytes_encoding_policy_remains_specific_to_each_reader(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "report.json"
            path.write_bytes('{"value": 1}'.encode("utf-16"))
            with self.assertRaises(matrix.MatrixError):
                matrix._load_report(path)
            self.assertEqual(readiness.read_json(path)[0], {"value": 1})
