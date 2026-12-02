import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 5186, hmr: false } });
let browser;

try {
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
  await mkdir('.impeccable/review/v2', { recursive: true });

  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });

  // 1. Permanent Dots & Lines 3D House + Building Sequence on Landing Page
  await page.goto(base, { waitUntil: 'networkidle' });
  const canvasBox = await page.locator('#landing-3d-canvas').boundingBox();
  assert.ok(canvasBox && canvasBox.width > 300 && canvasBox.height > 250, 'Landing 3D canvas has non-zero layout bounds');
  assert.ok((await page.locator('.hero-char').count()) > 5, 'Hero headline splits into characters cleanly');
  await page.waitForTimeout(2600);
  for (const mode of ['blueprint', 'golden', 'cutaway']) {
    await page.locator(`[data-landing-mode="${mode}"]`).click();
    assert.equal(await page.locator(`[data-landing-mode="${mode}"]`).getAttribute('aria-pressed'), 'true');
  }
  await page.waitForTimeout(250);
  await page.screenshot({ path: '.impeccable/review/v2/landing-desktop.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Landing 1440px horizontal overflow');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: '.impeccable/review/v2/landing-mobile.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Landing 390px horizontal overflow');
  await page.setViewportSize({ width: 1440, height: 1000 });

  // 2. Planner 5D Simple Editor (/editor) + click-in-place 3D message bubble
  await page.goto(`${base}/editor`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelectorAll('.loaded').length === 4, {}, { timeout: 120000 });
  const modelBox = await page.locator('#model-view canvas').boundingBox();
  assert.ok(modelBox && modelBox.width > 200 && modelBox.height > 200);
  // Click directly on the 3D residence to trigger anchored click-in-place message popover
  await page.mouse.click(modelBox.x + modelBox.width * 0.5, modelBox.y + modelBox.height * 0.52);
  await page.locator('.selection-editor[data-anchored="true"]').waitFor();
  assert.equal(await page.locator('.selection-pin:not([hidden])').count(), 1);
  await page.screenshot({ path: '.impeccable/review/v2/editor-anchored-3d.png', fullPage: false });
  await page.locator('#selection-request').fill('make the floor oak');
  await page.locator('#selection-request').press('Enter');
  await page.locator('#review[open]').waitFor();
  await page.locator('#discard').click();
  await page.locator('[data-catalog-add="sofa"]').click();
  await page.locator('#quick-object-actions:not([hidden])').waitFor();
  await page.locator('#quick-rotate-45').click();
  await page.locator('[data-rail="finishes"]').click();
  await page.locator('[data-drawer-pane="finishes"]:not([hidden])').waitFor();
  await page.locator('[data-rail="furnish"]').click();
  await page.screenshot({ path: '.impeccable/review/v2/editor-desktop.png', fullPage: false });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Editor 1440px horizontal overflow');

  await page.locator('#quick-delete-item').click();
  assert.equal(await page.locator('#undo').isEnabled(), true);
  await page.locator('#undo').click();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  await page.screenshot({ path: '.impeccable/review/v2/editor-mobile.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Editor 390px horizontal overflow');
  await page.setViewportSize({ width: 1440, height: 1000 });

  // 3. Pro CAD Studio (/advanced) — Default Courtyard House = exact match with Editor, plus CAD Ruler, Snap & DXF export
  await page.goto(`${base}/advanced`, { waitUntil: 'networkidle' });
  assert.equal(await page.locator('#project-title').inputValue(), 'Your home');
  assert.equal(await page.locator('.layer-item[data-type="room"]').count(), 13);
  await page.locator('#pane-2d canvas').waitFor();
  await page.locator('#pane-3d canvas').waitFor();

  await page.locator('#cad-snap-toggle').click();
  assert.equal(await page.locator('#cad-snap-toggle').getAttribute('aria-pressed'), 'false');
  assert.match(await page.locator('#cad-snap-readout').textContent(), /Snap: Off/);
  await page.locator('#cad-snap-toggle').click();
  assert.equal(await page.locator('#cad-snap-toggle').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#cad-snap-readout').textContent(), /0\.10 m/);

  await page.locator('#cad-tool-measure').click();
  assert.equal(await page.locator('#cad-tool-measure').getAttribute('aria-pressed'), 'true');
  const planBox = await page.locator('#pane-2d canvas').boundingBox();
  assert.ok(planBox && planBox.width > 200);
  await page.mouse.move(planBox.x + planBox.width * 0.35, planBox.y + planBox.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(planBox.x + planBox.width * 0.65, planBox.y + planBox.height * 0.45, { steps: 6 });
  await page.mouse.up();
  assert.match(await page.locator('#cad-measure-readout').textContent(), /Tape: \d+\.\d{2} m/);

  await page.screenshot({ path: '.impeccable/review/v2/advanced-desktop.png', fullPage: false });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Advanced 1440px horizontal overflow');

  await page.locator('#cad-export-toggle').click();
  const dxfDl = page.waitForEvent('download');
  await page.locator('#export-dxf').click();
  const dxf = await dxfDl;
  assert.match(dxf.suggestedFilename(), /\.dxf$/);
  const dxfText = await readFile(await dxf.path(), 'utf8');
  assert.match(dxfText, /ENTITIES/);
  assert.match(dxfText, /A-WALL/);

  // Create share link and capture /homes & /share
  await page.locator('#cad-export-toggle').click();
  await page.locator('#share-home').click();
  await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('/share.html'));
  const shareUrl = await page.evaluate(() => navigator.clipboard.readText());

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  await page.screenshot({ path: '.impeccable/review/v2/advanced-mobile.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Advanced 390px horizontal overflow');

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/homes`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: '.impeccable/review/v2/homes-desktop.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Homes 1440px horizontal overflow');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: '.impeccable/review/v2/homes-mobile.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Homes 390px horizontal overflow');

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(shareUrl, { waitUntil: 'networkidle' });
  await page.locator('canvas').waitFor();
  await page.waitForTimeout(300);
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: '.impeccable/review/v2/share-desktop.png', fullPage: true });

  assert.deepEqual(errors, []);
  console.log('Design v2, Three.js landing, Planner 5D Simple Editor, and Pro CAD Studio checks passed.');
} finally {
  await browser?.close();
  await server.close();
}
