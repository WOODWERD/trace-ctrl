// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// A local copy of the site, a browser, and a stand-in for GitHub, so no test ever touches a real repo.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('../../site/', import.meta.url));
const BASE = '/trace-ctrl/'; // the same folder as on the live site, next to the other tools
const CONTENT_TYPES = {
  html: 'text/html',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
};

export const REPO = 'me/tools';
export const TOKEN = 'good-token';

/** Serves the site. Anything outside its folder is an empty page on the same address, like another Ctrl tool. */
export async function startSite() {
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (!pathname.startsWith(BASE)) {
      response.writeHead(200, { 'content-type': 'text/html' }).end('<title>Another tool</title>');
      return;
    }
    const file = path.join(ROOT, pathname.slice(BASE.length) || 'index.html');
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) {
      response.writeHead(404).end();
      return;
    }
    const type = CONTENT_TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream';
    response.writeHead(200, { 'content-type': type, 'content-length': fs.statSync(file).size });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise((resolve) => server.listen(0, resolve));
  return {
    url: `http://localhost:${server.address().port}${BASE}`,
    stop() {
      server.close();
      server.closeAllConnections();
    },
  };
}

export const startBrowser = () => chromium.launch();

/**
 * A repo on GitHub with `files` in it, as { path: text }. Change `isPrivate` or `refuseWrites` at any time.
 * `commits` collects the message and paths of each commit.
 */
export function fakeGitHub(files = {}) {
  const github = { isPrivate: true, refuseWrites: false, files: new Map(), commits: [], handle };
  const blobs = new Map();
  const trees = new Map();
  let staged = null;
  let count = 0;

  function addBlob(base64) {
    const sha = `sha${++count}`;
    blobs.set(sha, base64);
    return sha;
  }
  for (const [name, text] of Object.entries(files)) {
    github.files.set(name, addBlob(Buffer.from(text).toString('base64')));
  }

  github.read = (name) => Buffer.from(blobs.get(github.files.get(name)), 'base64');

  function answer(method, route, body) {
    if (method !== 'GET' && github.refuseWrites) return [403, {}];
    if (route === '') {
      const about = { private: github.isPrivate, full_name: REPO, default_branch: 'main', permissions: { push: true } };
      return [200, about];
    }
    if (route === '/git/ref/heads/main') return [200, { object: { sha: 'tip' } }];
    if (route === '/git/commits/tip') return [200, { tree: { sha: 'tree' } }];
    if (route.startsWith('/git/trees/')) {
      return [200, { tree: [...github.files].map(([name, sha]) => ({ path: name, type: 'blob', sha })) }];
    }
    if (route.startsWith('/contents/')) {
      const sha = github.files.get(route.slice('/contents/'.length));
      return sha ? [200, { content: blobs.get(sha) }] : [404, {}];
    }
    if (route === '/git/blobs') return [201, { sha: addBlob(body.content) }];
    if (route === '/git/trees') {
      const sha = `tree${++count}`;
      trees.set(sha, body.tree);
      return [201, { sha }];
    }
    if (route === '/git/commits') {
      staged = body;
      return [201, { sha: 'staged' }];
    }
    if (route === '/git/refs/heads/main') {
      const changed = trees.get(staged.tree);
      for (const file of changed) github.files.set(file.path, file.sha);
      github.commits.push({ message: staged.message, paths: changed.map((file) => file.path) });
      return [200, {}];
    }
    return [404, {}];
  }

  /** For Playwright's context.route(). */
  async function handle(route) {
    const request = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    headers['access-control-allow-methods'] = '*';
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const isSignedIn = request.headers().authorization === `Bearer ${TOKEN}`;
    const { pathname } = new URL(request.url());
    const repoPath = pathname.replace(`/repos/${REPO}`, '');
    const [status, json] = isSignedIn ? answer(request.method(), repoPath, request.postDataJSON()) : [401, {}];
    await route.fulfill({ status, headers, json });
  }
  return github;
}

// ---------- made-up photos ----------

/** Draws a photo in the browser and returns it as a file to open. `draw` runs in the page, with the canvas's context. */
async function photoFrom(page, width, height, draw, argument) {
  const base64 = await page.evaluate(
    async ([w, h, source, value]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
      await new Function(`return (${source})`)()(canvas.getContext('2d'), value);
      return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
    },
    [width, height, draw.toString(), argument],
  );
  return { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(base64, 'base64') };
}

