# Investor Bias Detector — full spec (copied once; open only the relevant section)

You are a senior full-stack engineer and security reviewer. Build the project below as a production-quality, open-source GitHub repository with a frontend that any visitor can use directly in their browser. Follow every requirement; where this prompt and the shared standards conflict, this prompt wins.

Project: Investor Bias Detector (Behavioral Finance)

Repo name: investor-bias-detector

Goal

A visitor uploads their stock trade history (or loads a sample). The app measures behavioral-finance biases from the trades and shows a scorecard with plain-language explanations, charts and the exact method behind every number. Focus on Indian equities (NSE).

Architecture (no backend)
100% client-side. The frontend never calls a live market-data API.
Price data: a Python script scripts/fetch_prices.py (yfinance, pinned version) downloads adjusted daily close + volume for NIFTY 50 constituents and the NIFTY 50 index, and writes compact JSON to public/data/prices/<SYMBOL>.json plus a manifest.json (symbols, date range, last updated). A scheduled GitHub Action (weekly, SHA-pinned, contents: write only in that job) runs it and commits changes. Validate the downloaded data (no gaps > 10 trading days, no non-positive prices) before committing.
The visitor may also upload their own prices CSV (date,symbol,close,volume) for symbols not covered.
All calculations run in a Web Worker.
Input schema (trades CSV)

date (YYYY-MM-DD), symbol, side (BUY|SELL), quantity (>0 integer), price (>0), fees (optional, ≥0). Normalize symbols (uppercase, trim, strip .NS/.BO). Max 5 MB / 50,000 rows.

Metrics (implement exactly; show formulas in UI and README)
Disposition effect (Odean 1998): on every day with at least one sale, for every position held: sold → realized gain/loss (sell price vs average cost); not sold → paper gain/loss using that day's close. PGR = RG/(RG+PG), PLR = RL/(RL+PL), DE = PGR − PLR. Add a two-proportion z-test and p-value. If fewer than 10 sale days, show "Insufficient data" instead of a score.
Overconfidence / overtrading: annualized turnover; net return after fees vs (a) a counterfactual buy-and-hold of the portfolio held at the start, (b) the NIFTY 50 over the same period. Show the cost of fees.
Attention / herding buying: share of buys made the day after the stock's absolute return was in its own top decile, or volume > 2× its 20-day average. Compare with the ~10% base rate; test significance.
Anchoring: (a) share of trade prices at round numbers (multiples of 10/50/100) vs the expected rate; (b) break-even effect: share of losing positions sold within ±2% of cost.
Holding-period asymmetry: median holding days of losing vs winning round trips.
Cost basis: average-cost by default, FIFO as a toggle (results must differ correctly in tests).
Each bias gets a 0–100 score with a documented mapping, a confidence label (low/medium/high based on sample size) and a 2–3 sentence explanation.
Loopholes to eliminate
No look-ahead bias: only prices on or before the evaluation date are used. If a date is a holiday, use the last available close before it. Write a test that fails if any future price is used.
SELL before any BUY, or selling more than held → reject that row with a clear error (no short selling).
Trade dates outside the price-data range → flag; exclude from paper gain/loss and say so.
Duplicate rows → warn and let the user keep or drop them.
Splits/bonuses: prices are adjusted; warn that unadjusted trade prices around corporate actions can distort results, and list affected symbols when a split is detected (overnight ratio jump).
Zero/negative prices, quantity 0, fees > trade value → reject.
UI

Upload/drag-drop → validation report → scorecard → detail tab per bias (chart + method + the trades that drove it) → export (metrics CSV, printable report via print CSS). Show a permanent disclaimer: "Educational tool. Not investment advice."

Sample data

scripts/gen_samples.ts (seeded PRNG) creates three synthetic investors (disciplined, disposition-heavy, overtrader). Tests assert each profile's planted bias is detected and the disciplined profile scores low.

Shared engineering standards (mandatory)

