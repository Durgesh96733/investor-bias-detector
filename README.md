# Investor Bias Detector

**Live demo:** https://durgesh96733.github.io/investor-bias-detector/

> **Educational tool. Not investment advice.**

Upload your NSE (Indian equities) trade history — or click **Try with sample data** — and get a scorecard for five well-studied behavioral-finance biases. Each one comes with a plain-language explanation, a chart, the exact formula, and the trades that drove it.

Everything runs **in your browser**. There is no backend: your file is never uploaded, there are no cookies, no analytics and no external fonts or CDNs.

![Scorecard for the disposition-heavy sample investor](docs/screenshot.png)

## Features

- **Upload or drag-and-drop** a Zerodha tradebook, a Groww order history (CSV or .xlsx, as downloaded) or your own trades CSV (max 5 MB / 50,000 rows), or load one of three synthetic sample investors in one click.
- **Validation report:** every problem names its exact row and column; duplicates can be kept or dropped; SELLs that exceed your holding are rejected (no short selling).
- **Scorecard:** a 0–100 score, a confidence label (low / medium / high, from sample size) and a 2–3 sentence explanation for each bias.
- **Detail tab per bias:** an SVG chart, the method (formulas and score mapping) and the trades behind the result.
- **Average-cost or FIFO** cost basis (toggle on the results page).
- **Export:** metrics CSV (formula-injection safe) and a printable report (print CSS).
- **Optional prices CSV** (`date,symbol,close,volume`) for symbols outside the bundled NIFTY 200 data.
- **No tab freezing:** all calculations run in a Web Worker with progress, Cancel and a 30-second budget.
- Works at 360 px, keyboard-only and with screen readers; light and dark mode.

## Input format

```csv
date,symbol,side,quantity,price,fees
2024-01-15,RELIANCE,BUY,10,2710.50,20
2024-03-02,RELIANCE.NS,SELL,10,2895,22.4
```

| Column     | Rule                                                               |
| ---------- | ------------------------------------------------------------------ |
| `date`     | `YYYY-MM-DD`, a real calendar date, not in the future              |
| `symbol`   | Upper-cased and trimmed; `.NS` / `.BO` removed; A–Z, 0–9, `&`, `-` |
| `side`     | `BUY` or `SELL`                                                    |
| `quantity` | Whole number > 0                                                   |
| `price`    | > 0                                                                |
| `fees`     | Optional, ≥ 0, not more than the trade value                       |

Comma, semicolon or tab separated; UTF-8 with or without BOM; CRLF or LF. Extra columns are ignored with a warning.

## Method

All prices are **split/dividend-adjusted daily closes**. Only prices **on or before** each evaluation date are used (on a holiday, the last earlier close). A unit test fails if any future price can change a result. Buy fees are added to cost; sell fees reduce proceeds. Same-day trades are processed BUYs first.

### 1. Disposition effect (Odean 1998)

On every day with at least one sale, every position held at the start of that day is classified:

- sold → **realized gain (RG)** or **realized loss (RL)**: net sell price vs cost per share
- not sold → **paper gain (PG)** or **paper loss (PL)**: that day's close vs cost per share

```
PGR = RG / (RG + PG)      PLR = RL / (RL + PL)      DE = PGR − PLR
```

Significance: pooled two-proportion z-test (two-sided). Fewer than **10 sale days → "Insufficient data"**. Days outside a symbol's price-data range are excluded from paper gains/losses and listed.
**Score** = clamp(DE / 0.25, 0, 1) × 100.

### 2. Overconfidence / overtrading (Barber & Odean 2000)

Daily valuation from the first to the last trade:

```
r_t = (V_t + S_t − B_t − V_{t−1}) / (V_{t−1} + B_t)        net return = ∏(1 + r_t) − 1
turnover = ((Σ buys + Σ sells) / 2) / average portfolio value     annualized × 365.25 / days
```

