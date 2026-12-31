// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Lets the page work offline: network first, with the last copy as a fallback.
// Saves go straight to api.github.com and never pass through here.

const CACHE = 'trace-ctrl-x0.0.10'; // change with each release, so old copies are cleared out
const FILES = [
  './',
  'index.html',
  'guide.html',
  'tokens.css',
  'styles.css',
  'chrome.js',
  'app.js',
  'arcs.js',
  'bridge.js',
  'core.js',
  'equations.js',
  'files.js',
  'finder.js',
  'flood.js',
  'fit.js',
  'geometry.js',
  'github.js',
  'lens.js',
  'mask.js',
  'raster.js',
  'screens.js',
  'shape.js',
  'sheet-fit.js',
  'sheet-marks.js',
  'sheet.js',
  'stage.js',
  'state.js',
  'store.js',
  'surface.js',
  'symmetry.js',
  'text.js',
  'tidy.js',
  'view.js',
  'worker.js',
  'photo-sheet.pdf',
  'photo-sheet-a4.pdf',
  'photo-sheet.png',
  'manifest.webmanifest',
  'favicon.svg',
  'vendor/js-aruco2.js',
  'fonts/Inter-Regular.woff2',
  'fonts/Inter-Medium.woff2',
  'fonts/Inter-SemiBold.woff2',
  'fonts/Inter-Bold.woff2',
  'fonts/jetbrains-mono-latin-400-normal.woff2',
  'fonts/jetbrains-mono-latin-500-normal.woff2',
];

async function install() {
  const cache = await caches.open(CACHE);
  await cache.addAll(FILES);
  await self.skipWaiting();
}

async function clearOldCopies() {
  const names = await caches.keys();
  const old = names.filter((name) => name.startsWith('trace-ctrl-x') && name !== CACHE);
  await Promise.all(old.map((name) => caches.delete(name)));
  await self.clients.claim();
}

async function answer(event) {
  try {
    const response = await fetch(event.request);
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, copy)));
    }
    return response;
  } catch {
    return (await caches.match(event.request)) ?? Response.error();
  }
}

self.addEventListener('install', (event) => event.waitUntil(install()));
self.addEventListener('activate', (event) => event.waitUntil(clearOldCopies()));
self.addEventListener('fetch', (event) => {
  const { method, url } = event.request;
  const { origin } = new URL(url);
  if (method !== 'GET' || origin !== self.location.origin) return;
  event.respondWith(answer(event));
});
