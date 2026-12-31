"""Offline tests for scripts/fetch_prices.py (no network): python -m unittest discover -s tests/python"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import fetch_prices as fp  # noqa: E402


def frame(dates, closes, volumes=None):
    idx = pd.to_datetime(dates)
    return pd.DataFrame({"Close": closes, "Volume": volumes if volumes is not None else [100] * len(dates)}, index=idx)


CAL = [d.strftime("%Y-%m-%d") for d in pd.bdate_range("2024-01-01", periods=60)]


class FetchPricesTest(unittest.TestCase):
    def test_symbol_lists_are_valid_and_nifty50_is_part_of_nifty200(self):
        syms = fp.read_symbols()
        self.assertEqual(len(syms), 200)
        fifty = fp.read_symbols(fp.NIFTY50_FILE)
        self.assertEqual(len(fifty), 50)
        self.assertEqual(set(fifty) - set(syms), set())
        self.assertIn("M&M", syms)
        self.assertIn("BAJAJ-AUTO", syms)

    def test_failure_limits(self):
        fifty = {f"N{i}" for i in range(50)}
        self.assertIsNone(fp.too_many_failures({f"M{i}" for i in range(20)}, fifty))
        self.assertIn("21 symbols", fp.too_many_failures({f"M{i}" for i in range(21)}, fifty))
        self.assertIsNone(fp.too_many_failures({f"N{i}" for i in range(5)}, fifty))
        self.assertIn("6 NIFTY 50", fp.too_many_failures({f"N{i}" for i in range(6)}, fifty))

    def test_collect_batches_and_retries_missing_or_empty_symbols_once(self):
        calls = []

        def fetch(batch):
            calls.append(list(batch))
            first = len(calls) <= 3
            out = {s: frame(["2024-01-01"], [1.0]) for s in batch if s != "S7" or not first}
            if "S8" in out and first:
                out["S8"] = frame(["2024-01-01"], [float("nan")])
            out.pop("S9", None)
            return out

        got = fp.collect([f"S{i}" for i in range(120)], fetch)
        self.assertEqual([len(c) for c in calls], [50, 50, 20, 3])
        self.assertEqual(calls[3], ["S7", "S8", "S9"])
        self.assertEqual(len(got), 119)

    def test_rejects_bad_symbol_lines(self):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "s.txt"
            p.write_text("# c\nRELIANCE\nBAD SYMBOL\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                fp.read_symbols(p)

    def test_file_names_are_url_safe(self):
        self.assertEqual(fp.file_name("M&M"), "M_M.json")
        self.assertEqual(fp.file_name("BAJAJ-AUTO"), "BAJAJ-AUTO.json")

    def test_tickers(self):
        self.assertEqual(fp.yahoo_ticker("TCS"), "TCS.NS")
        self.assertEqual(fp.yahoo_ticker("NIFTY50"), "^NSEI")

    def test_frame_to_series_drops_nan_bars_and_duplicates(self):
        f = frame(["2024-01-02", "2024-01-01", "2024-01-03", "2024-01-03"], [101.123456, 100.0, float("nan"), 5.0], [5, 4, 3, float("nan")])
        s = fp.frame_to_series("X", f)
        self.assertEqual(s.dates, ["2024-01-01", "2024-01-02", "2024-01-03"])
        self.assertEqual(s.close, [100.0, 101.1235, 5.0])
        self.assertEqual(s.volume, [4, 5, 0])

    def test_validate_accepts_clean_series(self):
        s = fp.Series("X", CAL, [100.0] * len(CAL), [1] * len(CAL))
        self.assertEqual(fp.validate(s, CAL), [])

    def test_validate_flags_non_positive_prices_and_negative_volume(self):
        s = fp.Series("X", CAL[:3], [1.0, 0.0, 2.0], [1, 1, 1])
        self.assertTrue(any("non-positive" in p for p in fp.validate(s, None)))
        s = fp.Series("X", CAL[:3], [1.0, 1.0, 2.0], [1, -1, 1])
        self.assertTrue(any("negative volume" in p for p in fp.validate(s, None)))
        self.assertEqual(fp.validate(fp.Series("X", [], [], []), None), ["no data"])

    def test_validate_flags_gaps_over_10_trading_days(self):
        dates = CAL[:5] + CAL[16:]  # 11-day gap
        s = fp.Series("X", dates, [1.0] * len(dates), [1] * len(dates))
        self.assertTrue(any("gap of 11" in p for p in fp.validate(s, CAL)))
        ok = CAL[:5] + CAL[15:]  # exactly 10
        self.assertEqual(fp.validate(fp.Series("X", ok, [1.0] * len(ok), [1] * len(ok)), CAL), [])

    def test_validate_flags_stale_series_and_unsorted_dates(self):
        s = fp.Series("X", CAL[:40], [1.0] * 40, [1] * 40)
        self.assertTrue(any("stops" in p for p in fp.validate(s, CAL)))
        s = fp.Series("X", ["2024-01-02", "2024-01-01"], [1.0, 1.0], [1, 1])
        self.assertTrue(any("not increasing" in p for p in fp.validate(s, None)))

    def test_write_outputs_replaces_stale_files_and_writes_manifest(self):
        with tempfile.TemporaryDirectory() as t:
            out = Path(t) / "prices"
            out.mkdir()
            (out / "SYMA.json").write_text("{}", encoding="utf-8")  # old synthetic file
            idx = fp.Series("NIFTY50", CAL[:3], [1.0, 2.0, 3.0], [0, 0, 0])
            tcs = fp.Series("TCS", CAL[:3], [10.0, 11.0, 12.0], [5, 6, 7])
            mm = fp.Series("M&M", CAL[:3], [10.0, 11.0, 12.0], [5, 6, 7])
            m = fp.write_outputs(out, idx, [tcs, mm])
            self.assertEqual(sorted(p.name for p in out.iterdir()), ["M_M.json", "NIFTY50.json", "TCS.json", "manifest.json"])
            self.assertEqual(m["symbols"], ["M&M", "TCS"])
            self.assertEqual(json.loads((out / "M_M.json").read_text(encoding="utf-8"))["symbol"], "M&M")
            self.assertEqual(m["source"], "yfinance")
            data = json.loads((out / "TCS.json").read_text(encoding="utf-8"))
            self.assertEqual(set(data), {"symbol", "dates", "close", "volume"})
            self.assertEqual(json.loads((out / "manifest.json").read_text(encoding="utf-8"))["start"], CAL[0])


if __name__ == "__main__":
    unittest.main()
