// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The page in a real browser, from opening a photo to saving the tool. These run the real tracer on drawn photos.
// Needs `npm install` and `npx playwright install chromium` once.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';

import { LENS, takePhoto } from '../helpers/camera.mjs';
import { REPO, TOKEN, fakeGitHub, photoOfTool, photoOnSheet, startBrowser, startSite } from './helpers.mjs';

const COMPUTER = { viewport: { width: 1100, height: 1000 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const TRACING_TIME = 120000; // a slow machine with one core

let site;
let browser;
before(async () => {
  [site, browser] = await Promise.all([startSite(), startBrowser()]);
});
after(async () => {
  await browser?.close();
  site?.stop();
});

/** Opens the page on a fresh device. */
async function openPage(t, { github = fakeGitHub(), ...device } = {}) {
  const context = await browser.newContext({ ...COMPUTER, serviceWorkers: 'block', ...device });
  await context.route('https://api.github.com/**', github.handle);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(site.url);
  return page;
}

const field = (page, name) => page.locator(`[data-in="${name}"]`);
const button = (page, action, value) =>
  page.locator(`[data-act="${action}"]${value === undefined ? '' : `[data-v="${value}"]`}`).first();

async function traceTool(page, photo) {
  await field(page, 'photo').setInputFiles(photo ?? (await photoOfTool(page)));
  await field(page, 'length').waitFor({ timeout: TRACING_TIME });
}

async function fill(page, values) {
  for (const [name, value] of Object.entries(values)) await field(page, name).fill(value);
}

async function connect(page, repo = REPO) {
  await button(page, 'connect').click();
  await page.locator('[name="repo"]').fill(repo);
  await page.locator('[name="token"]').fill(TOKEN);
  await page.locator('[form="connectForm"]').click();
}

async function download(page, action) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, action).click()]);
  return { name: file.suggestedFilename(), text: fs.readFileSync(await file.path(), 'utf8') };
}

test('a photo becomes a true-size outline to download', async (t) => {
  const page = await openPage(t);
  await traceTool(page);
  assert.equal(await button(page, 'svg').isDisabled(), true, 'nothing to download without a size and a name');
  await fill(page, { length: '200', width: '50', thickness: '6.5', name: 'Wrench <10>' });
  assert.match(await page.locator('#widthCheck').innerText(), /Length and width agree/);

  const record = JSON.parse((await download(page, 'json')).text);
  assert.equal(record.format, 1);
  assert.equal(record.length, 200);
  assert.ok(Math.abs(record.width - 50) < 1, `width ${record.width}`);
  assert.equal(record.thickness, 6.5);

  const svg = await download(page, 'svg');
  assert.equal(svg.name, 'wrench-10.svg');
  const height = Number(/ height="([\d.]+)mm"/.exec(svg.text)[1]);
  assert.ok(Math.abs(height - 200) < 0.05, `height ${height}`);
  assert.match(svg.text, /Wrench &lt;10&gt;/);
  assert.match(svg.text, /<path d="M[^"]*A/, 'curves are arcs');
  assert.match((await download(page, 'dxf')).text, /VERTEX/);
});