`V` = holdings × close, `B` = cash spent on buys incl. fees, `S` = cash received from sells net of fees. The gross return repeats this with zero fees; the difference is the **cost of fees**. Benchmarks: (a) **buy-and-hold** of the portfolio held at the close of the first trade day, (b) **NIFTY 50** over the same period.
**Score** = 60 × clamp(annual turnover / 300%, 0, 1) + 40 × clamp(annual shortfall vs buy-and-hold / 10 pp, 0, 1).

### 3. Attention / herding buying (Barber & Odean 2008)

A buy on day B is an attention buy if, on the previous trading day S, the stock's |return| was in the **top decile** of its own trailing 252-day |returns|, **or** its volume was **> 2×** the average of the 20 days before S. The share of attention buys is compared with the empirical base rate for the same stocks (the return rule alone is ~10% by construction), using an exact one-sided binomial test.
**Score** = clamp((L − base rate) / 0.25, 0, 1) × 100, where L is the one-sided 95% Wilson lower bound of the share.

### 4. Anchoring

- **(a) Round numbers:** the share of trade prices (≥ ₹100) at multiples of ₹10 / ₹50 / ₹100, versus the expected share `g / m` for the file's price grid `g` (₹1, ₹0.05 or ₹0.01). Exact one-sided binomial test.
- **(b) Break-even effect:** among positions that were underwater (a close more than 2% below cost while held), the share sold within **±2% of cost**, versus positions that never were. Two-proportion z-test.

**Score** = the larger of (a) clamp((L₁₀ − expected) / 0.15, 0, 1) × 100 and (b) clamp(D / 0.25, 0, 1) × 100, where L₁₀ and D are one-sided 95% lower bounds (Wilson, Newcombe).

### 5. Holding-period asymmetry

A round trip runs from the buy that opens a position to the sell that closes it. Its result is total realized P&L after fees.

```
ratio = median days held (losing trips) / max(median days held (winning trips), 1)
```

Mann–Whitney U test. **Score** = clamp((ratio − 1) / 2, 0, 1) × 100.

### Confidence labels

These depend on sample size: for example, sale days and realized events (disposition), trades and period length (overtrading), eligible buys (attention), and the smaller of the winning and losing groups (holding). The thresholds are in the source and in each detail tab.

## Data

- `scripts/fetch_prices.py` (yfinance, pinned) downloads adjusted close + volume for the NIFTY 200 constituents (`scripts/nifty200_symbols.txt`) and the index (`^NSEI` → `NIFTY50`). It validates the data (no gap over 10 trading days, no non-positive prices) and writes `public/data/prices/<SYMBOL>.json` (with `&` written as `_`, e.g. `M_M.json` for M&M, because `&` is not URL-safe on static hosts) and `manifest.json`.
- The **Update prices** GitHub Action runs it weekly (and on demand), regenerates the samples, runs the tests, commits, and triggers a redeploy.
- The app never calls a market-data API; it only reads these same-origin JSON files.
- Until the first **Update prices** run, the repository ships clearly labelled **synthetic demo prices** (symbols `SYMA…`), so the demo works offline.

## Sample data

`npm run gen:samples` (`scripts/gen_samples.ts`, seeded PRNG) creates three synthetic investors from the bundled prices:

| Sample            | Planted behavior                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------- |
| Disciplined       | Equal-weight basket, trades rarely, cuts the weakest holding                                 |
| Disposition-heavy | Sells winners quickly, holds losers, sells former losers at break-even                       |
| Overtrader        | Buys the day after big moves or volume spikes, at round-number prices, and flips within days |

Unit tests assert that each planted bias is detected and that the disciplined profile scores low on every bias.

## Local setup

Requires Node 20 (see `.nvmrc`). Python 3.12 is needed only to fetch prices.

```bash
npm ci
npm run dev            # http://localhost:5173/investor-bias-detector/
npm run build && npm run preview

# optional: refresh real prices + samples
pip install -r scripts/requirements.txt
python scripts/fetch_prices.py
npm run gen:samples
```

## Tests

