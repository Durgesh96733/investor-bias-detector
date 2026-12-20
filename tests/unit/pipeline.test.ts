import { describe, expect, it } from 'vitest';
import { loadBundledPrices, loadManifest, runPipeline, validateInput, type FetchText } from '../../src/core/pipeline';
import { syntheticUniverse, generateInvestor, tradesToCsv } from '../../src/core/sampleGen';
import { PriceBook } from '../../src/core/prices';
import { priceFileName } from '../../src/core/symbols';
import { TODAY } from './helpers';

const u = syntheticUniverse(6, 600, 4);
const manifest = {
  version: 1,
  source: 'synthetic',
  index: 'NIFTY50',
  symbols: u.symbols,
  start: u.series[0]?.dates[0],
  end: u.series[0]?.dates.at(-1),
  lastUpdated: 'x',
};

function fakeFetch(overrides: Record<string, string | null> = {}): { fetch: FetchText; calls: string[] } {
  const files: Record<string, string> = { 'data/prices/manifest.json': JSON.stringify(manifest) };
  for (const s of u.series)
    files[`data/prices/${priceFileName(s.symbol)}`] = JSON.stringify({
      symbol: s.symbol,
      dates: s.dates,
      close: s.close,
      volume: s.volume,
    });
  const calls: string[] = [];
  return {
    calls,
    fetch: async (path) => {
      calls.push(path);
      if (path in overrides) return overrides[path] ?? null;
      return files[path] ?? null;
    },
  };
}

const trades = generateInvestor('disposition', new PriceBook(u.series), u.symbols, 9);
const tradesText = tradesToCsv(trades);

describe('pipeline', () => {
  it('loads only the needed price files plus the index', async () => {
    const f = fakeFetch();
    const v = await validateInput(
      { tradesText: 'date,symbol,side,quantity,price\n2024-01-02,SYMA,BUY,1,100', pricesText: null, today: TODAY },
      f.fetch,
    );
    expect(f.calls.sort()).toEqual(['data/prices/NIFTY50.json', 'data/prices/SYMA.json', 'data/prices/manifest.json']);
    expect(v.report).toMatchObject({
      totalRows: 1,
      acceptedRows: 1,
      symbols: ['SYMA'],
      symbolsWithoutPrices: [],
      priceSource: 'synthetic',
      canRun: true,
    });
  });

  it('runs end-to-end and reports progress', async () => {
    const stages: string[] = [];
    const out = await runPipeline(
      { tradesText, pricesText: null, today: TODAY, method: 'fifo', dropDuplicates: false },
      fakeFetch().fetch,
      { onProgress: (p) => stages.push(p.stage) },
    );
    expect(out.result.method).toBe('fifo');
    expect(out.result.biases.disposition.status).toBe('ok');
    expect(stages[0]).toBe('Validating & loading prices');
  });

  it('merges an uploaded prices CSV for symbols not bundled and reports overlaps', async () => {
    const text = 'date,symbol,side,quantity,price\n2024-01-02,NEWCO,BUY,1,100\n2024-01-02,SYMA,BUY,1,100';
    const prices = 'date,symbol,close,volume\n2024-01-01,NEWCO,99,1\n2024-01-02,NEWCO,100,1\n2024-01-01,SYMA,1,1\n2024-01-02,BAD,abc,1';
    const v = await validateInput({ tradesText: text, pricesText: prices, today: TODAY }, fakeFetch().fetch);
    expect(v.book.has('NEWCO')).toBe(true);
    expect(v.report.pricesFile).toEqual({ symbols: ['NEWCO', 'SYMA'], rows: 3 });
    expect(v.report.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['invalid-value', 'prices-overlap']));
  });

  it('copes with a missing or invalid manifest and bad price files', async () => {
    const none = await loadManifest(fakeFetch({ 'data/prices/manifest.json': null }).fetch);
    expect(none.issue?.code).toBe('no-manifest');
    const bad = await loadManifest(fakeFetch({ 'data/prices/manifest.json': '{"__proto__":{}}' }).fetch);
    expect(bad.issue?.code).toBe('bad-manifest');
    const f = fakeFetch({ 'data/prices/SYMA.json': '{"oops":1}', 'data/prices/SYMB.json': null });
    const m = (await loadManifest(f.fetch)).manifest;
    const loaded = await loadBundledPrices(f.fetch, m, ['SYMA', 'SYMB', 'SYMC', 'NOTLISTED']);
    expect(loaded.issues.map((i) => i.code).sort()).toEqual(['price-file-invalid', 'price-file-missing']);
    expect(loaded.book.symbols()).toEqual(['NIFTY50', 'SYMC']);
    expect((await loadBundledPrices(f.fetch, null, ['SYMA'])).book.symbols()).toEqual([]);
    const v = await validateInput({ tradesText, pricesText: null, today: TODAY }, fakeFetch({ 'data/prices/manifest.json': null }).fetch);
    expect(v.report.issues.some((i) => i.code === 'no-manifest')).toBe(true);
    expect(v.report.priceRange).toBeNull();
  });

  it('refuses to analyze when no trade is valid', async () => {
    await expect(
      runPipeline(
        { tradesText: 'date,symbol,side,quantity,price\n', pricesText: null, today: TODAY, method: 'average', dropDuplicates: true },
        fakeFetch().fetch,
      ),
    ).rejects.toThrow(/No valid trades/);
  });
});
