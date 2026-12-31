/**
 * Generate the three sample investors (seeded, reproducible).
 *
 *   npm run gen:samples              # use real prices in public/data/prices if present
 *   npm run gen:samples -- --synthetic   # (re)write clearly-labelled synthetic demo prices first
 *
 * Writes public/samples/{disciplined,disposition,overtrader}.csv.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestSchema, priceFileSchema, priceFileToSeries, PriceBook, type Manifest } from '../src/core/prices';
import { safeParseJson } from '../src/core/safeJson';
import { PROFILES, generateInvestor, syntheticUniverse, tradesToCsv } from '../src/core/sampleGen';
import { INDEX_SYMBOL, priceFileName } from '../src/core/symbols';
import type { PriceSeries } from '../src/core/types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PRICES_DIR = join(ROOT, 'public/data/prices');
const SAMPLES_DIR = join(ROOT, 'public/samples');
const SEEDS: Record<(typeof PROFILES)[number], number> = { disciplined: 101, disposition: 202, overtrader: 303 };
const NIFTY50_FILE = join(ROOT, 'scripts/nifty50_symbols.txt');
const UNIVERSE_SEED = 2024;

function writeSynthetic(): void {
  mkdirSync(PRICES_DIR, { recursive: true });
  const u = syntheticUniverse(30, 1300, UNIVERSE_SEED, '2021-01-04');
  for (const s of u.series) {
    writeFileSync(
      join(PRICES_DIR, priceFileName(s.symbol)),
      JSON.stringify({ symbol: s.symbol, dates: s.dates, close: s.close, volume: s.volume }),
    );
  }
  const dates = u.series[0]?.dates ?? [];
  const manifest: Manifest = {
    version: 1,
    source: 'synthetic',
    index: INDEX_SYMBOL,
    symbols: u.symbols,
    start: dates[0] ?? '',
    end: dates[dates.length - 1] ?? '',
    lastUpdated: new Date().toISOString(),
  };
  writeFileSync(join(PRICES_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Wrote synthetic demo prices for ${u.symbols.length} symbols + ${INDEX_SYMBOL}.`);
}

function readJson<T>(path: string, schema: Parameters<typeof safeParseJson<T>>[1]): T {
  const r = safeParseJson(readFileSync(path, 'utf8'), schema, 50_000_000);
  if (!r.ok) throw new Error(`${path}: ${r.message}`);
  return r.value;
}

function main(): void {
  const manifestPath = join(PRICES_DIR, 'manifest.json');
  if (process.argv.includes('--synthetic') || !existsSync(manifestPath)) writeSynthetic();
  const manifest = readJson(manifestPath, manifestSchema);
  const series: PriceSeries[] = [];
  for (const sym of [...manifest.symbols, manifest.index]) {
    const p = join(PRICES_DIR, priceFileName(sym));
    if (existsSync(p)) series.push(priceFileToSeries(readJson(p, priceFileSchema)));
  }
  const book = new PriceBook(series);
  // Samples stay on NIFTY 50 stocks: the one-click demo then downloads 50 price files, not 200.
  const nifty50 = new Set(
    readFileSync(NIFTY50_FILE, 'utf8')
      .split('\n')
      .map((l) => l.trim()),
  );
  const large = manifest.symbols.filter((s) => nifty50.has(s));
  // Use the symbols with the longest history so every profile has data throughout.
  const ranked = (large.length > 0 ? large : manifest.symbols)
    .filter((s) => book.has(s))
    .sort((a, b) => (book.get(b)?.dates.length ?? 0) - (book.get(a)?.dates.length ?? 0));
  mkdirSync(SAMPLES_DIR, { recursive: true });
  for (const profile of PROFILES) {
    const trades = generateInvestor(profile, book, ranked, SEEDS[profile]);
    writeFileSync(join(SAMPLES_DIR, `${profile}.csv`), tradesToCsv(trades));
    console.log(`${profile}: ${trades.length} trades (${manifest.source} prices)`);
  }
}

main();