Stack: Vite + React 18 + TypeScript (strict: true, noUncheckedIndexedAccess: true), Tailwind CSS, zod (all validation), Vitest (unit), Playwright (e2e), ESLint + Prettier. Node 20 LTS. Commit the lockfile. Keep dependencies minimal; justify every new one in the README.

Hosting: Static site on GitHub Pages, deployed by GitHub Actions. Set base: '/<repo-name>/' in vite.config.ts. The landing page must have a "Try with sample data" button so a visitor can see full results in one click, plus a short "How it works" section.

Security requirements
No secrets in the repo, ever. .env* in .gitignore, ship .env.example. Add a gitleaks scan to CI.
Content Security Policy via <meta http-equiv="Content-Security-Policy"> in index.html (GitHub Pages cannot set headers): default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' <only the hosts this project needs>; object-src 'none'; base-uri 'self'; form-action 'none'. Document in SECURITY.md that frame-ancestors cannot be set via meta on Pages.
No XSS vectors: never use dangerouslySetInnerHTML, innerHTML, eval, new Function, or string-built setTimeout. All user/file/API text is rendered as plain text.
Validate every input with zod: check extension and content, max file size (state it in the UI), max rows, required columns, types, ranges. Errors must name the exact row and column and never crash the app.
CSV formula injection: on every CSV export, prefix any cell starting with = + - @ \t \r with '.
Safe JSON import: JSON.parse → zod schema → reject __proto__, constructor, prototype keys; never merge untrusted objects into existing objects.
No tab freezing: heavy computation runs in a Web Worker with progress, a Cancel button and a hard time/size budget.
ReDoS-safe: no nested-quantifier regexes; cap input length before any regex runs.
Supply chain: Dependabot (npm + github-actions), CodeQL workflow, npm audit --audit-level=high fails CI, third-party Actions pinned to full commit SHA, workflow permissions least-privilege (contents: read by default; pages: write + id-token: write only in the deploy job).
Privacy: no analytics, no cookies, no external fonts/CDNs (self-host everything). Data stays in the browser unless this prompt explicitly says otherwise, and the UI says so clearly.
External links use rel="noopener noreferrer". No target=_blank without it.
Loophole & edge-case checklist (each needs a test)
Files: empty, header-only, UTF-8 BOM, CRLF, ; delimiter, quoted commas, unicode, extra/missing columns, duplicate IDs, over size limit, wrong file type renamed to .csv.
Values: negative, zero, NaN, Infinity, huge numbers, blank cells, impossible dates (31 Feb), mixed date formats. Treat calendar dates as local YYYY-MM-DD strings (date-fns), never raw Date timezone math.
UI: double-click on Run, Run while running, refresh mid-task, browser back, 360 px mobile width, keyboard-only use, screen-reader labels, dark mode.
Deliverables
Clean folder structure (src/core pure logic with no React, src/workers, src/components, src/pages, public/samples, tests/unit, tests/e2e).
README.md: live demo link, screenshot/GIF, features, method with formulas, sample data, local setup, tests, limitations, disclaimer.
LICENSE (MIT), SECURITY.md, .github/workflows/ci.yml (lint, typecheck, test, audit, gitleaks, build), deploy.yml (Pages), codeql.yml, dependabot.yml.
Lighthouse ≥ 90 for Performance, Accessibility, Best Practices.
Definition of done
All unit + e2e tests pass in CI; ≥ 80% coverage on src/core.
Playwright e2e: open site → load sample → see results → export works.
No TODO, stub, placeholder or fake data paths left in the final code.
How to work
First, create CLAUDE.md and docs/SPEC.md (see Context memory rules below), then restate the plan, the file tree and any assumptions. Ask me only if truly blocked.
Build in phases and run tests at the end of each: Phase 1 core logic + unit tests → Phase 2 UI → Phase 3 security hardening + edge cases → Phase 4 CI/CD, docs, deploy.
After each phase, show me the test output and what's next.
Context memory & credit-saving rules (mandatory, highest priority)

The goal: no session ever needs the old chat history. Everything needed to continue lives in one small file in the repo.

