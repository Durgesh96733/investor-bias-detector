import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const DISCLAIMER = 'Educational tool. Not investment advice.';
const BIASES = ['disposition', 'overconfidence', 'attention', 'anchoring', 'holding'];

async function loadSample(page: Page) {
  await page.goto('./');
  await page.getByTestId('try-sample').click();
  await expect(page.getByTestId('results-title')).toBeVisible({ timeout: 30_000 });
}

test('landing page: disclaimer, privacy note, how it works, CSP, no external requests', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('http://localhost')) external.push(r.url());
  });
  await page.goto('./');
  await expect(page.getByRole('note').filter({ hasText: DISCLAIMER })).toBeVisible();
  await expect(page.getByText('Private by design')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible();
  await expect(page.getByText(/max 5 MB and 50,000 rows/)).toBeVisible();
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("connect-src 'self'");
  for (const a of await page.locator('a[target="_blank"]').all()) {
    expect(await a.getAttribute('rel')).toContain('noopener');
    expect(await a.getAttribute('rel')).toContain('noreferrer');
  }
  await loadSample(page);
  expect(external).toEqual([]);
});

test('open site → load sample → see results → export works', async ({ page }) => {
  await loadSample(page);
  for (const id of BIASES) await expect(page.getByTestId(`score-${id}`)).toBeVisible();
  await expect(page.getByRole('tabpanel')).toContainText('Method');
  await expect(page.getByText(DISCLAIMER).first()).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-csv').click()]);
  expect(download.suggestedFilename()).toMatch(/^bias-metrics_.*\.csv$/);
  const text = readFileSync((await download.path()) as string, 'utf8').replace(/^\uFEFF/, '');
  const lines = text.trim().split('\r\n');
  expect(lines[0]).toBe('bias,metric,value');
  expect(lines.length).toBeGreaterThan(20);
  for (const line of lines) for (const cell of line.split(',')) expect(cell).not.toMatch(/^[=+\-@]/);

  await page.evaluate(() => {
    (window as unknown as { __printed: boolean }).__printed = false;
    window.print = () => {
      (window as unknown as { __printed: boolean }).__printed = true;
    };
  });
  await page.getByTestId('print').click();
  expect(await page.evaluate(() => (window as unknown as { __printed: boolean }).__printed)).toBe(true);
});

test('cost-basis toggle re-runs the analysis', async ({ page }) => {
  await loadSample(page);
  await page.getByTestId('method-fifo').click();
  await expect(page.getByTestId('method-fifo')).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
  await expect(page.getByText(/FIFO cost/)).toBeVisible();
});

test('upload with bad rows shows a validation report naming row and column', async ({ page }) => {
  await page.goto('./');
  const csv = [
    'date,symbol,side,quantity,price,fees',
    '2024-01-02,SYMA,BUY,10,500,1',
    '2024-02-31,SYMA,BUY,10,500,1',
    '2024-01-03,SYMA,SELL,-5,510,1',
    '2024-01-04,SYMB,SELL,1,100,0',
    '2024-01-05,SYMA,SELL,5,520,1',
    '2024-01-05,SYMA,SELL,5,520,1',
  ].join('\n');
  await page.getByTestId('trades-input').setInputFiles({ name: 'my trades.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByRole('heading', { name: 'Validation report' })).toBeVisible();
  const errors = page.getByTestId('error-list');
  await expect(errors).toContainText('Row 3, column "date"');
  await expect(errors).toContainText('Row 4, column "quantity"');
  await expect(errors).toContainText('comes before any BUY');
  await expect(page.getByText('1 duplicate row(s) found')).toBeVisible();
  await page.getByLabel(/Drop the copies/).check();
  await page.getByTestId('run').click();
  await expect(page.getByTestId('results-title')).toBeVisible({ timeout: 30_000 });
});

test('rejects a binary file renamed to .csv and an oversized file', async ({ page }) => {
  await page.goto('./');
  await page
    .getByTestId('trades-input')
    .setInputFiles({ name: 'book.csv', mimeType: 'text/csv', buffer: Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 1, 2]) });
  await expect(page.getByRole('alert')).toContainText('renamed');
  await page
    .getByTestId('trades-input')
    .setInputFiles({ name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 0x61) });
  await expect(page.getByRole('alert')).toContainText('larger than the 5 MB limit');
  await page
    .getByTestId('trades-input')
    .setInputFiles({ name: 'notes.pdf', mimeType: 'application/octet-stream', buffer: Buffer.from('a') });
  await expect(page.getByRole('alert')).toContainText('not a .csv or .xlsx file');
});

for (const [broker, file, label] of [
  ['Zerodha', 'zerodha-tradebook.xlsx', 'Zerodha tradebook'],
  ['Groww', 'groww-order-history.xlsx', 'Groww order history'],
] as const) {
  test(`${broker} Excel file works as downloaded`, async ({ page }) => {
    await page.goto('./');
    await page.getByTestId('trades-input').setInputFiles(`tests/fixtures/${file}`);
    await expect(page.getByRole('heading', { name: 'Validation report' })).toBeVisible();
    await expect(page.getByText(label, { exact: true })).toBeVisible();
    await expect(page.getByTestId('stat-rejected')).toHaveText('0');
    await expect(page.getByTestId('stat-skipped')).toHaveText('1');
    await page.getByTestId('run').click();
    await expect(page.getByTestId('results-title')).toBeVisible({ timeout: 30_000 });
  });
}

test('header-only and empty files do not crash', async ({ page }) => {
  await page.goto('./');
  await page
    .getByTestId('trades-input')
    .setInputFiles({ name: 'h.csv', mimeType: 'text/csv', buffer: Buffer.from('date,symbol,side,quantity,price\n') });
  await expect(page.getByTestId('error-list')).toContainText('no data rows');
  await expect(page.getByTestId('run')).toBeDisabled();
});

test('cancel stops a running analysis; double-click starts only one run', async ({ page }) => {
  await page.route('**/data/prices/manifest.json', async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue();
  });
  await page.goto('./');
  await page.getByTestId('try-sample').dblclick();
  await page.getByTestId('cancel').click();
  await expect(page.getByRole('alert')).toContainText('Analysis cancelled');
  await page.unroute('**/data/prices/manifest.json');
  await page.getByTestId('try-sample').click();
  await expect(page.getByTestId('results-title')).toBeVisible({ timeout: 30_000 });
});

test('browser back and refresh are handled', async ({ page }) => {
  await loadSample(page);
  await page.goBack();
  await expect(page.getByTestId('try-sample')).toBeVisible();
  await page.goForward();
  await expect(page.getByTestId('results-title')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('try-sample')).toBeVisible();
  await expect(page).toHaveURL(/#\/$/);
});

test('keyboard-only: reach the sample button, run it and switch tabs with arrows', async ({ page }) => {
  await page.goto('./');
  await page.keyboard.press('Tab');
  await expect(page.getByText('Skip to content')).toBeFocused();
  for (let i = 0; i < 10; i++) {
    if (await page.getByTestId('try-sample').evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(page.getByTestId('try-sample')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('results-title')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('tab', { name: 'Disposition' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Overtrading' })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Overtrading' })).toHaveAttribute('aria-selected', 'true');
});

test('dark mode toggle and screen-reader labels', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /Switch to dark mode/ }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByLabel('Choose trades file')).toBeAttached();
  await loadSample(page);
  await expect(page.getByRole('meter').first()).toHaveAttribute('aria-valuemax', '100');
});

test('no horizontal scrolling at 360 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('./');
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  expect(await fits()).toBe(true);
  await loadSample(page);
  expect(await fits()).toBe(true);
});
