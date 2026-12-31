import { expect, test, type Page } from '@playwright/test';

const H = 'date,symbol,side,quantity,price,fees';
const VALID = [H, '2022-03-01,SYMA,BUY,10,500,1', '2022-03-10,SYMA,SELL,5,510,1', '2022-04-01,SYMB,BUY,3,800,1'].join('\n');

async function upload(page: Page, name: string, text: string, testId = 'trades-input') {
  await page.getByTestId(testId).setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
}

async function slowManifest(page: Page, ms = 3000) {
  await page.route('**/data/prices/manifest.json', async (route) => {
    await new Promise((r) => setTimeout(r, ms));
    await route.continue().catch(() => undefined);
  });
}

test('built page ships the CSP and no inline scripts; nothing is blocked at runtime', async ({ page, request }) => {
  const html = await (await request.get('./')).text();
  expect(html).toContain('http-equiv="Content-Security-Policy"');
  expect(html).toContain("default-src 'self'");
  expect(html).toContain("object-src 'none'");
  expect(html).toContain("form-action 'none'");
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  expect(scripts.length).toBeGreaterThan(0);
  for (const s of scripts) expect(s).toMatch(/\ssrc="/);
  expect(html).not.toMatch(/\son[a-z]+=/i);

  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('./');
  await page.getByTestId('try-sample').click();
  await expect(page.getByTestId('results-title')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /dark mode/ }).click();
  expect(problems).toEqual([]);
});

test('markup inside a CSV is shown as text, never executed', async ({ page }) => {
  let dialogs = 0;
  page.on('dialog', async (d) => {
    dialogs++;
    await d.dismiss();
  });
  await page.goto('./');
  const csv = [
    `${H},id`,
    '2022-03-01,<script>alert(1)</script>,BUY,1,500,0,a',
    '2022-03-01,SYMA,BUY,1,500,0,<img src=x onerror=alert(2)>',
    '2022-03-02,SYMA,HOLD,1,500,0,"<b>bold</b>"',
  ].join('\n');
  await upload(page, 'xss.csv', csv);
  const errors = page.getByTestId('error-list');
  await expect(errors).toContainText('(got "<script>alert(1)</script');
  await expect(page.locator('main img, main b, main script')).toHaveCount(0);
  expect(dialogs).toBe(0);
});

test('extra and missing columns via the UI', async ({ page }) => {
  await page.goto('./');
  await upload(page, 'extra.csv', `${H},broker,notes\n2022-03-01,SYMA,BUY,1,500,0,zerodha,hi`);
  await expect(page.getByTestId('warning-list')).toContainText('Ignoring unknown columns: broker, notes');
  await page.getByRole('button', { name: 'Choose another file' }).click();
  await upload(page, 'missing.csv', 'date,symbol,side,quantity\n2022-03-01,SYMA,BUY,1');
  await expect(page.getByTestId('error-list')).toContainText('Missing required column: price');
  await expect(page.getByTestId('run')).toBeDisabled();
});

test('refresh mid-task returns to a clean start', async ({ page }) => {
  await slowManifest(page);
  await page.goto('./');
  await page.getByTestId('try-sample').click();
  await expect(page.getByTestId('cancel')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('try-sample')).toBeEnabled();
  await expect(page.getByTestId('cancel')).toHaveCount(0);
  await page.unroute('**/data/prices/manifest.json');
  await page.getByTestId('try-sample').click();
  await expect(page.getByTestId('results-title')).toBeVisible({ timeout: 30_000 });
});

test('double-click on Run and Run while running start a single analysis', async ({ page }) => {
  await page.goto('./');
  await upload(page, 'ok.csv', VALID);
  await expect(page.getByRole('heading', { name: 'Validation report' })).toBeVisible();
  await slowManifest(page, 1500);
  await page.getByTestId('run').dblclick();
  await expect(page.getByTestId('run')).toHaveCount(0); // replaced by the progress panel while running
  await expect(page.getByRole('progressbar', { name: 'Analysis progress' })).toBeVisible();
  await expect(page.getByTestId('results-title')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('optional prices CSV covers symbols outside the bundled data', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /Add prices for symbols without built-in prices/ }).click();
  const prices = [
    'date,symbol,close,volume',
    ...['2022-03-01', '2022-03-02', '2022-03-03'].map((d, i) => `${d},NEWCO.NS,${100 + i},1000`),
  ].join('\n');
  await upload(page, 'prices.csv', prices, 'prices-input');
  await expect(page.getByText('prices.csv')).toBeVisible();
  await upload(page, 'trades.csv', [H, '2022-03-01,NEWCO,BUY,10,100,1', '2022-03-03,NEWCO,SELL,10,102,1'].join('\n'));
  await expect(page.getByRole('heading', { name: 'Validation report' })).toBeVisible();
  await expect(page.getByText(/without price data/)).toHaveCount(0);
  await page.getByTestId('run').click();
  await expect(page.getByTestId('results-title')).toBeVisible({ timeout: 30_000 });
});

test('keyboard-only through the review options', async ({ page }) => {
  await page.goto('./');
  await upload(page, 'dups.csv', `${VALID}\n2022-04-01,SYMB,BUY,3,800,1`);
  await expect(page.getByText('1 duplicate row(s) found')).toBeVisible();
  await page.getByLabel(/Average cost/).focus();
  await page.keyboard.press('ArrowDown'); // radio group: moves selection to FIFO
  await expect(page.getByLabel(/FIFO/)).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel(/Keep them/)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByLabel(/Drop the copies/)).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('run')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('results-title')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/FIFO cost/)).toBeVisible();
});

test('every bundled price file is served as valid JSON through the real server', async ({ request }) => {
  const manifest = (await (await request.get('data/prices/manifest.json')).json()) as { symbols: string[]; index: string };
  expect(manifest.symbols.length).toBeGreaterThan(0);
  for (const sym of [...manifest.symbols, manifest.index]) {
    const res = await request.get(`data/prices/${sym.split('&').join('_')}.json`);
    expect(res.ok(), sym).toBe(true);
    const body = (await res.json()) as { symbol: string };
    expect(body.symbol, sym).toBe(sym);
  }
});

test('the sample loads every price file it needs (no skipped files)', async ({ page }) => {
  await page.goto('./');
  await page.getByTestId('try-sample').click();
  await expect(page.getByTestId('results-title')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/No price data for/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Validation report' }).click();
  await expect(page.getByText(/is invalid and was skipped|could not be loaded/)).toHaveCount(0);
});
