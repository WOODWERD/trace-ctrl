// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { focalLength35 } from '../site/lens.js';
import { SHEET_HEIGHT, SHEET_WIDTH, readSheet } from '../site/sheet.js';
import { LENS, takePhoto } from './helpers/camera.mjs';

const assertUnder = (value, limit, what) => assert.ok(value < limit, `${what}: ${value} is not under ${limit}`);

test('reads where the sheet is, the tilt and the height', () => {
  const cameras = [
    { distance: 600, tilt: 0, roll: 0 },
    { distance: 600, tilt: 12, roll: 200 },
    { distance: 900, tilt: 5, roll: 90 },
  ];
  for (const camera of cameras) {
    const photo = takePhoto(camera);
    const sheet = readSheet(photo.image, { focalLength: LENS });
    assert.deepEqual(sheet.ids, [0, 1, 2, 3]);
    assert.equal(sheet.partial, false);
    assertUnder(photo.worstCorner(sheet.corners), 0.15, 'corner error, mm');
    assertUnder(Math.abs(sheet.tilt - camera.tilt), 0.4, 'tilt error, degrees');
    assertUnder(Math.abs(sheet.height - photo.cameraHeight), 5, 'height error, mm');
  }
});

test('says when the height comes from a guess at the lens', () => {
  const { image } = takePhoto({ distance: 600, tilt: 5 });
  assert.equal(readSheet(image).isLensKnown, false);
  assert.equal(readSheet(image, { focalLength: 26 }).isLensKnown, true);
});

test('makes do with three marks and says so, and gives up with two', () => {
  const photo = takePhoto({ distance: 600, tilt: 6, covered: [2] });
  const sheet = readSheet(photo.image);
  assert.deepEqual(sheet.ids, [0, 1, 3]);
  assert.equal(sheet.partial, true);
  assertUnder(photo.worstCorner(sheet.corners), 0.8, 'corner error, mm');
  assert.equal(readSheet(takePhoto({ distance: 600, tilt: 6, covered: [1, 2] }).image), null);
});

test('fits two sheets laid roughly end to end as one', () => {
  const photo = takePhoto({
    distance: 1000,
    tilt: 6,
    sheets: [
      { firstId: 0, x: 0, y: 0, turn: 0 },
      { firstId: 4, x: 6, y: SHEET_HEIGHT + 26, turn: 0.03 },
    ],
    aim: [SHEET_WIDTH / 2, SHEET_HEIGHT],
  });
  const sheet = readSheet(photo.image);
  assert.equal(sheet.ids.length, 8);
  assert.equal(sheet.sheet, 'A');
  assertUnder(photo.worstCorner(sheet.corners), 0.25, 'corner error, mm');
});

test('reads sheet B by itself', () => {
  const { image } = takePhoto({ distance: 600, tilt: 3, sheets: [{ firstId: 4, x: 0, y: 0, turn: 0 }] });
  assert.equal(readSheet(image).sheet, 'B');
});

test('finds nothing in a photo with no sheet', () => {
  assert.equal(readSheet(takePhoto({ distance: 600, tilt: 3, sheets: [] }).image), null);
});

/** The start of a JPEG whose EXIF details give only the lens and the digital zoom, in tenths. */
function jpegStart(focalLength, zoom = 10) {
  const bytes = new Uint8Array(80);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0xffd8); // a JPEG
  view.setUint16(2, 0xffe1); // with an APP1 segment
  view.setUint16(4, 60); // this long
  view.setUint32(6, 0x45786966); // holding "Exif"
  const exif = 12;
  view.setUint16(exif, 0x4d4d); // largest byte first
  view.setUint16(exif + 2, 42);
  view.setUint32(exif + 4, 8); // the first directory is here
  view.setUint16(exif + 8, 1); // with one entry
  view.setUint16(exif + 10, 0x8769); // pointing to a second directory
  view.setUint16(exif + 12, 4);
  view.setUint32(exif + 14, 1);
  view.setUint32(exif + 18, 26); // here
  view.setUint16(exif + 26, 2); // with two entries
  view.setUint16(exif + 28, 0xa405); // the focal length on 35 mm film
  view.setUint16(exif + 30, 3);
  view.setUint32(exif + 32, 1);
  view.setUint16(exif + 36, focalLength);
  view.setUint16(exif + 40, 0xa404); // digital zoom, as a fraction kept further on
  view.setUint16(exif + 42, 5);
  view.setUint32(exif + 44, 1);
  view.setUint32(exif + 48, 56); // here
  view.setUint32(exif + 56, zoom);
  view.setUint32(exif + 60, 10);
  return bytes;
}

test('reads the lens from a photo, and copes with files that do not say', async () => {
  const bytes = jpegStart(24);
  assert.equal(await focalLength35(new Blob([bytes])), 24);
  assert.equal(await focalLength35(new Blob([jpegStart(24, 20)])), null, 'zoomed digitally');
  assert.equal(await focalLength35(new Blob([new Uint8Array(20)])), null);
  assert.equal(await focalLength35(new Blob([bytes.slice(0, 30)])), null, 'cut short');
});
