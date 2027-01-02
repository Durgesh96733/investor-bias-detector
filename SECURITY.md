# Security policy

## Reporting a vulnerability

Please open a [private security advisory](https://github.com/Durgesh96733/investor-bias-detector/security/advisories/new) on GitHub. Do not file public issues for security problems. You should get a reply within 7 days.

## Design summary

Investor Bias Detector is a static site. There is **no backend, no account, no database, no analytics and no cookies**. Uploaded files are read with the browser File API and analyzed in a Web Worker; they never leave the tab and are not stored (a refresh clears everything). The only item kept in `localStorage` is the light/dark theme choice.

| Threat                      | Mitigation                                                                                                                                                                                                                             |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| XSS via file contents       | All file/user text is rendered as React text nodes. `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function` and string timers are banned by ESLint and by a unit test that scans `src/`. Strict CSP (below).                    |
| Malformed / hostile files   | Extension, size (5 MB) and row (50,000 trades / 200,000 prices) limits are checked before parsing; binary files renamed to `.csv` are detected; strict UTF-8 decoding; every value validated with zod; errors name the row and column. |
| Hostile Excel files         | The .xlsx reader extracts cell values only (no formulas, macros or links). Unzipped size (60 MB), rows, columns and zip entries are capped while reading, so zip bombs stop early.                                                     |
| ReDoS                       | The CSV parser and validators use character loops, not regular expressions. Input length is capped first. A unit test parses hostile 5 MB inputs under a time limit.                                                                   |
| Tab freeze / DoS            | Heavy work runs in a Web Worker with progress, a Cancel button (terminates the worker) and a hard 30-second budget.                                                                                                                    |
| CSV formula injection       | Every exported cell starting with `=`, `+`, `-`, `@`, tab or CR is prefixed with `'`.                                                                                                                                                  |
| Prototype pollution         | JSON is parsed with `JSON.parse`, scanned for `__proto__` / `constructor` / `prototype` keys, then validated by a zod schema. Untrusted objects are never merged into existing objects.                                                |
| Worker message tampering    | Requests and replies are validated with zod on both sides.                                                                                                                                                                             |
| Look-ahead / data integrity | Prices are only read "as of" a date; a test fails if any future price affects a result.                                                                                                                                                |
| Supply chain                | Lockfile committed; minimal dependencies; Dependabot (npm + GitHub Actions); CodeQL; `npm audit --audit-level=high` and gitleaks in CI; third-party Actions pinned to full commit SHAs; least-privilege workflow permissions.          |
| Secrets                     | None are needed. `.env*` is git-ignored, `.env.example` documents that, and gitleaks scans every push.                                                                                                                                 |

## Content Security Policy

GitHub Pages cannot set HTTP response headers, so the policy is delivered with a `<meta http-equiv="Content-Security-Policy">` tag in `index.html`:

```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:;
font-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none';
base-uri 'self'; form-action 'none'
```

- `connect-src 'self'`: the app only fetches its own bundled price JSON and sample files. It never calls a market-data API at runtime.
- No inline scripts or styles are emitted by the production build (checked by an e2e test). The Vite dev server removes the meta tag only in `vite dev`, because hot reload injects inline styles.

### Known limitations of a meta-tag CSP on GitHub Pages

- **`frame-ancestors` cannot be set via `<meta>`** (browsers ignore it there), and Pages cannot send an `X-Frame-Options` header. The site can therefore be framed by other origins. The impact is low: there is no login, no state-changing action and no data held server-side, so clickjacking has nothing to steal or trigger. If you self-host, add `frame-ancestors 'none'` as an HTTP header.
- `report-uri` / `report-to` and `sandbox` are also ignored in meta tags.
- Other security headers (HSTS is provided by github.io; `Referrer-Policy` is approximated with `<meta name="referrer" content="no-referrer">`; `Permissions-Policy`, `Cross-Origin-Opener-Policy`) cannot be configured on Pages.

## Supported versions

Only the latest `main` branch (the deployed site) receives fixes.