/** Scissors on the same table, a little crooked. The blade is over the right-hand handle, and the left one is wider. */
export const photoOfScissors = (page, lean) =>
  photoFrom(
    page,
    1200,
    1600,
    `(context, lean) => {
      context.fillStyle = '#d9d4cb';
      context.fillRect(0, 0, 1200, 1600);
      context.translate(600, 800);
      context.rotate((lean * Math.PI) / 180);
      context.scale(6, 6);
      context.fillStyle = '#7a1f1c';
      context.beginPath();
      context.moveTo(5, -82);
      context.quadraticCurveTo(16, -40, 18, 8);
      context.bezierCurveTo(50, 30, 42, 62, 28, 78);
      context.lineTo(16, 82);
      context.lineTo(4, 62);
      context.lineTo(-8, 78);
      context.bezierCurveTo(-52, 70, -48, 20, -8, 6);
      context.quadraticCurveTo(-8, -50, 5, -82);
      context.fill();
    }`,
    lean,
  );

/** The same photo as a phone held sideways would take it, a quarter turn clockwise. */
export function sideways(page, photo, { width, height }) {
  return photoFrom(
    page,
    height,
    width,
    `async (context, base64) => {
      const image = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + base64)).blob());
      context.translate(${height}, 0);
      context.rotate(Math.PI / 2);
      context.drawImage(image, 0, 0);
    }`,
    photo.buffer.toString('base64'),
  );
}

/** Draws a dark wrench, `length` long and a quarter as wide, standing upright. Runs in the page. */
function drawTool(context, { x, y, length }) {
  const unit = length / 200;
  context.save();
  context.translate(x, y);
  context.scale(unit, unit);
  context.shadowColor = 'rgba(0, 0, 0, 0.35)';
  context.shadowBlur = 6 * unit;
  const steel = context.createLinearGradient(-25, 0, 25, 0);
  steel.addColorStop(0, '#26292e');
  steel.addColorStop(0.5, '#5b626c');
  steel.addColorStop(1, '#1d1f23');
  context.fillStyle = steel;
  context.beginPath();
  context.arc(0, -75, 25, 0, 2 * Math.PI);
  context.arc(0, 80, 20, 0, 2 * Math.PI);
  context.rect(-10, -75, 20, 155);
  context.fill();
  context.restore();
}

/** A wrench on a pale table. */
export const photoOfTool = (page) =>
  photoFrom(
    page,
    1200,
    1600,
    `(context) => {
      context.fillStyle = '#d9d4cb';
      context.fillRect(0, 0, 1200, 1600);
      (${drawTool})(context, { x: 600, y: 800, length: 1000 });
    }`,
  );

/** A black rubber band around the wrench's handle, standing out on both sides. Runs in the page. */
function drawBand(context, { x, y, length }) {
  const unit = length / 200;
  context.fillStyle = '#17181a';
  context.fillRect(x - 17 * unit, y - 6 * unit, 34 * unit, 12 * unit);
}

/**
 * Wrenches this long, in mm, side by side on the photo sheet. `sheetPhoto` is from takePhoto() in helpers/camera.mjs,
 * with no tilt.
 */
export function photoOnSheet(page, sheetPhoto, pixelsPerMm, lengths, { hasBand = false } = {}) {
  const { data, width, height } = sheetPhoto.image;
  const gray = Buffer.from(data.filter((_, i) => i % 4 === 0)).toString('base64');
  return photoFrom(
    page,
    width,
    height,
    `(context, { gray, lengths, apart, hasBand }) => {
      const bytes = Uint8Array.from(atob(gray), (character) => character.charCodeAt(0));
      const image = context.createImageData(${width}, ${height});
      bytes.forEach((value, i) => image.data.set([value, value, value, 255], i * 4));
      context.putImageData(image, 0, 0);
      lengths.forEach((length, i) => {
        const across = (i - (lengths.length - 1) / 2) * apart;
        const tool = { x: ${width / 2} + across, y: ${height / 2}, length };
        (${drawTool})(context, tool);
        if (hasBand) (${drawBand})(context, tool);
      });
    }`,
    { gray, lengths: lengths.map((length) => length * pixelsPerMm), apart: 55 * pixelsPerMm, hasBand },
  );
}