test('a width that does not fit the length is pointed out', async (t) => {
  const page = await openPage(t);
  await traceTool(page);
  await fill(page, { length: '200', width: '55' });
  assert.match(await page.locator('#widthCheck').innerText(), /Length and width don't agree/);
  await button(page, 'fit').click();
  assert.match(await page.locator('#readout').innerText(), /200.*55/s);
});

test('fewer points can be asked for, and the path stays close to the edge', async (t) => {
  const page = await openPage(t);
  await traceTool(page);
  await fill(page, { length: '200', name: 'Wrench' });
  assert.doesNotMatch(await page.locator('.sketch').innerHTML(), /NaN/);
  const counts = [];
  for (const detail of ['fine', 'simple']) {
    await button(page, 'go', 'clean').click();
    await button(page, 'detail', detail).click();
    await page.locator('#points', { hasText: 'mm of the traced edge' }).waitFor();
    await button(page, 'go', 'save').click();
    const record = JSON.parse((await download(page, 'json')).text);
    counts.push(record.path.length);
  }
  assert.ok(counts[1] <= counts[0] && counts[0] < 120, String(counts));
});

test('symmetry stays on through the later steps, and can be undone', async (t) => {
  const page = await openPage(t);
  await traceTool(page);
  const steps = page.locator('#steps');
  await button(page, 'go', 'sym').click();
  await button(page, 'keep', '0').click();
  await button(page, 'go', 'size').click();
  assert.match(await steps.innerText(), /On, average/);
  await button(page, 'undo').click();
  assert.doesNotMatch(await steps.innerText(), /On, average/);
});

/** A photo from 60 cm up of wrenches this long, in mm, on the photo sheet. */
function toolsOnSheet(page, lengths, options) {
  const distance = 600;
  const sheetPhoto = takePhoto({ distance, tilt: 0 });
  const { width, height } = sheetPhoto.image;
  const pixelsPerMm = (LENS * Math.hypot(width, height)) / 43.267 / distance;
  return photoOnSheet(page, sheetPhoto, pixelsPerMm, lengths, options);
}

test('the photo sheet gives the size with nothing typed', async (t) => {
  const page = await openPage(t);
  await traceTool(page, await toolsOnSheet(page, [160]));
  await fill(page, { name: 'Wrench' });
  const record = JSON.parse((await download(page, 'json')).text);
  assert.equal(record.scale, 'reference');
  assert.ok(Math.abs(record.length - 160) < 1, `length ${record.length}`);
});

test('a thick tool is made smaller, and a typed length still wins', async (t) => {
  const page = await openPage(t);
  await traceTool(page, await toolsOnSheet(page, [160]));
  await fill(page, { name: 'Wrench', thickness: '20' });
  const lengthSaved = async () => JSON.parse((await download(page, 'json')).text).length;
  const asSeen = await lengthSaved();
  assert.ok(Math.abs(asSeen - 160) < 1, `length ${asSeen}`); // this photo doesn't say how high the camera was
  await fill(page, { cameraHeight: '2 ft' });
  const corrected = await lengthSaved();
  assert.ok(Math.abs(corrected - 156) < 1, `length ${corrected}`); // 20 mm x 0.75 nearer a camera 600 mm up
  await fill(page, { thickness: '40' }); // as thick as it's wide, so it's round and its edge lies lower
  const round = await lengthSaved();
  assert.ok(Math.abs(round - 155.8) < 1, `length ${round}`);
  await fill(page, { thickness: '20', cameraHeight: '30 cm' });
  assert.match(await page.locator('#sheetNote').innerText(), /too close/);
  await fill(page, { length: '158' });
  assert.equal(await lengthSaved(), 158);
});

test('several tools in one photo go into one file, each where it lay', async (t) => {
  const page = await openPage(t);
  const lengths = [120, 160, 140];
  await field(page, 'photo').setInputFiles(await toolsOnSheet(page, lengths));
  await page.locator('.set-row').nth(2).waitFor({ timeout: TRACING_TIME });
  await fill(page, { setName: 'Wrenches' });
  await page.locator('[data-in="name"][data-i="1"]').fill('Big one');
  await page.locator('[data-in="thickness"][data-i="1"]').fill('6');

  const record = JSON.parse((await download(page, 'json')).text);
  assert.equal(record.name, 'Wrenches');
  assert.equal(record.outline, undefined);
  assert.equal(record.tools[1].name, 'Big one');
  assert.equal(record.tools[1].thickness, 6);
  record.tools.forEach(({ length }, i) => assert.ok(Math.abs(length - lengths[i]) < 2, `length ${length}`));
  const left = record.tools.map(({ outline }) => Math.min(...outline.map(([x]) => x)));
  assert.ok(left[0] < left[1] && left[1] < left[2], String(left));

  await button(page, 'tool', '0').click();
  await button(page, 'remove').click();
  assert.equal(await page.locator('.set-row').count(), 2);
});

test('a rubber band painted over with Ignore leaves no bump', async (t) => {
  const page = await openPage(t);
  await traceTool(page, await toolsOnSheet(page, [160], { hasBand: true }));
  await fill(page, { name: 'Wrench' });
  /** How wide the outline is halfway along, where the band is. */
  const widthAtBand = async () => {
    const { outline, length } = JSON.parse((await download(page, 'json')).text);
    const top = Math.min(...outline.map(([, y]) => y));
    const near = outline.filter(([, y]) => Math.abs(y - top - length / 2) < length / 20).map(([x]) => x);
    return near.length ? Math.max(...near) - Math.min(...near) : 0;
  };
  const before = await widthAtBand();
  assert.ok(before > 24, `${before} mm wide with the band`);

  await button(page, 'go', 'clean').click();
  await button(page, 'mode', 'skip').click();
  await field(page, 'brush').fill('60');
  const view = page.locator('#view');
  await view.scrollIntoViewIfNeeded();
  const box = await view.boundingBox();
  const middle = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2 - 90, middle);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, middle, { steps: 12 });
  await page.mouse.up();
  await button(page, 'go', 'save').click();
  const after = await widthAtBand();
  assert.ok(after < 19, `${after} mm wide after painting over the band`); // the handle is 16 mm
});

test('a tool is saved to a private repo as one commit, and shows in the list', async (t) => {
  const github = fakeGitHub();
  const page = await openPage(t, { github });
  await traceTool(page);
  await fill(page, { length: '200', name: 'Wrench 10' });

  github.isPrivate = false;
  await connect(page);
  await page.getByText('This repo is public').waitFor();
  github.isPrivate = true;
  await page.locator('[name="token"]').fill(TOKEN);
  await page.locator('[form="connectForm"]').click();
  assert.equal(await field(page, 'name').inputValue(), 'Wrench 10', 'connecting keeps the trace');

  github.refuseWrites = true;
  await button(page, 'save').click();
  await page.getByText('Not saved').waitFor();
  assert.equal(github.commits.length, 0);
  github.refuseWrites = false;
  await button(page, 'save').click();
  await page.locator('.tools .tool', { hasText: 'Wrench 10' }).waitFor();

  const folder = 'traces/wrench-10';
  const paths = ['trace.json', 'outline.svg', 'outline.dxf', 'photo.jpg'].map((name) => `${folder}/${name}`);
  assert.deepEqual(github.commits, [{ message: 'Add trace: Wrench 10', paths }]);
  assert.equal(JSON.parse(github.read(`${folder}/trace.json`)).length, 200);
  assert.deepEqual([...github.read(`${folder}/photo.jpg`).subarray(0, 2)], [0xff, 0xd8]);
});

