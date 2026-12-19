# Investor Bias Detector — project memory

## Summary

- Client-side web app: upload NSE trade history → behavioral-bias scorecard (disposition, overtrading, attention, anchoring, holding asymmetry).
- Stack: Vite 8 + React 18 + TS strict, Tailwind 4, zod 4, date-fns 4, Vitest 4.1, Playwright, ESLint 9 + Prettier. Node 20. No backend.
- Repo: https://github.com/Durgesh96733/investor-bias-detector — live URL (Phase 4): https://durgesh96733.github.io/investor-bias-detector/

## Status

- Phase 1 (core logic + unit tests) DONE. Phase 2 (UI) next. ~30% overall.
- Last updated: 2026-12-19

## Decisions

- Dates: strict YYYY-MM-DD only; other formats rejected with row/column error (no guessing).
- Same-day order: BUYs before SELLs, then file order (intraday order unknown).
- Rejected rows (bad values, oversell, sell-before-buy) are dropped; analysis continues without them.
- Duplicates: core reports groups; `prepareTrades({dropDuplicates})` — UI asks keep/drop.
- Fees: buy fees added to cost; sell fees reduce proceeds (realized P&L and DE use net values).
- Disposition: positions held at START of sale day; per symbol per day; same-day-only round trips ignored.
- Paper G/L excluded when date outside that symbol's price range (stale price); listed in details.
- Overconfidence: daily TWR r=(V+S−B−Vprev)/(Vprev+B) from first to last trade date; no price → last trade price (flagged).
- Buy-and-hold counterfactual = holdings at close of first trade day, held to last trade day.
- Analysis window ends at last trade date → no prices after it are ever needed.
- Attention: signal day = last bar before buy; trailing 252-day |r| 90th pct (nearest rank) OR vol > 2× prior-20 avg; base rate = empirical rate on same stocks (1y before first trade → end).
- Scores use one-sided 95% lower bounds (Wilson / Newcombe) for attention & anchoring so small samples aren't over-scored; DE uses point estimate per spec.
- Anchoring score = max of parts (round-number, break-even). Round test only for prices ≥ ₹100; expected = grid/m.
- Holding: round trip = 0→>0→0 shares; ratio = median loss days / max(median win days, 1).
- Uploaded prices add symbols only; bundled series win on conflict (warning lists skipped).
- Index symbol = NIFTY50 (file public/data/prices/NIFTY50.json).
- vitest 4.1.12 (4.0.x has critical advisories; 5.x needs Node ≥22). npm 10.9 crashes (edgesOut) when ADDING vitest 4.1 → regenerate lockfile with `npx npm@11 install`; `npm ci` on npm 10 works fine.
- TypeScript pinned 5.9.3 (typescript-eslint supports <6.1).
- Sample profiles tuned (disposition: review every 10 days, BE band 1%; disciplined cuts weakest) so planted biases are robust across seeds.
- Test fix: Wilson(3,12) expected value was a hand-calc error (0.1046 verified), not a code change.

## File map

- src/core/types.ts — Trade, PriceSeries, Issue, RunControl, Cancelled/BudgetExceeded errors
- src/core/csv.ts — CSV parser (no regex), limits, parseDecimal, binary sniff, UTF-8 decode, toCsv + formula escape
- src/core/dates.ts — ISO date validation & date-fns arithmetic on local strings
- src/core/symbols.ts — normalize/validate NSE symbols, INDEX_SYMBOL
- src/core/trades.ts — zod row validation, duplicates, prepareTrades (no short selling)
- src/core/prices.ts — price JSON/manifest schemas, PriceBook (asOf look-ups), prices CSV, split detection
- src/core/safeJson.ts — JSON.parse → forbidden keys → zod
- src/core/ledger.ts — average/FIFO cost basis, sale-day snapshots, round trips
- src/core/{disposition,overconfidence,attention,anchoring,holding}.ts — the five metrics
- src/core/stats.ts — z-tests, binomial tail, Mann–Whitney, Wilson/Newcombe bounds
- src/core/result.ts — BiasResult type, ticker (cancel/budget/progress)
- src/core/analyze.ts — orchestrator, data-quality warnings, metricsCsv
- src/core/sampleGen.ts — seeded PRNG, synthetic prices, 3 investor profiles
- tests/unit/\*.test.ts — unit tests (lookahead.test.ts = future-price guard)
- docs/SPEC.md — full original spec

## Commands

- Install: `npm ci`
- Dev: `npm run dev` | Build: `npm run build` | Preview: `npm run preview`
- Unit: `npm test` (dot reporter) | Coverage: `npm run test:coverage` (80% threshold on src/core)
- E2E: `npm run test:e2e` | Lint: `npm run lint` | Types: `npm run typecheck` | Format: `npm run format`
- Samples: `npm run gen:samples` (Phase 4, needs public/data prices)

## Conventions

- Follow the Context memory & credit-saving rules in docs/SPEC.md §Context memory.
- src/core: pure TS, no React/DOM; every function testable in Node.
- All validation via zod; errors name row (spreadsheet row, header = 1) and column.
- Never: dangerouslySetInnerHTML, innerHTML, eval, new Function, string timers, console.log (ESLint enforces).
- No regex on unbounded input; cap length first. Prefer char loops.
- Prices only via PriceBook.asOf / indexAsOf (≤ date). Never index a series past the evaluation date.
- Money/ratios rounded only for display/details, never mid-calculation.
- Tests: tests/unit/<module>.test.ts; helpers in tests/unit/helpers.ts.

## Known issues

- No real price data yet (fetch script + workflow are Phase 4); samples will be generated from real prices then.
- Mixed date formats are rejected rather than parsed (by design).
- Intraday trade order is unknown; same-day buys assumed before sells.

## Next step

- Phase 2 UI: src/workers/analysis.worker.ts (wraps core.analyze, progress, cancel, 30 s budget); src/pages Landing (sample button + How it works) and Results; components: Uploader (drag-drop, 5 MB / 50k rows stated), ValidationReport (errors/warnings, duplicate keep/drop), Scorecard, BiasDetail tabs (SVG charts, formulas, drivers table), Export (metrics CSV + print CSS), permanent disclaimer "Educational tool. Not investment advice.", privacy note. Cost-method toggle (avg/FIFO). Dark mode, 360 px, keyboard, aria labels. vite.config.ts base '/investor-bias-detector/'. Temporary synthetic sample (clearly labelled) until Phase 4 real samples.

## Phase log

- 2026-12-19 — Phase 1: scaffold, core logic, 154 unit tests, coverage 98% lines / 92% branches — tests passing Y
