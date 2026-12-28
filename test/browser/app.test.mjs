// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The page in a real browser, from opening a photo to saving the tool. These run the real tracer on drawn photos.
// Needs `npm install` and `npx playwright install chromium` once.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';

import { LENS, takePhoto } from '../helpers/camera.mjs';
import {
  REPO,
  TOKEN,
  fakeGitHub,
  photoOfScissors,
  photoOfTool,
  photoOnSheet,
  sideways,
  startBrowser,
  startSite,
} from './helpers.mjs';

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

/** Opens a photo and waits for its own step, where it can be turned. */
async function openPhoto(page, photo) {
  await field(page, 'photo').setInputFiles(photo ?? (await photoOfTool(page)));
  await field(page, 'tilt').waitFor({ timeout: TRACING_TIME });
}

async function traceTool(page, photo) {
  await openPhoto(page, photo);
  await button(page, 'go', 'clean').click();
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
  await openPhoto(page, await toolsOnSheet(page, lengths));
  await button(page, 'go', 'clean').click();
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

/** How the photo is shown: 'tall' or 'wide'. */
const shapeOfView = async (page) => {
  const { width, height } = await page.locator('#view').boundingBox();
  return height > width ? 'tall' : 'wide';
};

/** Whether the wider end of a saved tool is at the top. The wrench's own top end is 25 across to the other's 20. */
function topIsBigger({ outline, length }) {
  const widthAt = (from, to) => {
    const across = outline.filter(([, y]) => y >= from * length && y <= to * length).map(([x]) => x);
    return Math.max(...across) - Math.min(...across);
  };
  return widthAt(0, 0.25) > widthAt(0.75, 1);
}

test('a sideways photo of the sheet turns upright, and turning it keeps the size and the points', async (t) => {
  const page = await openPage(t);
  const photo = await toolsOnSheet(page, [160]);
  await openPhoto(page, await sideways(page, photo, takePhoto({ distance: 600, tilt: 0 }).image));
  assert.equal(await shapeOfView(page), 'tall', 'the sheet is up');
  await button(page, 'go', 'clean').click();
  await field(page, 'length').waitFor({ timeout: TRACING_TIME });
  assert.equal(await shapeOfView(page), 'tall', 'the wrench stands');
  await fill(page, { name: 'Wrench' });
  const saved = async () => JSON.parse((await download(page, 'json')).text);
  const upright = await saved();
  assert.ok(Math.abs(upright.length - 160) < 1, `length ${upright.length}`);
  assert.ok(topIsBigger(upright));

  await button(page, 'turn', '90').click();
  assert.equal(await shapeOfView(page), 'wide');
  await button(page, 'turn', '90').click();
  const over = await saved();
  assert.deepEqual([over.length, over.width], [upright.length, upright.width]);
  assert.ok(!topIsBigger(over), 'the outline comes out the way up it is on screen');
});

test('painting still lands under the pointer on a turned and straightened photo', async (t) => {
  const page = await openPage(t);
  await openPhoto(page);
  await button(page, 'turn', '-90').click();
  await field(page, 'tilt').fill('20');
  await button(page, 'go', 'clean').click();
  await field(page, 'length').waitFor({ timeout: TRACING_TIME });
  await fill(page, { length: '200', name: 'Wrench' });
  const saved = async () => JSON.parse((await download(page, 'json')).text);
  const whole = await saved();
  assert.ok(topIsBigger(whole));

  // On its left side and 20 degrees down, the bigger end is at the upper left. Erase it all
  await button(page, 'go', 'clean').click();
  await button(page, 'mode', 'erase').click();
  await field(page, 'brush').fill('80');
  const view = page.locator('#view');
  await view.scrollIntoViewIfNeeded();
  const box = await view.boundingBox();
  const angle = ((-90 + 20) * Math.PI) / 180;
  const reach = (box.width / 1250) * 375; // about, from the middle of the wrench to the middle of its top end
  const end = [box.x + box.width / 2 + Math.sin(angle) * reach, box.y + box.height / 2 - Math.cos(angle) * reach];
  await page.mouse.move(end[0] - 70, end[1] - 70);
  await page.mouse.down();
  for (let i = -70; i <= 70; i += 35) {
    await page.mouse.move(end[0] - 70, end[1] + i);
    await page.mouse.move(end[0] + 70, end[1] + i, { steps: 4 });
  }
  await page.mouse.up();
  await button(page, 'go', 'save').click();
  assert.ok(!topIsBigger(await saved()), 'the bigger end is gone');
});

test('scissors stay vertical in the size drawing, and symmetry is off for them', async (t) => {
  const page = await openPage(t, PHONE);
  await traceTool(page, await photoOfScissors(page, 4));
  await fill(page, { length: '164', name: 'Scissors' });
  const saved = async () => JSON.parse((await download(page, 'json')).text);
  /** How far across the tip of the blade is, as a share of the width. */
  const tipAt = ({ outline, width }) => outline.reduce((best, point) => (point[1] < best[1] ? point : best))[0] / width;
  const asTraced = await saved();
  assert.ok(Math.abs(tipAt(asTraced) - 0.58) < 0.1, `tip at ${tipAt(asTraced)}`);
  const tilt = Number(await field(page, 'tilt').inputValue());
  assert.ok(Math.abs(tilt + 4) < 2, `the photo turned ${tilt} degrees to match`);

  const steps = page.locator('#steps');
  assert.match(await steps.innerHTML(), /Off, asymmetric/);
  await page.getByRole('button', { name: 'Next: Size' }).waitFor();
  await button(page, 'go', 'sym').click();
  assert.equal(await button(page, 'keep', 'off').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#gap').innerText(), /looks asymmetric/);
  assert.deepEqual((await saved()).outline, asTraced.outline, 'looking changes nothing');

  await field(page, 'tilt').fill('20');
  const tilted = await saved();
  assert.ok(tipAt(tilted) > 0.75, 'set by hand, it comes out the way it is shown');
  await button(page, 'autoTilt').click();
  assert.ok(Math.abs((await saved()).width - asTraced.width) < 0.3);

  await button(page, 'keep', '0').click();
  assert.match(await steps.innerHTML(), /On, average/);
  await button(page, 'keep', 'off').click();
  assert.match(await steps.innerHTML(), /Off, asymmetric/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
});

test('the shadow slider traces again, keeps what was painted, and can be undone', async (t) => {
  const page = await openPage(t, PHONE);
  await traceTool(page, await photoOfScissors(page, 0));
  /** What the page knows: the setting, how many cells count as tool, and whether the middle of the handles does. */
  const now = () =>
    page.evaluate(async () => {
      const { state } = await import('./state.js');
      const size = Math.sqrt(state.mask.length);
      const middle = state.mask[Math.round(size * 0.7) * size + size / 2];
      return { shadow: state.shadow, cells: state.mask.filter((value) => value > 0.5).length, middle };
    });
  const isTracedAgain = (cells) =>
    page.waitForFunction(async (before) => {
      const { state } = await import('./state.js');
      return state.traced !== state.mask && state.mask.filter((value) => value > 0.5).length !== before;
    }, cells);

  assert.equal(await page.locator('#shadow').innerText(), 'Auto');
  await button(page, 'mode', 'erase').click();
  await page.locator('#view').scrollIntoViewIfNeeded();
  const { x, y, width, height } = await page.locator('#view').boundingBox();
  await page.mouse.click(x + width / 2, y + height * 0.7);
  const erased = await now();
  assert.equal(erased.middle, 0);

  await field(page, 'shadow').fill('-0.6');
  await isTracedAgain(erased.cells);
  await button(page, 'autoShadow').waitFor();
  const slid = await now();
  assert.equal(slid.shadow, -0.6);
  assert.equal(slid.middle, 0, 'what was erased stays erased');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

  await button(page, 'undo').click();
  assert.deepEqual(await now(), erased);
  await button(page, 'undo').click();
  assert.ok((await now()).middle > 0.5);
});

test('a crop leaves out the tools outside it, and can be undone', async (t) => {
  const page = await openPage(t, PHONE);
  await openPhoto(page, await toolsOnSheet(page, [120, 160]));
  await button(page, 'crop').click();
  const view = page.locator('#view');
  await view.scrollIntoViewIfNeeded();
  const box = await view.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 4, box.y + box.height - 4, { steps: 4 });
  await page.mouse.up();
  assert.equal(await shapeOfView(page), 'tall', 'only half of it shows');
  await button(page, 'go', 'clean').click();
  await fill(page, { name: 'Wrench' });
  const record = JSON.parse((await download(page, 'json')).text);
  assert.ok(Math.abs(record.length - 160) < 1, `length ${record.length}`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

  await button(page, 'go', 'photo').click();
  await button(page, 'uncrop').click();
  await button(page, 'go', 'clean').click();
  await page.locator('.set-row').nth(1).waitFor({ timeout: TRACING_TIME });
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
  await field(page, 'tilt').waitFor({ timeout: TRACING_TIME });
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
