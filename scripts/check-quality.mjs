import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

function parseStoredZip(buf) {
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const data = buf.subarray(dataStart, dataStart + compSize);
    entries.set(name, data);
    offset = dataStart + compSize;
  }
  return entries;
}

async function comparePngBuffers(page, aBuf, bBuf) {
  return page.evaluate(async ([a, b]) => {
    const load = src => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = 'data:image/png;base64,' + src;
    });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    if (ia.width !== ib.width || ia.height !== ib.height) {
      return { sameSize: false, aWidth: ia.width, aHeight: ia.height, bWidth: ib.width, bHeight: ib.height };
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
      if (d > 2) differingPixels++;
      totalDiff += d;
    }
    return {
      sameSize: true,
      width: ia.width,
      height: ia.height,
      meanDiff: totalDiff / pixels,
      diffPct: (differingPixels / pixels) * 100,
    };
  }, [aBuf.toString('base64'), bBuf.toString('base64')]);
}

const server = await createServer({ server: { host: '127.0.0.1', port: 5197, hmr: false } });
let browser;
try {
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });

  // 1. Weak-hardware auto detection starts directly in low mode
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    await p.addInitScript(() => {
      Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 2 });
      Object.defineProperty(navigator, 'deviceMemory', { get: () => 2 });
    });
    await p.goto(`${base}/editor`, { waitUntil: 'networkidle' });
    await p.waitForSelector('#model-view canvas');
    assert.equal(await p.locator('#quality-mode').inputValue(), 'auto');
    assert.equal(await p.locator('#model-view canvas').getAttribute('data-quality'), 'low');
    await ctx.close();
  }

  // 2. Manual Quality persistence, EN/RU/UZ labels, and High vs Low exports on /editor
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.goto(`${base}/editor`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelectorAll('.loaded').length === 4, {}, { timeout: 120000 });

  // Frame-time probe on SwiftShader settles Auto -> low
  await page.waitForFunction(() => document.querySelector('#model-view canvas')?.getAttribute('data-quality') === 'low', {}, { timeout: 15000 });

  // Check EN / RU / UZ labels + no overflow at desktop & mobile
  const expectedLabels = {
    en: { label: 'Quality', auto: 'Auto', high: 'High', low: 'Low' },
    ru: { label: 'Качество', auto: 'Авто', high: 'Высокое', low: 'Низкое' },
    uz: { label: 'Sifat', auto: 'Avto', high: 'Yuqori', low: 'Past' },
  };
  for (const [lang, exp] of Object.entries(expectedLabels)) {
    await page.locator('.language-control select').selectOption(lang);
    await page.waitForFunction(l => document.documentElement.lang === l, lang);
    const texts = await page.evaluate(() => ({
      label: document.querySelector('.quality-control span')?.textContent?.trim(),
      auto: document.querySelector('#quality-mode option[value="auto"]')?.textContent?.trim(),
      high: document.querySelector('#quality-mode option[value="high"]')?.textContent?.trim(),
      low: document.querySelector('#quality-mode option[value="low"]')?.textContent?.trim(),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    }));
    assert.deepEqual(texts, { ...exp, overflow: false }, `Editor i18n mismatch for ${lang}`);
  }
  await page.locator('.language-control select').selectOption('en');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Editor 390px overflow');
  await page.setViewportSize({ width: 1440, height: 1000 });

  // Switch to High, verify persistence, export room-view.png and plan PNG
  await page.locator('#quality-mode').selectOption('high');
  assert.equal(await page.evaluate(() => localStorage.getItem('nopple_quality_mode')), 'high');
  assert.equal(await page.locator('#model-view canvas').getAttribute('data-quality'), 'high');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelectorAll('.loaded').length === 4, {}, { timeout: 120000 });
  assert.equal(await page.locator('#quality-mode').inputValue(), 'high');
  assert.equal(await page.locator('#model-view canvas').getAttribute('data-quality'), 'high');

  await page.locator('#share-export-toggle').click();
  const [highPlanDl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="plan"]').click()]);
  const highPlan = await readFile(await highPlanDl.path());
  await page.locator('#share-export-toggle').click();
  const [highRoomDl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="room"]').click()]);
  const highRoom = await readFile(await highRoomDl.path());

  // Switch to Low, verify persistence & export identical room-view.png and plan PNG
  await page.locator('#quality-mode').selectOption('low');
  assert.equal(await page.evaluate(() => localStorage.getItem('nopple_quality_mode')), 'low');
  assert.equal(await page.locator('#model-view canvas').getAttribute('data-quality'), 'low');
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

  await page.locator('#share-export-toggle').click();
  const [lowPlanDl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="plan"]').click()]);
  const lowPlan = await readFile(await lowPlanDl.path());
  await page.locator('#share-export-toggle').click();
  const [lowRoomDl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="room"]').click()]);
  const lowRoom = await readFile(await lowRoomDl.path());

  assert.equal(highPlan.equals(lowPlan), true, '/editor plan PNG differs between High and Low');
  const editorRoomDiff = await comparePngBuffers(page, highRoom, lowRoom);
  console.log('/editor room-view.png High vs Low:', editorRoomDiff);
  assert.ok(editorRoomDiff.sameSize && editorRoomDiff.meanDiff <= 0.5 && editorRoomDiff.diffPct <= 0.5, `Editor room export differs: ${JSON.stringify(editorRoomDiff)}`);

  // 3. /advanced exports (Plan PNG, Plan PDF, 3D image PNG, Home package ZIP) identical in High and Low
  await page.goto(`${base}/advanced`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#pane-3d canvas');

  // Check EN/RU/UZ on /advanced as well
  for (const [lang, exp] of Object.entries(expectedLabels)) {
    await page.locator('.language-control select').selectOption(lang);
    await page.waitForFunction(l => document.documentElement.lang === l, lang);
    const texts = await page.evaluate(() => ({
      label: document.querySelector('label[for="quality-mode"]')?.textContent?.trim(),
      auto: document.querySelector('#quality-mode option[value="auto"]')?.textContent?.trim(),
      high: document.querySelector('#quality-mode option[value="high"]')?.textContent?.trim(),
      low: document.querySelector('#quality-mode option[value="low"]')?.textContent?.trim(),
    }));
    assert.deepEqual(texts, exp, `/advanced i18n mismatch for ${lang}`);
  }
  await page.locator('.language-control select').selectOption('en');

  const captureAdvancedExports = async mode => {
    await page.locator('#quality-mode').selectOption(mode);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.equal(await page.locator('#pane-3d canvas').getAttribute('data-quality'), mode);

    await page.locator('#btn-delivery').click();
    await page.locator('#delivery-dialog[open]').waitFor();

    const [pngDl] = await Promise.all([page.waitForEvent('download'), page.locator('#export-png').click()]);
    const planPng = await readFile(await pngDl.path());

    const [pdfDl] = await Promise.all([page.waitForEvent('download'), page.locator('#export-pdf').click()]);
    const planPdf = await readFile(await pdfDl.path());

    const [img3dDl] = await Promise.all([page.waitForEvent('download'), page.locator('#export-3d').click()]);
    const img3d = await readFile(await img3dDl.path());

    const [zipDl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('#delivery-package').click()]);
    const zip = await readFile(await zipDl.path());
    await page.locator('#delivery-dialog [data-close]').click();

    return { planPng, planPdf, img3d, zip };
  };

  const advHigh = await captureAdvancedExports('high');
  const advLow = await captureAdvancedExports('low');

  assert.equal(advHigh.planPng.equals(advLow.planPng), true, '/advanced Plan PNG differs between High and Low');
  assert.equal(advHigh.planPdf.equals(advLow.planPdf), true, '/advanced Plan PDF differs between High and Low');

  const img3dDiff = await comparePngBuffers(page, advHigh.img3d, advLow.img3d);
  console.log('/advanced 3D PNG High vs Low:', img3dDiff);
  assert.ok(img3dDiff.sameSize && img3dDiff.meanDiff <= 0.5 && img3dDiff.diffPct <= 0.5, `3D image export differs: ${JSON.stringify(img3dDiff)}`);

  const zipHighEntries = parseStoredZip(advHigh.zip);
  const zipLowEntries = parseStoredZip(advLow.zip);
  assert.deepEqual([...zipHighEntries.keys()], [...zipLowEntries.keys()], 'ZIP entry list mismatch');
  for (const [name, highData] of zipHighEntries.entries()) {
    const lowData = zipLowEntries.get(name);
    if (name.startsWith('views/') && name.endsWith('.png')) {
      const diff = await comparePngBuffers(page, highData, lowData);
      console.log(`ZIP ${name} High vs Low:`, diff);
      assert.ok(diff.sameSize && diff.meanDiff <= 0.5 && diff.diffPct <= 0.5, `ZIP image ${name} differs: ${JSON.stringify(diff)}`);
    } else {
      assert.equal(highData.equals(lowData), true, `ZIP entry ${name} differs between High and Low`);
    }
  }

  assert.deepEqual(errors, []);
  console.log('Adaptive quality check passed.');
  await ctx.close();
} finally {
  await browser?.close();
  await server.close();
}
