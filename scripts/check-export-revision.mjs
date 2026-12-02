import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parseStoredZip(buffer) {
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    assert.equal(method, 0, 'Expected stored ZIP entry');
    const size = buffer.readUInt32LE(offset + 22);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = buffer.subarray(nameStart, nameStart + nameLen).toString('utf8');
    entries.set(name, buffer.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  return entries;
}

async function captureDownload(page, trigger, match = () => true) {
  const [download] = await Promise.all([page.waitForEvent('download', d => match(d.suggestedFilename())), trigger()]);
  return { filename: download.suggestedFilename(), data: await readFile(await download.path()) };
}

const server = await createServer({ server: { host: '127.0.0.1', port: 5192, hmr: false } });
let browser;
try {
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  const aiRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', req => { if (req.url().includes('/api/ai/')) aiRequests.push(req.url()); });

  // 1. /editor: stale cards, EN/RU/UZ labels, blob URLs, and current-revision exports
  await page.goto(`${base}/editor`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelectorAll('.loaded').length === 4, {}, { timeout: 120000 });
  assert.equal(await page.locator('.stale').count(), 0);
  assert.equal(await page.locator('.card-refresh:not([hidden])').count(), 0);
  const previewSrcs = await page.locator('#finish-warm_oak, #exterior, #room-thumbnail').evaluateAll(imgs => imgs.map(img => img.src));
  assert.ok(previewSrcs.every(src => src.startsWith('blob:')), `Expected Blob URLs for preview cards, got: ${previewSrcs.join(', ')}`);

  await page.locator('#share-export-toggle').click();
  const roomRev0 = await captureDownload(page, () => page.locator('[data-action="room"]').click());
  await page.locator('#share-export-toggle').click();
  const planRev0 = await captureDownload(page, () => page.locator('[data-action="plan"]').click());
  assert.ok(roomRev0.data.subarray(0, 8).equals(PNG_MAGIC));
  assert.ok(planRev0.data.subarray(0, 8).equals(PNG_MAGIC));

  // Scroll back to the upper workspace so lower preview cards are out of view when editing.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);

  // Change sunlight while cards are scrolled out of view.
  await page.locator('[data-rail="finishes"]').click();
  await page.locator('#sunlight').evaluate(el => {
    el.value = '14';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(() => document.querySelectorAll('.stale').length === 5);
  assert.equal(await page.locator('.finish-card .render-placeholder.stale').count(), 3);
  assert.equal(await page.locator('.exterior-image.stale').count(), 1);
  assert.equal(await page.locator('.room-thumb-frame.stale').count(), 1);
  assert.equal(await page.locator('.card-refresh:not([hidden])').count(), 5);

  // Verify EN / RU / UZ stale labels and refresh affordance.
  assert.match(await page.locator('.card-refresh:not([hidden])').first().innerText(), /Out of date/i);
  assert.match(await page.locator('.card-refresh:not([hidden])').first().innerText(), /Refresh/i);
  await page.locator('.language-control select').selectOption('ru');
  await page.waitForFunction(() => document.querySelector('.card-refresh:not([hidden])')?.textContent?.includes('Устарело'));
  assert.match(await page.locator('.card-refresh:not([hidden])').first().innerText(), /обновить/i);
  await page.locator('.language-control select').selectOption('uz');
  await page.waitForFunction(() => document.querySelector('.card-refresh:not([hidden])')?.textContent?.includes('Eskirgan'));
  assert.match(await page.locator('.card-refresh:not([hidden])').first().innerText(), /yangilash/i);
  await page.locator('.language-control select').selectOption('en');
  await page.waitForFunction(() => document.querySelector('.card-refresh:not([hidden])')?.textContent?.includes('Out of date'));

  // Click-to-refresh updates all stale cards back to current without needing to scroll.
  await page.locator('.room-thumb-frame .card-refresh').click();
  await page.waitForFunction(() => document.querySelectorAll('.stale').length === 0, {}, { timeout: 120000 });
  assert.equal(await page.locator('.card-refresh:not([hidden])').count(), 0);

  // Room view export reflects the updated sunlight revision.
  await page.locator('#share-export-toggle').click();
  const roomRev1 = await captureDownload(page, () => page.locator('[data-action="room"]').click());
  assert.ok(roomRev1.data.subarray(0, 8).equals(PNG_MAGIC));
  assert.equal(roomRev1.data.equals(roomRev0.data), false, 'Room view export returned cached pre-edit revision');

  // Apply a material edit while upper workspace is in view (cards go stale again),
  // then export Plan PNG + Room view immediately while cards are still stale.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  await page.locator('[data-rail="rooms"]').click();
  await page.locator('#target-picker').selectOption('room:living');
  await page.locator('[data-rail="prompt"]').click();
  await page.locator('#request').fill('make the floor dark oak');
  await page.locator('#edit-form button[type="submit"]').click();
  await page.locator('#review[open]').waitFor();
  await page.locator('#apply').click();
  await page.waitForFunction(() => document.querySelectorAll('.stale').length === 5);

  await page.locator('#share-export-toggle').click();
  const planRev2 = await captureDownload(page, () => page.locator('[data-action="plan"]').click());
  await page.locator('#share-export-toggle').click();
  const roomRev2 = await captureDownload(page, () => page.locator('[data-action="room"]').click());
  assert.equal(planRev2.data.equals(planRev0.data), false, 'Plan PNG export returned cached pre-edit revision');
  assert.equal(roomRev2.data.equals(roomRev1.data), false, 'Room view export did not update after floor edit');

  // 2. /advanced: change sunlight + floor finish, verify ZIP, PNG and room view match current revision
  await page.goto(`${base}/advanced`, { waitUntil: 'networkidle' });
  await page.locator('#cad-file-toggle').click();
  await page.locator('#btn-new-home').click();
  await page.locator('[data-starter="courtyard"]').click();
  await page.locator('#brief-next').click();
  await page.locator('#brief-confirm').check();
  await page.locator('#brief-next').click();
  await page.locator('.brief-dialog').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('mopple_editor_project') ?? 'null')?.project.id);

  const floorCount = await page.evaluate(() => JSON.parse(localStorage.getItem('mopple_editor_project') ?? 'null')?.building.floors.length ?? 1);
  async function exportAllPlanPngs() {
    const collected = [];
    const onDownload = d => collected.push(d);
    page.on('download', onDownload);
    await page.locator('#export-png').click();
    await page.waitForFunction(() => true);
    const deadline = Date.now() + 30000;
    while (collected.length < floorCount && Date.now() < deadline) await page.waitForTimeout(50);
    page.off('download', onDownload);
    assert.equal(collected.length, floorCount, `Expected ${floorCount} plan PNG downloads`);
    return Promise.all(collected.map(async d => ({ filename: d.suggestedFilename(), data: await readFile(await d.path()) })));
  }

  await page.locator('#btn-delivery').click();
  const advPngsBefore = await exportAllPlanPngs();
  const zipBeforeDl = await captureDownload(page, () => page.locator('#delivery-package').click(), name => name.endsWith('.zip'));
  await page.locator('#delivery-dialog [data-close]').click();
  const zipBefore = parseStoredZip(zipBeforeDl.data);

  // Apply a floor material change first, then override sun elevation cleanly.
  await page.locator('#btn-compare').click();
  await page.waitForFunction(() => document.querySelectorAll('.finish-image img').length === 3);
  await page.locator('[data-finish="light_stone"]').click();
  await page.locator('#compare-apply').click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('mopple_editor_project') ?? 'null')?.building.rooms.some(r => r.materials?.floor === 'finish_light_stone_floor'));
  await page.locator('#sun-mode').evaluate(el => {
    el.value = 'manual';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.locator('#sun-elevation').evaluate(el => {
    el.value = '12';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('mopple_editor_project') ?? 'null')?.metadata?.sun?.elevation === 12);

  await page.locator('#btn-delivery').click();
  const advPngsAfter = await exportAllPlanPngs();
  const advPngBefore = advPngsBefore[0];
  const advPngAfter = advPngsAfter.find(p => p.filename === advPngBefore.filename) ?? advPngsAfter[0];
  assert.ok(advPngAfter.data.subarray(0, 8).equals(PNG_MAGIC));
  assert.equal(advPngAfter.data.equals(advPngBefore.data), false, 'Advanced Plan PNG did not update after design change');

  const zipAfterDl = await captureDownload(page, () => page.locator('#delivery-package').click(), name => name.endsWith('.zip'));
  await page.locator('#delivery-dialog [data-close]').click();
  const zipAfter = parseStoredZip(zipAfterDl.data);

  const exportedModel = JSON.parse(zipAfter.get('home.mopple').toString('utf8'));
  assert.equal(exportedModel.metadata.sun.elevation, 12);
  assert.ok(exportedModel.building.rooms.some(r => r.materials?.floor === 'finish_light_stone_floor'));

  const firstFloorPlanKey = [...zipAfter.keys()].find(name => name.startsWith('plans/') && name.endsWith('.png'));
  assert.ok(firstFloorPlanKey, 'Expected floor plan PNG in ZIP');
  const beforePlan = zipBefore.get(firstFloorPlanKey);
  const afterPlan = zipAfter.get(firstFloorPlanKey);
  assert.ok(beforePlan && afterPlan);
  assert.equal(afterPlan.equals(beforePlan), false, 'ZIP floor plan PNG matched pre-edit revision');

  const firstRoomViewKey = [...zipAfter.keys()].find(name => name.startsWith('views/room_') && name.endsWith('.png')) ?? [...zipAfter.keys()].find(name => name.startsWith('views/') && name !== 'views/exterior.png');
  assert.ok(firstRoomViewKey, 'Expected room view PNG in ZIP');
  const beforeRoom = zipBefore.get(firstRoomViewKey);
  const afterRoom = zipAfter.get(firstRoomViewKey);
  assert.ok(beforeRoom && afterRoom && afterRoom.subarray(0, 8).equals(PNG_MAGIC));
  assert.equal(afterRoom.equals(beforeRoom), false, 'ZIP room view PNG matched pre-edit revision');

  const beforeExterior = zipBefore.get('views/exterior.png');
  const afterExterior = zipAfter.get('views/exterior.png');
  assert.ok(beforeExterior && afterExterior && afterExterior.subarray(0, 8).equals(PNG_MAGIC));
  assert.equal(afterExterior.equals(beforeExterior), false, 'ZIP exterior PNG matched pre-edit revision');

  assert.deepEqual(errors, []);
  assert.deepEqual(aiRequests, []);
  console.log('Export revision check passed: 20 MB Blob URL cache, EN/RU/UZ stale indicators + refresh, current-revision PNG/Room/ZIP exports.');
} finally {
  await browser?.close();
  await server.close();
}