```bash
npm run lint && npm run typecheck
npm test                 # unit tests (Vitest)
npm run test:coverage    # ≥ 80% coverage enforced on src/core
npx playwright install chromium && npm run test:e2e   # desktop + 360 px
python -m unittest discover -s tests/python          # price fetcher (offline)
```

`tests/CHECKLIST.md` maps every edge case in the spec (files, values, UI, security) to its test.

## Project structure

```
src/core       pure TypeScript logic (no React): parsing, validation, ledger, metrics, stats
src/workers    Web Worker + message schemas
src/components React components (charts are hand-written SVG)
src/pages      Upload, Review, Results
src/lib        browser helpers (worker client, file reading, routing, theme)
scripts        fetch_prices.py, gen_samples.ts
public         samples/ and data/prices/
tests          unit/, e2e/, python/
```

## Dependencies and why

| Package                                                                   | Why                                                                          |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| react, react-dom (18)                                                     | UI                                                                           |
| zod                                                                       | All input validation (CSV rows, JSON, file metadata, worker messages)        |
| date-fns                                                                  | Calendar-date arithmetic on local `YYYY-MM-DD` strings without timezone bugs |
| vite, @vitejs/plugin-react                                                | Build and dev server; Web Worker bundling                                    |
| tailwindcss, @tailwindcss/vite                                            | Styling, compiled to a static CSS file (CSP-friendly)                        |
| typescript                                                                | Strict typing (`strict`, `noUncheckedIndexedAccess`)                         |
| vitest, @vitest/coverage-v8                                               | Unit tests and coverage                                                      |
| @playwright/test                                                          | End-to-end tests                                                             |
| eslint, @eslint/js, typescript-eslint, eslint-plugin-react-hooks, globals | Linting, including bans on XSS sinks                                         |
| prettier                                                                  | Formatting                                                                   |
| tsx                                                                       | Runs `scripts/gen_samples.ts`                                                |
| @types/*                                                                  | Type definitions                                                             |
| yfinance, pandas (Python, scripts only)                                   | Downloading and shaping price data                                           |

There is no charting, CSV, Excel or state-management library: the CSV and .xlsx readers and the charts are small and hand-written, so they could be made ReDoS-safe and CSP-safe.

## Security

See [SECURITY.md](SECURITY.md): strict CSP via meta tag, no HTML rendering of user text, zod validation everywhere, CSV formula-injection guard, safe JSON import, worker time budget, SHA-pinned Actions, Dependabot, CodeQL, gitleaks and `npm audit` in CI.

## Limitations

- **Covers NIFTY 200 stocks only** (the current list). For other symbols, upload a prices CSV; otherwise they are valued at their last trade price and skipped for paper gains and the attention test.
- **Survivorship and index changes:** the list is today's constituents, so stocks that left the index are not bundled.
- **Prices are adjusted.** If your broker export has unadjusted prices around a split or bonus, results for that stock can be distorted. The app warns and lists the affected symbols when trade prices differ from adjusted closes by more than 40%, or when the price data shows an overnight jump.
- **Broker files** (Zerodha tradebook, Groww stocks order history) do not list charges, so fees count as 0. They also leave out shares bought before the period they cover and shares from IPOs, bonuses, splits or transfers; sales of those are rejected and reported. A Zerodha download covers at most 365 days. Zerodha fills are combined per order. Password-protected Excel files must be saved without the password first.
- **Intraday order is unknown**, so same-day BUYs are processed before SELLs. In your own CSV, dates must be `YYYY-MM-DD`; other formats are rejected rather than guessed.
- **Treat scores as descriptive.** They are not a diagnosis; small samples get low confidence and conservative scores.
- Yahoo Finance data can have errors or gaps. The fetcher validates and drops bad series, but cannot catch everything.
- GitHub Pages cannot send security headers, so `frame-ancestors` is not enforced (see SECURITY.md).

## Disclaimer

**Educational tool. Not investment advice.** Nothing here is a recommendation to buy or sell any security. Past behavior and past returns do not predict future results. Consult a SEBI-registered adviser before making investment decisions.

## License

[MIT](LICENSE)