1. Create CLAUDE.md in the repo root as your very first action

Claude Code loads CLAUDE.md automatically at the start of every session. Keep it under 120 lines: short bullets, no prose, no code dumps. Use exactly this structure:

markdown
# <Project name> — project memory
## Summary            (3 lines max: what it is, stack, live URL)
## Status             (current phase, % done, last updated date)
## Decisions          (one line each: decision + why; never delete, mark superseded)
## File map           (key files only, one line each: path — purpose)
## Commands           (install, dev, test, build, deploy)
## Conventions        (naming, folder rules, patterns to follow)
## Known issues       (open bugs/limits, one line each)
## Next step          (the single next task, specific enough to start immediately)
## Phase log          (one line per finished phase: date — what was done — tests passing Y/N)

Also copy this full spec into docs/SPEC.md once. Do not re-read it every session; open only the section relevant to the current task.

2. Start every session like this
Read CLAUDE.md only. Do not scan the whole repo or re-read docs/SPEC.md in full.
Do the task in Next step.
Open only the files that task touches. Use grep/glob to find things instead of reading whole folders.
3. End every session (or phase) like this
Update CLAUDE.md: Status, Next step, Phase log, plus any new Decisions / Known issues / File map entries.
Keep it under 120 lines: compress old Phase log lines into one summary line when needed.
Commit with a clear message (phase 2: UI complete).
4. Token-saving rules while working
Never read node_modules/, dist/, coverage/, lockfiles, public/data/ JSON dumps, or generated files. Add a .claude/settings.json with:
json
{ "permissions": { "deny": ["Read(./node_modules/**)", "Read(./dist/**)", "Read(./coverage/**)", "Read(./package-lock.json)", "Read(./pnpm-lock.yaml)", "Read(./public/data/**)"] } }
Run tests in quiet mode and show only failures (vitest run --reporter=dot; Playwright --reporter=line). Never paste full logs.
Edit files with targeted edits, not full rewrites. Don't re-read a file you just edited.
Don't explain code back to me unless I ask. Report at the end of a phase in ≤ 10 lines: what was done, test results, next step.
One phase per session. When a phase is done, tell me: "Phase done. Run /clear and start the next session."
5. How I will resume (the only message I'll send in a new session)

Read CLAUDE.md and do the Next step. Follow the rules in it.

So CLAUDE.md must also contain this line under Conventions: "Follow the Context memory & credit-saving rules in docs/SPEC.md §Context memory."

6. Quality guardrails (efficiency must never reduce quality)

Saving tokens means no wasted reading or chatter, never fewer checks. If a saving rule and a quality rule conflict, quality wins.

Never guess. If CLAUDE.md doesn't answer something, read the relevant file or docs/SPEC.md section before acting. Reading the right file is cheap; a wrong guess costs a whole debugging session.
Read enough to be correct: before changing a function, read that file, its tests and its direct callers (find them with grep). Nothing more, nothing less.
Never skip or weaken tests, validation, security rules or edge cases to save time. No skip, only, any, @ts-ignore, eslint-disable or lowered coverage thresholds without a one-line reason recorded in Decisions.
Verify before marking anything done: run lint, typecheck and the full test suite for the phase. A phase counts as done only when everything passes. Record that in the Phase log.
Self-review checklist at the end of every phase (run it silently; report only problems found):
Does the code match the spec section for this phase?
Are all inputs validated, with nothing rendered as HTML?
Is every edge case from the checklist covered by a test?
Are there no secrets, no console.log of user data, and no leftover TODOs?
Is CLAUDE.md accurate? (Wrong memory is worse than no memory.)
Fix root causes, not symptoms. If a test fails, find out why; never change the test just to make it pass unless the test itself was wrong (record that in Decisions).
Big or risky changes (architecture, security, data format): stop and write a 5-line plan in CLAUDE.md → Next step before coding.
Use the model's effort where it matters: spend careful thinking on core logic (formulas, statistics, security, parsing). Be brief and fast on boilerplate (config, styling, docs).