#!/usr/bin/env python3
"""Download split/dividend-adjusted daily close + volume for NIFTY 200 stocks and the
NIFTY 50 index from Yahoo Finance (yfinance), validate them, and write compact JSON:

    public/data/prices/<SYMBOL>.json   {"symbol", "dates", "close", "volume"}
    public/data/prices/manifest.json   {"version", "source", "index", "symbols", "start", "end", "lastUpdated"}

Validation (nothing is written unless it passes):
  * the index series must be clean (it is the trading calendar);
  * per symbol: no non-positive / non-finite closes, no negative volume,
    no gap larger than MAX_GAP_TRADING_DAYS index trading days between consecutive bars;
  * symbols that fail are dropped and reported; the run fails if the index fails, if more
    than MAX_FAILED_SYMBOLS fail, or if more than MAX_FAILED_NIFTY50 of the NIFTY 50 fail.

Usage:  python scripts/fetch_prices.py [--start 2015-01-01] [--out public/data/prices]
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SYMBOLS_FILE = Path(__file__).resolve().parent / "nifty200_symbols.txt"
NIFTY50_FILE = Path(__file__).resolve().parent / "nifty50_symbols.txt"
INDEX_SYMBOL = "NIFTY50"
INDEX_TICKER = "^NSEI"
MAX_GAP_TRADING_DAYS = 10
MAX_FAILED_SYMBOLS = 20
MAX_FAILED_NIFTY50 = 5
BATCH_SIZE = 50
SYMBOL_OK = re.compile(r"^[A-Z0-9&-]{1,20}$")  # single character class, no nested quantifiers


@dataclass
class Series:
    symbol: str
    dates: list[str]
    close: list[float]
    volume: list[int]


def read_symbols(path: Path = SYMBOLS_FILE) -> list[str]:
    out: list[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip().upper()
        if not s or s.startswith("#"):
            continue
        if not SYMBOL_OK.match(s):
            raise ValueError(f"invalid symbol in {path.name}: {s!r}")
        if s not in out:
            out.append(s)
    return out


def file_name(symbol: str) -> str:
    """'&' (M&M) is not URL-safe on static hosts; '_' never appears in NSE symbols, so the mapping is one-to-one."""
    return symbol.replace("&", "_") + ".json"


def yahoo_ticker(symbol: str) -> str:
    return INDEX_TICKER if symbol == INDEX_SYMBOL else f"{symbol}.NS"


def frame_to_series(symbol: str, frame) -> Series:
    """Convert a yfinance OHLCV DataFrame (auto_adjust=True) into a clean Series."""
    dates: list[str] = []
    close: list[float] = []
    volume: list[int] = []
    seen: set[str] = set()
    for ts, row in frame.sort_index().iterrows():
        c = row.get("Close")
        if c is None or (isinstance(c, float) and math.isnan(c)):
            continue  # holiday / missing bar
        d = ts.strftime("%Y-%m-%d")
        if d in seen:
            continue
        seen.add(d)
        v = row.get("Volume")
        v = 0 if v is None or (isinstance(v, float) and math.isnan(v)) else int(v)
        dates.append(d)
        close.append(round(float(c), 4))
        volume.append(v)
    return Series(symbol, dates, close, volume)


def validate(series: Series, calendar: list[str] | None) -> list[str]:
    """Return a list of problems (empty = valid)."""
    problems: list[str] = []
    n = len(series.dates)
    if n == 0:
        return ["no data"]
    if not (len(series.close) == len(series.volume) == n):
        problems.append("length mismatch")
    for i in range(1, n):
        if series.dates[i] <= series.dates[i - 1]:
            problems.append(f"dates not increasing at {series.dates[i]}")
            break
    for d, c in zip(series.dates, series.close):
        if not math.isfinite(c) or c <= 0:
            problems.append(f"non-positive close {c} on {d}")
            break
    for d, v in zip(series.dates, series.volume):
        if v < 0:
            problems.append(f"negative volume on {d}")
            break
    if calendar:
        pos = {d: i for i, d in enumerate(calendar)}
        prev = None
        for d in series.dates:
            i = pos.get(d)
            if i is None:
                continue  # bar on a day the index did not trade; ignore for gap purposes
            missing = 0 if prev is None else i - prev - 1  # index trading days with no bar
            if missing > MAX_GAP_TRADING_DAYS:
                problems.append(f"gap of {missing} trading days before {d}")
                break
            prev = i
        last = pos.get(series.dates[-1])
        if last is not None and len(calendar) - 1 - last > MAX_GAP_TRADING_DAYS:
            problems.append(f"data stops at {series.dates[-1]}")
    return problems


def payload(series: Series) -> dict:
    return {"symbol": series.symbol, "dates": series.dates, "close": series.close, "volume": series.volume}


def write_outputs(out_dir: Path, index: Series, stocks: list[Series], source: str = "yfinance") -> dict:
    """Atomically replace the price directory contents (stale files, e.g. synthetic ones, are removed)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    all_series = [index, *stocks]
    manifest = {
        "version": 1,
        "source": source,
        "index": INDEX_SYMBOL,
        "symbols": sorted(s.symbol for s in stocks),
        "start": index.dates[0],
        "end": index.dates[-1],
        "lastUpdated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    keep = {file_name(s.symbol) for s in all_series} | {"manifest.json"}
    with tempfile.TemporaryDirectory(dir=out_dir.parent) as tmp:
        tmp_dir = Path(tmp)
        for s in all_series:
            (tmp_dir / file_name(s.symbol)).write_text(json.dumps(payload(s), separators=(",", ":")), encoding="utf-8")
        (tmp_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        for f in out_dir.glob("*.json"):
            if f.name not in keep:
                f.unlink()
        for f in tmp_dir.iterdir():
            os.replace(f, out_dir / f.name)
    return manifest


def too_many_failures(failed: set[str], nifty50: set[str]) -> str | None:
    """Reason to abort the run, or None. A few bad symbols are normal; many mean the download itself went wrong."""
    if len(failed) > MAX_FAILED_SYMBOLS:
        return f"{len(failed)} symbols failed validation (max {MAX_FAILED_SYMBOLS})"
    big = len(failed & nifty50)
    if big > MAX_FAILED_NIFTY50:
        return f"{big} NIFTY 50 symbols failed validation (max {MAX_FAILED_NIFTY50})"
    return None


def collect(symbols: list[str], fetch: Callable[[list[str]], dict[str, object]]) -> dict[str, object]:
    """Fetch in batches, then ask once more for whatever came back missing or empty."""
    frames: dict[str, object] = {}
    for _ in range(2):
        todo = [s for s in symbols if s not in frames]
        for i in range(0, len(todo), BATCH_SIZE):
            got = fetch(todo[i : i + BATCH_SIZE])
            frames.update({s: f for s, f in got.items() if not f["Close"].isna().all()})
    return frames


def download(symbols: list[str], start: str) -> dict[str, object]:  # pragma: no cover - network
    import yfinance as yf

    tickers = [yahoo_ticker(s) for s in symbols]
    data = yf.download(
        tickers,
        start=start,
        interval="1d",
        auto_adjust=True,
        actions=False,
        group_by="ticker",
        progress=False,
        threads=True,
    )
    frames: dict[str, object] = {}
    for sym in symbols:
        t = yahoo_ticker(sym)
        if t in data.columns.get_level_values(0):
            frames[sym] = data[t]
    return frames


def main(argv: list[str] | None = None) -> int:  # pragma: no cover - network
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--start", default="2015-01-01")
    ap.add_argument("--out", default=str(ROOT / "public/data/prices"))
    args = ap.parse_args(argv)

    symbols = read_symbols()
    frames = collect([INDEX_SYMBOL, *symbols], lambda batch: download(batch, args.start))
    if INDEX_SYMBOL not in frames:
        print("ERROR: NIFTY 50 index data missing", file=sys.stderr)
        return 1
    index = frame_to_series(INDEX_SYMBOL, frames[INDEX_SYMBOL])
    problems = validate(index, None)
    if problems or len(index.dates) < 250:
        print(f"ERROR: index invalid: {problems or 'too short'}", file=sys.stderr)
        return 1

    good: list[Series] = []
    failed: dict[str, list[str]] = {}
    for sym in symbols:
        if sym not in frames:
            failed[sym] = ["not returned by Yahoo"]
            continue
        s = frame_to_series(sym, frames[sym])
        p = validate(s, index.dates)
        if p:
            failed[sym] = p
        else:
            good.append(s)
    for sym, p in failed.items():
        print(f"WARNING: {sym} excluded: {'; '.join(p)}", file=sys.stderr)
    reason = too_many_failures(set(failed), set(read_symbols(NIFTY50_FILE)))
    if reason:
        print(f"ERROR: {reason}; nothing written", file=sys.stderr)
        return 1

    manifest = write_outputs(Path(args.out), index, good)
    print(f"Wrote {len(good)} symbols + {INDEX_SYMBOL}, {manifest['start']} → {manifest['end']}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
