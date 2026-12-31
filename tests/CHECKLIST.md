# Loophole & edge-case checklist → tests

Unit tests live in `tests/unit`, end-to-end tests in `tests/e2e` (run on desktop and 360 px).

## Files

| Case                            | Test                                                                                                                                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty file                      | unit `csv.test.ts` › reports an empty file; `trades.test.ts` › rejects an empty file and a header-only file; e2e `app.spec.ts` › header-only and empty files do not crash                      |
| Header-only                     | `trades.test.ts` › rejects an empty file and a header-only file; e2e `app.spec.ts` › header-only and empty files do not crash                                                                  |
| UTF-8 BOM                       | `csv.test.ts` › strips a UTF-8 BOM; `trades.test.ts` › handles BOM, CRLF, ; delimiter…                                                                                                         |
| CRLF                            | `csv.test.ts` › handles CRLF and lone CR line endings                                                                                                                                          |
| `;` delimiter                   | `csv.test.ts` › detects ; and tab delimiters; `trades.test.ts` › handles BOM, CRLF, ; delimiter with decimal commas…                                                                           |
| Quoted commas                   | `csv.test.ts` › handles quoted commas, escaped quotes and embedded newlines                                                                                                                    |
| Unicode                         | `csv.test.ts` › keeps unicode text intact; `hardening.test.ts` › rejects unicode / homoglyph symbols…                                                                                          |
| Extra / missing columns         | `trades.test.ts` › warns about extra columns / names missing columns; e2e `hardening.spec.ts` › extra and missing columns via the UI                                                           |
| Duplicate IDs / rows            | `trades.test.ts` › reports exact duplicate rows and duplicate ids; can keep or drop duplicates                                                                                                 |
| Over size limit                 | `csv.test.ts` › enforces size, row and field-length limits; `hardening.test.ts` › file metadata, accepts exactly 50,000 rows; e2e `app.spec.ts` › rejects a binary file… and an oversized file |
| Broker exports (Zerodha, Groww) | `brokers.test.ts`; e2e `app.spec.ts` › Zerodha / Groww Excel file works as downloaded                                                                                                          |
| Hostile or damaged .xlsx        | `brokers.test.ts` › stops zip bombs, row floods and damaged or protected files                                                                                                                 |
| Wrong file type renamed to .csv | `csv.test.ts` › flags zip/xlsx, pdf…; e2e `app.spec.ts` › rejects a binary file renamed to .csv                                                                                                |

## Values

| Case                            | Test                                                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Negative, zero                  | `trades.test.ts` › values table (quantity −5 / 0, price 0 / −1, fees −1)                                               |
| NaN, Infinity                   | `trades.test.ts` › values table; `csv.test.ts` › parseDecimal rejects                                                  |
| Huge numbers                    | `trades.test.ts` › unrealistically large; `hardening.test.ts` › rejects huge numbers without precision surprises       |
| Blank cells                     | `trades.test.ts` › treats missing trailing cells as blank; `hardening.test.ts` › treats blank cells per column         |
| Impossible dates (31 Feb)       | `trades.test.ts` › dates, values table (2023-02-31)                                                                    |
| Mixed date formats              | `hardening.test.ts` › rejects only the rows whose date format differs                                                  |
| Local date strings (no TZ math) | `trades.test.ts` › does calendar arithmetic on local date strings                                                      |
| SELL before BUY / oversell      | `trades.test.ts` › prepareTrades — no short selling                                                                    |
| Fees > trade value              | `trades.test.ts` › values table                                                                                        |
| Dates outside price range       | `disposition.test.ts` › excludes paper positions outside the price-data range; `analyze.test.ts` › dataQualityWarnings |
| Splits / unadjusted prices      | `prices.test.ts` › split detection; `analyze.test.ts` › flags … splits and unadjusted prices                           |
| Look-ahead                      | `lookahead.test.ts` (whole result + per-day, scramble + truncate)                                                      |
| FIFO vs average differ          | `ledger.test.ts` › FIFO vs average cost changes disposition results                                                    |

## UI

| Case                 | Test (e2e)                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Double-click on Run  | `hardening.spec.ts` › double-click on Run and Run while running…; `app.spec.ts` › cancel stops a running analysis; double-click starts only one run |
| Run while running    | `hardening.spec.ts` › double-click on Run and Run while running…                                                                                    |
| Refresh mid-task     | `hardening.spec.ts` › refresh mid-task returns to a clean start                                                                                     |
| Browser back         | `app.spec.ts` › browser back and refresh are handled                                                                                                |
| 360 px width         | `app.spec.ts` › no horizontal scrolling at 360 px (+ whole suite runs in the `mobile-360` project)                                                  |
| Keyboard-only        | `app.spec.ts` › keyboard-only…; `hardening.spec.ts` › keyboard-only through the review options                                                      |
| Screen-reader labels | `app.spec.ts` › dark mode toggle and screen-reader labels                                                                                           |
| Dark mode            | `app.spec.ts` › dark mode toggle…; `hardening.spec.ts` › built page ships the CSP… (no console errors in dark mode)                                 |

## Security

| Case                                           | Test                                                                                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| No XSS sinks in source                         | `hardening.test.ts` › source guard                                                                                              |
| Markup in CSV is inert                         | `hardening.test.ts` › keeps markup in text fields as inert text; e2e `hardening.spec.ts` › markup inside a CSV is shown as text |
| CSP present, no inline script, nothing blocked | e2e `hardening.spec.ts` › built page ships the CSP…; `app.spec.ts` › landing page … no external requests                        |
| CSV formula injection                          | `csv.test.ts` › CSV export; `analyze.test.ts` › exports metrics CSV…; e2e `app.spec.ts` › … export works                        |
| Safe JSON                                      | `prices.test.ts` › price JSON (safe import), does not pollute Object.prototype                                                  |
| ReDoS                                          | `hardening.test.ts` › parses hostile 5 MB inputs quickly                                                                        |
| Worker messages validated                      | `hardening.test.ts` › worker message schemas                                                                                    |
| Time budget / cancel                           | `analyze.test.ts` › supports cancellation and a hard time budget; e2e `app.spec.ts` › cancel stops a running analysis           |
| `rel="noopener noreferrer"`                    | `hardening.test.ts` › source guard; e2e `app.spec.ts` › landing page                                                            |
