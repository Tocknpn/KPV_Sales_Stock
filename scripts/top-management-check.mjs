// After npm run build: node scripts/top-management-check.mjs
// No server, live credentials or remote API: Chrome talks to the demo app.
import { chromium } from 'playwright-core';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { strict as assert } from 'node:assert';

const bundle = await build({ entryPoints: ['test/helpers.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { freshApp, asAdmin, call, login } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`);
freshApp();
const created = await call(await asAdmin(), 'POST', '/users', {
  username: 'viewer', displayName: 'Viewer', password: 'demo-only', role: 'top_management',
});
assert.equal(created.status, 200);
const viewer = await login(created.json.id, 'demo-only');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: {width: 390, height: 844} });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(token => localStorage.setItem('kpv_session_token', token), viewer.token);
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== 'https://demo.invalid') return route.abort();
    if (url.pathname.startsWith('/api/')) {
      if (req.method() !== 'GET') errors.push(`${req.method()} ${url.pathname}`);
      const result = await call(viewer, 'GET', url.pathname.slice(4) + url.search);
      if (result.status !== 200) errors.push(`${result.status} ${url.pathname}`);
      return route.fulfill({status:result.status, json:result.json});
    }
    const file = {'/dist/app.js':'application/javascript','/css/app.css':'text/css'}[url.pathname];
    return route.fulfill({contentType:file || 'text/html', body:await readFile(file ? `public${url.pathname}` : 'public/index.html')});
  });
  for (const [path, ready] of Object.entries({
    '/':'#exec-branch', '/report':'#exec-branch', '/documents':'#branch-select',
    '/daily_stock':'[data-card]', '/daily_stock/MM-D01?draft=1':'#day-menu',
    '/settings/users':'#settings-logout', '/settings/sku':'[data-tab=sku]',
    '/settings/converter':'#view-root .card', '/settings/audit':'#audit-branch',
  })) {
    console.log('Checking', path);
    await page.goto('https://demo.invalid' + path, {waitUntil:'networkidle'});
    assert.deepEqual(errors, []);
    await page.waitForSelector(ready, {timeout:5000});
    assert.doesNotMatch(await page.locator('#mode-banner').textContent(), /View only|ເບິ່ງໄດ້ເທົ່ານັ້ນ/);
    if (path === '/') assert.equal(new URL(page.url()).pathname, '/dashboard');
    if (path === '/settings/users') assert.deepEqual((await page.locator('[data-menu]').evaluateAll(nodes => nodes.map(n => n.dataset.menu))).sort(), ['audit','converter','sku']);
    if (path === '/settings/converter') assert.equal(await page.locator('#view-root form').count(), 0);
    if (path === '/settings/sku') {
      await page.click('[data-tab=sku]');
      await page.waitForSelector('#sku-branch', {timeout:5000});
    }
    assert.equal(await page.locator('#add-user,#new-case,[data-step],#new-proposal,#day-footer,[data-undo],#add-sku,#import-xlsx,[data-edit-sku],[data-carried-sku]').count(), 0);
    assert.deepEqual(errors, []);
  }
} finally { await browser.close(); }