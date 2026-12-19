# Investor Bias Detector — project memory

## Summary

- Client-side web app: upload NSE trade history → behavioral-bias scorecard (disposition, overtrading, attention, anchoring, holding asymmetry).
- Stack: Vite 8 + React 18 + TS strict, Tailwind 4, zod 4, date-fns 4, Vitest 4.1, Playwright, ESLint 9 + Prettier. Node 20. No backend.
- Repo: https://github.com/Durgesh96733/investor-bias-detector — live URL (Phase 4): https://durgesh96733.github.io/investor-bias-detector/

## Status

- Phase 1 + Phase 2 (UI) DONE. Phase 3 (security hardening + edge cases) next. ~55% overall.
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

- CSP meta lives in index.html; a Vite plugin strips it only in `vite dev` (hot reload needs inline styles). Production keeps it.
- Worker runs validate + analyze (src/core/pipeline.ts, fetch injected). Cancel = terminate worker; hard kill at budget + 5 s.
- Navigation = hash routes (#/, #/review, #/results); data in memory only → refresh/deep link falls back to upload.
- Charts are hand-rolled SVG (no chart dependency); sr-only data tables wrapped in a div (tables ignore sr-only width → overflow at 360 px).
- Demo data: synthetic prices for SYMA… + NIFTY50 (manifest source "synthetic", badge shown); Phase 4 fetch script replaces with real NSE data, then re-run gen:samples.
- Playwright: PW_CHROMIUM_PATH env lets offline sandboxes use a preinstalled Chromium; CI uses `npx playwright install`.
- Theme preference only is stored in localStorage (no user data).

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
- src/core/pipeline.ts — validate/load prices/analyze for the worker (fetchText injected)
- src/workers/analysis.worker.ts, protocol.ts — worker + message types; src/lib/analysisClient.ts — one job at a time, cancel, timeout
- src/App.tsx — state machine + routing; src/pages/{Upload,Review,Results}Page.tsx
- src/components/ — Layout (disclaimer), Uploader, ValidationReport, ProgressPanel, Scorecard, BiasDetail (tabs/panels), charts (SVG), ui
- src/lib/ — hooks (hash route, theme), readFile, download, format, samples
- scripts/gen_samples.ts — writes public/samples/*.csv (+ synthetic prices with --synthetic)
- tests/e2e/app.spec.ts — Playwright (desktop + 360 px projects)
- tests/unit/\*.test.ts — unit tests (lookahead.test.ts = future-price guard)
- docs/SPEC.md — full original spec

## Commands

- Install: `npm ci`
- Dev: `npm run dev` | Build: `npm run build` | Preview: `npm run preview`
- Unit: `npm test` (dot reporter) | Coverage: `npm run test:coverage` (80% threshold on src/core)
- E2E: `npm run test:e2e` (builds + vite preview on :4173) | Lint: `npm run lint` | Types: `npm run typecheck` | Format: `npm run format`
- Samples: `npm run gen:samples` (`-- --synthetic` rewrites demo prices)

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

- Prices are synthetic demo data until the Phase 4 fetch script runs; real trades will show 'no price data' warnings until then.
- Lighthouse not yet measured (Phase 4). Main bundle ~93 KB gzip (core is shared with worker).
- Mixed date formats are rejected rather than parsed (by design).
- Intraday trade order is unknown; same-day buys assumed before sells.

## Next step

- Phase 3 security hardening + edge cases: add .env.example + SECURITY.md (frame-ancestors can't be set via meta on Pages); audit every input path vs SPEC §Security (file ext/content/size/rows, regex length caps); add unit tests for any missing checklist items (mixed date formats in one file, huge numbers, unicode symbols, extra/missing columns via UI); e2e: refresh mid-task, Run while running on review page, prices CSV upload path, keyboard through review options; worker message validation with zod on the UI side; verify no console.log/TODO; CSP check in built dist (test that dist/index.html has CSP and no inline script).

## Phase log

- 2026-12-19 — Phase 1: scaffold, core logic, 154 unit tests, coverage 98% lines / 92% branches — tests passing Y
- 2026-12-19 — Phase 2: worker, pages, SVG charts, export/print, synthetic demo data, 22 e2e + 159 unit tests — tests passing Y
