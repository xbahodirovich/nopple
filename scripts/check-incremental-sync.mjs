import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

async function comparePngDataUrls(page, aBase64, bBase64) {
  return page.evaluate(async ([a, b]) => {
    const load = src => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = 'data:image/png;base64,' + src;
    });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    if (ia.width !== ib.width || ia.height !== ib.height) {
      return { sameSize: false, width: ia.width, height: ia.height };
    }
    const ca = document.createElement('canvas');
    ca.width = ia.width;
    ca.height = ia.height;
    const cb = document.createElement('canvas');
    cb.width = ib.width;
    cb.height = ib.height;
    const ctxa = ca.getContext('2d');
    const ctxb = cb.getContext('2d');
    ctxa.drawImage(ia, 0, 0);
    ctxb.drawImage(ib, 0, 0);
    const da = ctxa.getImageData(0, 0, ia.width, ia.height).data;
    const db = ctxb.getImageData(0, 0, ib.width, ib.height).data;
    let totalDiff = 0;
    let differingPixels = 0;
    const pixels = ia.width * ia.height;
    for (let i = 0; i < da.length; i += 4) {
      const d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]));
      if (d > 4) differingPixels++;
      totalDiff += d;
    }
    return {
      sameSize: true,
      meanDiff: totalDiff / pixels,
      diffPct: (differingPixels / pixels) * 100,
    };
  }, [aBase64, bBase64]);
}

const SMOKE = process.argv.includes('--smoke') || process.env.SMOKE === '1';

