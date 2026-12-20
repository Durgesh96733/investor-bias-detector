# Investor Bias Detector — project memory

## Summary

- Client-side web app: upload NSE trade history → behavioral-bias scorecard (disposition, overtrading, attention, anchoring, holding asymmetry).
- Stack: Vite 8 + React 18 + TS strict, Tailwind 4, zod 4, date-fns 4, Vitest 4.1, Playwright, ESLint 9 + Prettier. Node 20. No backend.
- Repo: https://github.com/Durgesh96733/investor-bias-detector — live URL (Phase 4): https://durgesh96733.github.io/investor-bias-detector/

## Status

- Phases 1–4 DONE (core, UI, security, CI/CD + docs). Remaining: first live deploy + first real price fetch (user clicks). ~95%.
- Last updated: 2026-12-19

## Decisions

- Dates: strict YYYY-MM-DD only; other formats rejected with row/column error (no guessing).
- Same-day order: BUYs before SELLs, then file order (intraday order unknown).
- Rejected rows (bad values, oversell, sell-before-buy) are dropped and analysis continues; duplicates reported, UI asks keep/drop.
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
- Uploaded prices add symbols only; bundled series win on conflict. Index symbol NIFTY50 (^NSEI).
- TypeScript 5.9.3 (typescript-eslint <6.1). vitest 4.1.12 (4.0.x has critical advisories; 5.x needs Node ≥22). npm 10.9 crashes (edgesOut) when ADDING vitest 4.1 → regenerate lockfile with `npx npm@11 install`; `npm ci` on npm 10 works fine.
- Sample profiles tuned (disposition: review every 10 days, BE band 1%; disciplined cuts weakest) so planted biases are robust across seeds.

- CSP meta lives in index.html; a Vite plugin strips it only in `vite dev` (hot reload needs inline styles). Production keeps it.
- Worker runs validate + analyze (src/core/pipeline.ts, fetch injected). Cancel = terminate worker; hard kill at budget + 5 s.
- Navigation = hash routes (#/, #/review, #/results); data in memory only → refresh/deep link falls back to upload.
- Charts are hand-rolled SVG; sr-only tables wrapped in a div (tables ignore sr-only width). Only the theme is kept in localStorage.
- Demo data: synthetic prices for SYMA… + NIFTY50 (manifest source "synthetic", badge shown); Phase 4 fetch script replaces with real NSE data, then re-run gen:samples.
- Dependabot ignores semver-major for react/react-dom/@types/react*, @types/node, vitest, @vitest/*, typescript, eslint, @eslint/js (spec: React 18, Node 20); React packages grouped.
- Playwright: PW_CHROMIUM_PATH env lets offline sandboxes use a preinstalled Chromium; CI uses `npx playwright install`.
- No regex anywhere in src (last one removed from anchoring); source-guard test bans XSS sinks, console, TODO/stub markers.
- File name/size checked with zod (core/fileCheck.ts) before reading; prices CSV cap 200k rows (trades 50k), both 5 MB.
- Worker requests validated with zod inside the worker; replies validated (envelope + key fields) in AnalysisClient.
- Price fetch: yfinance 1.9.0 + pandas 3.1.2 pinned, Python 3.12, start 2015-01-01, auto_adjust=True; symbols in scripts/nifty50_symbols.txt (Wikipedia 8 Dec 2025 list, BSE replaced WIPRO 30 Sep 2026).
- Fetch validation: index must be clean; symbol fails if non-positive close, negative volume, >10 missing index trading days between bars, or data stops >10 days early. Bad symbols dropped; run fails (writes nothing) if >5 fail.
- write_outputs replaces the price dir atomically and deletes stale files (removes synthetic SYM*).
- prices.yml (weekly Sat 01:37 UTC + manual) fetches → gen:samples → npm test → commits; deploy.yml also runs on workflow_run of "Update prices" (GITHUB_TOKEN pushes don't trigger push workflows) and checks out main.
- gitleaks via gitleaks-action v3 (free for personal accounts; org would need GITLEAKS_LICENSE).
- All Actions pinned to commit SHAs (checkout v7.0.1, setup-node v7.2.0, setup-python v7.1.0, configure-pages v6, upload-pages-artifact v5.0.1, deploy-pages v5.0.1, upload-artifact v7.0.2, codeql v4.39.7, gitleaks v3.0.0); actionlint clean.
- Lighthouse (local preview): desktop & mobile Perf 100 / A11y 100 / Best Practices 96 (only "Issues panel: CSP" — Lighthouse's own injected script blocked by our CSP).
- Test-expectation fixes (not code): Wilson(3,12)=0.1046; e2e XSS test matches the 24-char truncated preview.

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
- src/core/fileCheck.ts — zod file metadata check
- src/components/ErrorBoundary.tsx — crash recovery screen
- SECURITY.md — threat model, CSP + frame-ancestors limitation; tests/CHECKLIST.md — every spec edge case → test
- tests/unit/hardening.test.ts — file meta, values extras, ReDoS timing, worker schemas, source guard; tests/e2e/hardening.spec.ts
- src/lib/ — hooks (hash route, theme), readFile, download, format, samples
- scripts/fetch_prices.py, nifty50_symbols.txt, requirements.txt — real price download + validation; tests/python/test_fetch_prices.py (offline unittest)
- .github/workflows/{ci,deploy,prices,codeql}.yml, .github/dependabot.yml
- README.md (formulas, deps, limitations), LICENSE (MIT), docs/screenshot.png
- scripts/gen_samples.ts — writes public/samples/*.csv (+ synthetic prices with --synthetic)
- tests/e2e/app.spec.ts — Playwright (desktop + 360 px projects)
- tests/unit/\*.test.ts — unit tests (lookahead.test.ts = future-price guard)
- docs/SPEC.md — full original spec

## Commands

- Install: `npm ci`
- Dev: `npm run dev` | Build: `npm run build` | Preview: `npm run preview`
- Unit: `npm test` (dot reporter) | Coverage: `npm run test:coverage` (80% threshold on src/core)
- E2E: `npm run test:e2e` (builds + vite preview on :4173) | Lint: `npm run lint` | Types: `npm run typecheck` | Format: `npm run format`
- Prices: `pip install -r scripts/requirements.txt && python scripts/fetch_prices.py` | Python tests: `python -m unittest discover -s tests/python`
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
- Yahoo is blocked in the Claude sandbox → real data only arrives via the GitHub Action (gen_samples `--synthetic` = offline bootstrap only). Until then the live demo shows synthetic prices (badge shown).
- NIFTY 50 list is manual: update scripts/nifty50_symbols.txt after each March/September review.
- Main bundle ~93 KB gzip (core is shared with worker).
- Mixed date formats rejected (by design); same-day buys assumed before sells.

## Next step

- User actions on GitHub: (1) push; (2) Settings → Pages → Source: GitHub Actions; (3) Actions → "Update prices" → Run workflow; (4) confirm CI, CodeQL and Deploy are green and the live URL shows real NSE data (no "Synthetic demo prices" badge). Then: re-run Lighthouse on the live URL and fix anything below 90; update README screenshot from real data.

## Phase log

- 2026-12-19 — Phases 1–3: core logic, UI, security hardening (189 unit + 36 e2e, 99.6% lines on src/core) — tests passing Y
- 2026-12-19 — Phase 4: fetch_prices.py (+9 py tests), CI/deploy/prices/CodeQL workflows (SHA-pinned), Dependabot, README, LICENSE, Lighthouse 100/100/96 — tests passing Y