test('a connection made or ended in another tab counts here too', async (t) => {
  const page = await openPage(t);
  await connect(page);
  await page.locator('#leds', { hasText: REPO }).waitFor();
  const gridCtrl = await page.context().newPage(); // on the same site, so it shares what's stored
  await gridCtrl.goto(new URL('../grid-ctrl/', site.url).href);
  const saved = await gridCtrl.evaluate(() => localStorage.getItem('tracectrl.conn'));
  assert.deepEqual(JSON.parse(saved), { repo: REPO, token: TOKEN });

  await gridCtrl.evaluate(() => localStorage.removeItem('tracectrl.conn'));
  await page.locator('#leds', { hasText: 'Not connected' }).waitFor();
  await gridCtrl.evaluate((text) => localStorage.setItem('tracectrl.conn', text), saved);
  await page.locator('#leds', { hasText: REPO }).waitFor();
});

test('a photo still opens if the page is drawn again while it is being chosen', async (t) => {
  const page = await openPage(t);
  const photo = await photoOfTool(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#dropZone').click()]);
  await page.evaluate(() => dispatchEvent(new StorageEvent('storage', { key: 'tracectrl.conn' })));
  await chooser.setFiles(photo);
  await field(page, 'length').waitFor({ timeout: TRACING_TIME });
});

test('Make a bin hands the tool to Grid Ctrl', async (t) => {
  const page = await openPage(t);
  await traceTool(page);
  await fill(page, { length: '200', name: 'Wrench' });
  const [gridCtrl] = await Promise.all([page.context().waitForEvent('page'), button(page, 'bin').click()]);
  await gridCtrl.waitForLoadState();
  assert.match(gridCtrl.url(), /\/grid-ctrl\/#inbox$/);
  const inbox = await gridCtrl.evaluate(() => localStorage.getItem('gridctrl.inbox'));
  assert.equal(JSON.parse(inbox).name, 'Wrench');
});

test('Share hands the tool to Tool Profiles at its typed size, without its home', async (t) => {
  const page = await openPage(t, PHONE);
  await traceTool(page);
  await page.getByText('Set the size first').waitFor();
  assert.ok(await button(page, 'share').isDisabled(), 'off until the size is known');
  await fill(page, { length: '200', name: 'Wrench', home: 'Drawer 2' });
  const [library] = await Promise.all([page.context().waitForEvent('page'), button(page, 'share').click()]);
  await library.waitForLoadState();
  assert.match(library.url(), /\/tool-profiles\/#inbox$/);
  const inbox = await library.evaluate(() => localStorage.getItem('toolprofiles.inbox'));
  const { name, length, home, outline } = JSON.parse(inbox);
  const alongIt = outline.map(([, y]) => y);
  assert.deepEqual([name, length, home], ['Wrench', 200, undefined]);
  assert.ok(Math.abs(Math.max(...alongIt) - Math.min(...alongIt) - 200) < 0.3, 'the outline is 200 mm long too');
  assert.ok(!inbox.includes('Drawer 2'));
});

test('saved tools with odd names or damaged files do no harm', async (t) => {
  const outline = [
    [0, 0],
    [20, 0],
    [20, 90],
    [0, 90],
  ];
  const odd = { format: 1, name: '<img src=x onerror="window.wasHit = true">', length: 90, width: 20, outline };
  const github = fakeGitHub({
    'traces/odd/trace.json': JSON.stringify(odd),
    'traces/broken/trace.json': '{not json',
  });
  const page = await openPage(t, { github });
  await connect(page);
  await page.locator('.tools .tool', { hasText: '<img' }).waitFor();
  assert.equal(await page.locator('.tools .tool').count(), 2);
  assert.equal(await page.evaluate(() => window.wasHit), undefined);
});

test('everything fits on a phone', async (t) => {
  const page = await openPage(t, PHONE);
  const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
  assert.equal(await pageWidth(), 390);
  await traceTool(page);
  await fill(page, { length: '200', name: 'Wrench' });
  assert.equal(await pageWidth(), 390);
});

test('after one visit, the page opens with no connection', async (t) => {
  const page = await openPage(t, { serviceWorkers: 'allow' });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // so that the service worker has seen every file
  await page.context().setOffline(true);
  await page.reload();
  await page.getByText('Choose your photo').waitFor();
  await traceTool(page); // nothing more to download
});
