// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Checks on the files themselves, for slips that are easy to make and hard to see.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const site = new URL('../site/', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, site), 'utf8');

const VERSION = /x\d+\.\d+\.\d+/g;
const offlineFiles = [...read('sw.js').matchAll(/^ {2}'(.+)',$/gm)].map((match) => match[1]);

test('the version is the same everywhere', () => {
  const [current] = read('../CHANGELOG.md').match(VERSION);
  for (const name of ['sw.js', 'files.js', 'index.html', 'guide.html']) {
    const found = read(name).match(VERSION) ?? [];
    assert.ok(found.length > 0, `no version in ${name}`);
    assert.ok(
      found.every((version) => version === current),
      `${name} says ${found}, not ${current}`,
    );
  }
});

test('everything the page needs is kept for offline use, and exists', () => {
  for (const name of offlineFiles) assert.ok(fs.existsSync(new URL(name, site)), `${name} doesn't exist`);
  const own = fs.readdirSync(site).filter((name) => /\.(js|css|html)$/.test(name) && name !== 'sw.js');
  for (const name of own) assert.ok(offlineFiles.includes(name), `${name} is missing from sw.js`);
});