async function runEditorSequence(browser, base, query, smoke) {
  const page = await browser.newPage({ viewport: smoke ? { width: 1280, height: 760 } : { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.goto(`${base}/editor${query}`, { waitUntil: 'networkidle' });
  if (smoke) {
    await page.waitForSelector('#model-view canvas');
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  } else {
    await page.waitForFunction(() => document.querySelectorAll('.loaded').length === 4, {}, { timeout: 120000 });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  }

  const snapshots = new Map();
  const snapModel = async key => {
    await page.locator('#model-view').scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const buf = await page.locator('#model-view canvas').screenshot();
    snapshots.set(key, buf.toString('base64'));
  };

  await snapModel('initial');
  await page.locator('#share-export-toggle').click();
  const [initialRoomDl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="room"]').click()]);
  const initialRoom = await readFile(await initialRoomDl.path());

  const selectTarget = async val => {
    await page.locator('[data-rail="rooms"]').click();
    await page.locator('#target-picker').selectOption(val);
    await page.locator('[data-rail="prompt"]').click();
  };

  // 1. Safe op: sunlight elevation
  await page.locator('[data-rail="finishes"]').click();
  await page.locator('#sunlight').evaluate(el => {
    el.value = '18';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await snapModel('sunlight');

  // 2. Safe op: floor finish
  await selectTarget('room:living');
  await page.locator('#request').fill('make the floor dark oak');
  await page.locator('#edit-form button[type="submit"]').click();
  await page.locator('#review[open]').waitFor();
  await page.locator('#apply').click();
  await page.locator('#review').waitFor({ state: 'hidden' });
  await snapModel('floor');

  if (!smoke) {
    // 3. Safe op: wall color
    await selectTarget('room:living');
    await page.locator('#request').fill('paint the wall blue');
    await page.locator('#edit-form button[type="submit"]').click();
    await page.locator('#review[open]').waitFor();
    await page.locator('#apply').click();
    await page.locator('#review').waitFor({ state: 'hidden' });
    await snapModel('wall');

    // 4. Safe op: single furniture item color
    await selectTarget('object:main_sofa');
    await page.locator('#request').fill('make it green');
    await page.locator('#edit-form button[type="submit"]').click();
    await page.locator('#review[open]').waitFor();
    await page.locator('#apply').click();
    await page.locator('#review').waitFor({ state: 'hidden' });
    await snapModel('sofa_color');
  }

  // 4b. Safe furniture ops: move, (rotate, scale in full), add, (remove in full)
  await selectTarget('object:coffee_table');
  await page.locator('#request').fill('move it 0.4m right');
  await page.locator('#edit-form button[type="submit"]').click();
  await page.locator('#review[open]').waitFor();
  await page.locator('#apply').click();
  await page.locator('#review').waitFor({ state: 'hidden' });
  await snapModel('furniture_move');

  if (!smoke) {
    await selectTarget('object:lounge_chair');
    await page.locator('#request').fill('rotate 45 degrees');
    await page.locator('#edit-form button[type="submit"]').click();
    await page.locator('#review[open]').waitFor();
    await page.locator('#apply').click();
    await page.locator('#review').waitFor({ state: 'hidden' });
    await snapModel('furniture_rotate');

    await selectTarget('object:main_sofa');
    await page.locator('#request').fill('make it 20% larger');
    await page.locator('#edit-form button[type="submit"]').click();
    await page.locator('#review[open]').waitFor();
    await page.locator('#apply').click();
    await page.locator('#review').waitFor({ state: 'hidden' });
    await snapModel('furniture_scale');

    await selectTarget('room:living');
    await page.locator('#request').fill('add a chair here');
    await page.locator('#edit-form button[type="submit"]').click();
    await page.locator('#review[open]').waitFor();
    await page.locator('#apply').click();
    await page.locator('#review').waitFor({ state: 'hidden' });
    await snapModel('furniture_add');

    await selectTarget('object:dining_chair_0_a');
    await page.locator('#request').fill('remove it');
    await page.locator('#edit-form button[type="submit"]').click();
    await page.locator('#review[open]').waitFor();
    await page.locator('#apply').click();
    await page.locator('#review').waitFor({ state: 'hidden' });
    await snapModel('furniture_remove');
  }

  // 5. Export plan PNG & room view reflecting safe edits
  await page.locator('#share-export-toggle').click();
  const [planDl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="plan"]').click()]);
  const planPng = await readFile(await planDl.path());
  await page.locator('#share-export-toggle').click();
  const [roomDl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="room"]').click()]);
  const roomPng = await readFile(await roomDl.path());
  assert.equal(roomPng.equals(initialRoom), false, 'Room view export did not reflect safe edits');

  // 6. Undo restores previous step visual
  await page.locator('#undo').click();
  await snapModel('undo');

  if (!smoke) {
    // 7. Safe op: finish preset button (updates rooms, walls, furniture & sun together)
    await page.locator('[data-rail="finishes"]').click();
    await page.locator('[data-finish="light_stone"]').click();
    await snapModel('finish_preset');
  }

  assert.deepEqual(errors, []);
  return { page, snapshots, planPng, roomPng };
}

const server = await createServer({ server: { host: '127.0.0.1', port: 5196, hmr: false } });
let browser;
try {
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });

  const incremental = await runEditorSequence(browser, base, '', SMOKE);
  const fullRebuild = await runEditorSequence(browser, base, '?fullrebuild=1', SMOKE);

  const steps = SMOKE
    ? ['initial', 'sunlight', 'floor', 'furniture_move', 'undo']
    : ['initial', 'sunlight', 'floor', 'wall', 'sofa_color', 'furniture_move', 'furniture_rotate', 'furniture_scale', 'furniture_add', 'furniture_remove', 'undo', 'finish_preset'];

  for (const step of steps) {
    const diff = await comparePngDataUrls(incremental.page, incremental.snapshots.get(step), fullRebuild.snapshots.get(step));
    assert.equal(diff.sameSize, true, `Canvas size mismatch at ${step}`);
    console.log(`editor ${step}: meanDiff=${diff.meanDiff.toFixed(3)}, diffPct=${diff.diffPct.toFixed(3)}%`);
    assert.ok(diff.meanDiff <= 2.0 && diff.diffPct <= 2.0, `Visual mismatch at ${step}: meanDiff=${diff.meanDiff.toFixed(3)}, diffPct=${diff.diffPct.toFixed(3)}%`);
  }

  assert.equal(incremental.planPng.equals(fullRebuild.planPng), true, 'Exported plan PNG mismatch between incremental and full rebuild');
  const roomExportDiff = await comparePngDataUrls(
    incremental.page,
    incremental.roomPng.toString('base64'),
    fullRebuild.roomPng.toString('base64'),
  );
  console.log(`editor roomExport: meanDiff=${roomExportDiff.meanDiff.toFixed(3)}, diffPct=${roomExportDiff.diffPct.toFixed(3)}%`);
  assert.ok(roomExportDiff.meanDiff <= 1.5 && roomExportDiff.diffPct <= 6.0, `Exported room view mismatch: ${JSON.stringify(roomExportDiff)}`);

  if (!SMOKE) {
    // Also verify lighting preset (update_lighting), manual sun, undo and redo on /advanced
    const runAdvancedUndoRedo = async query => {
      const p = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      await p.goto(`${base}/advanced${query}`, { waitUntil: 'networkidle' });
      await p.locator('#cad-file-toggle').click();
      await p.locator('#btn-new-home').click();
      await p.locator('[data-starter="courtyard"]').click();
      await p.locator('#brief-next').click();
      await p.locator('#brief-confirm').check();
      await p.locator('#brief-next').click();
      await p.locator('.brief-dialog').waitFor({ state: 'hidden' });
      await p.waitForFunction(() => JSON.parse(localStorage.getItem('mopple_editor_project') ?? 'null')?.project.id);
      await p.locator('#ai-prompt-input').fill('warm cozy lighting');
      await p.locator('#btn-ai-submit').click();
      await p.locator('#change-review[open]').waitFor();
      await p.locator('#change-apply').click();
      await p.locator('#change-review').waitFor({ state: 'hidden' });
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const lighting = (await p.locator('#pane-3d canvas').screenshot()).toString('base64');
      await p.locator('#sun-mode').evaluate(el => { el.value = 'manual'; el.dispatchEvent(new Event('change', { bubbles: true })); });
      await p.locator('#sun-elevation').evaluate(el => { el.value = '15'; el.dispatchEvent(new Event('change', { bubbles: true })); });
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const edited = (await p.locator('#pane-3d canvas').screenshot()).toString('base64');
      await p.locator('#btn-undo').click();
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const undone = (await p.locator('#pane-3d canvas').screenshot()).toString('base64');
      await p.locator('#btn-redo').click();
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const redone = (await p.locator('#pane-3d canvas').screenshot()).toString('base64');
      return { p, lighting, edited, undone, redone };
    };

    const advInc = await runAdvancedUndoRedo('');
    const advFull = await runAdvancedUndoRedo('?fullrebuild=1');
    for (const k of ['lighting', 'edited', 'undone', 'redone']) {
      const diff = await comparePngDataUrls(advInc.p, advInc[k], advFull[k]);
      console.log(`advanced ${k}: meanDiff=${diff.meanDiff.toFixed(3)}, diffPct=${diff.diffPct.toFixed(3)}%`);
      assert.ok(diff.meanDiff <= 2.0 && diff.diffPct <= 2.0, `/advanced ${k} mismatch: ${JSON.stringify(diff)}`);
    }
  }

  console.log(`Incremental sync ${SMOKE ? 'smoke ' : ''}check passed.`);
} finally {
  await browser?.close();
  await server.close();
}
