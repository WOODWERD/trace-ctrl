// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Finds the photo sheet's corner marks. js-aruco2 finds and reads them, and then their corners are sharpened to a
// fraction of a pixel, because every measurement hangs on them.

import { AR } from './vendor/js-aruco2.js';

const MARK_COUNT = 8;

/** A mark is this many cells across, counting its black border. */
const CELLS_ACROSS = 8;

/** The marks are ids 0 to 7 of the AprilTag family 36h11. */
const DICTIONARY = 'SHEET';
export const MARK_CODES = [
  0xd5d628584, 0xd97f18b49, 0xdd280910e, 0xe479e9c98, 0xebcbca822, 0xf31dab3ac, 0x056a5d085, 0x10652e1d4,
];
AR.DICTIONARIES[DICTIONARY] = { nBits: 36, tau: 11, codeList: MARK_CODES };

const range = (length) => Array.from({ length }, (_, i) => i);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Every mark in the image, by id, as { id, corners }: clockwise from the mark's own top left, in pixels. */
export function findMarks(image) {
  const brightness = brightnessOf(image);
  return [...detect(image)]
    .map(([id, corners]) => ({ id, corners: sharpen(corners, brightness) }))
    .sort((a, b) => a.id - b.id);
}

// ---------- finding ----------

/** The longest sides to look at, in pixels. Small steadies noise and blur, and large catches a sheet far away. */
const SIZES_TO_TRY = [1400, 900, 2200, 3000];

/** Of a mark's 36 cells, up to three may be misread. */
const TOO_MANY_WRONG_CELLS = 4;

function detect(image) {
  const found = new Map();
  const longest = Math.max(image.width, image.height);
  for (const size of SIZES_TO_TRY) {
    const scale = Math.max(1, longest / size);
    const detector = new AR.Detector({ dictionaryName: DICTIONARY, maxHammingDistance: TOO_MANY_WRONG_CELLS });
    for (const { id, corners } of detector.detect(scale > 1 ? shrink(image, scale) : image)) {
      const toImage = (value) => (value + 0.5) * scale - 0.5;
      if (!found.has(id)) {
        found.set(
          id,
          corners.map(({ x, y }) => [toImage(x), toImage(y)]),
        );
      }
    }
    if (hasWholeSheets([...found.keys()]) || longest <= size) break;
  }
  return found;
}

/** Either one whole sheet and nothing else, or both. */
function hasWholeSheets(ids) {
  if (ids.length === MARK_COUNT) return true;
  return ids.length === 4 && (ids.every((id) => id < 4) || ids.every((id) => id >= 4));
}

/** A smaller copy, each pixel the average of the ones it covers. */
function shrink({ data, width, height }, scale) {
  const newWidth = Math.floor(width / scale);
  const newHeight = Math.floor(height / scale);
  const out = new Uint8ClampedArray(newWidth * newHeight * 4);
  for (let y = 0; y < newHeight; y++) {
    const top = Math.floor(y * scale);
    const bottom = Math.min(height, Math.max(top + 1, Math.floor((y + 1) * scale)));
    for (let x = 0; x < newWidth; x++) {
      const left = Math.floor(x * scale);
      const right = Math.min(width, Math.max(left + 1, Math.floor((x + 1) * scale)));
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let row = top; row < bottom; row++) {
        for (let from = (row * width + left) * 4; from < (row * width + right) * 4; from += 4) {
          red += data[from];
          green += data[from + 1];
          blue += data[from + 2];
        }
      }
      const count = (bottom - top) * (right - left);
      const to = (y * newWidth + x) * 4;
      out[to] = red / count;
      out[to + 1] = green / count;
      out[to + 2] = blue / count;
      out[to + 3] = 255;
    }
  }
  return { data: out, width: newWidth, height: newHeight };
}

// ---------- sharpening ----------

/** Returns a function giving the image's brightness, 0 to 255, at any point, between pixels too. */
function brightnessOf({ data, width, height }) {
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8;
  }
  const within = (value, size) => Math.min(size - 1.001, Math.max(0, value));
  return (pointX, pointY) => {
    const x = within(pointX, width);
    const y = within(pointY, height);
    const column = Math.floor(x);
    const row = Math.floor(y);
    const right = x - column;
    const down = y - row;
    const i = row * width + column;
    const above = gray[i] * (1 - right) + gray[i + 1] * right;
    const below = gray[i + width] * (1 - right) + gray[i + width + 1] * right;
    return above * (1 - down) + below * down;
  };
}

/** Finds where each side's black border turns white, puts a line through that, and crosses the lines at the corners. */
function sharpen(roughCorners, brightness) {
  // A corner that moves further than a cell has caught something else
  const furthest =
    Math.hypot(roughCorners[0][0] - roughCorners[2][0], roughCorners[0][1] - roughCorners[2][1]) / CELLS_ACROSS;
  let corners = roughCorners;
  for (const reachInCells of [0.8, 0.45]) {
    const sides = corners.map((corner, i) => {
      const points = edgePoints(corner, corners[(i + 1) % 4], reachInCells, brightness);
      return points.length >= FEWEST_EDGE_POINTS ? lineThrough(points) : null;
    });
    if (sides.includes(null)) return corners;
    const crossings = sides.map((side, i) => crossing(sides[(i + 3) % 4], side));
    if (crossings.some((point, i) => !point || distance(point, roughCorners[i]) > furthest)) return corners;
    corners = crossings;
  }
  return corners;
}

const FEWEST_EDGE_POINTS = 6;

/** The least change in brightness that counts as an edge. Under this it's covered, or washed out. */
const LEAST_CONTRAST = 20;

/** Points along one side of a mark where black turns to white, looking so many cells in and out from it. */
function edgePoints(start, end, reachInCells, brightness) {
  const length = distance(start, end);
  const along = [end[0] - start[0], end[1] - start[1]];
  const outward = [along[1] / length, -along[0] / length]; // as the corners run clockwise
  const cell = length / CELLS_ACROSS;
  const reach = Math.max(2, cell * reachInCells);
  const halfStep = Math.max(0.75, Math.min(2, cell / 6)); // brightness is compared this far to each side
  const count = Math.min(60, Math.max(12, Math.floor(length / 3)));

  const points = [];
  for (const i of range(count)) {
    const t = 0.06 + (0.88 * i) / (count - 1); // keeps clear of the corners
    const x = start[0] + along[0] * t;
    const y = start[1] + along[1] * t;
    const at = (offset) => brightness(x + outward[0] * offset, y + outward[1] * offset);
    const offset = steepestRise(at, reach, halfStep);
    if (offset !== null) points.push([x + outward[0] * offset, y + outward[1] * offset]);
  }
  return points;
}

/** How far out the brightness rises fastest: the middle of the rise, weighing each step by how steep it is. */
function steepestRise(at, reach, halfStep) {
  const rises = [];
  for (let offset = -reach; offset <= reach; offset += 0.25) {
    rises.push({ offset, rise: at(offset + halfStep) - at(offset - halfStep) });
  }
  const steepest = Math.max(...rises.map(({ rise }) => rise));
  if (steepest < LEAST_CONTRAST) return null;

  const isPartOfRise = (i) => rises[i]?.rise > steepest * 0.3;
  const peak = rises.findIndex(({ rise }) => rise === steepest);
  let first = peak;
  let last = peak;
  while (isPartOfRise(first - 1)) first--;
  while (isPartOfRise(last + 1)) last++;
  let total = 0;
  let weighted = 0;
  for (const { offset, rise } of rises.slice(first, last + 1)) {
    total += rise;
    weighted += rise * offset;
  }
  return weighted / total;
}

/** The line closest to the points, leaving out stray ones, as [a, b, c] where a x + b y = c. */
function lineThrough(points) {
  let kept = points;
  let line = null;
  for (let round = 0; round < 4; round++) {
    line = closestLine(kept);
    const [a, b, c] = line;
    const offsets = points.map(([x, y]) => Math.abs(a * x + b * y - c));
    const median = [...offsets].sort((p, q) => p - q)[Math.floor(offsets.length / 2)];
    const close = points.filter((_, i) => offsets[i] <= Math.max(0.15, 2.5 * median));
    if (close.length < FEWEST_EDGE_POINTS || close.length === kept.length) break;
    kept = close;
  }
  return line;
}

function closestLine(points) {
  const middleX = points.reduce((sum, [x]) => sum + x, 0) / points.length;
  const middleY = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const [x, y] of points) {
    xx += (x - middleX) ** 2;
    xy += (x - middleX) * (y - middleY);
    yy += (y - middleY) ** 2;
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  const a = -Math.sin(angle);
  const b = Math.cos(angle);
  return [a, b, a * middleX + b * middleY];
}

/** Where two lines cross, or null if they run side by side. */
function crossing([a1, b1, c1], [a2, b2, c2]) {
  const scale = a1 * b2 - b1 * a2;
  return Math.abs(scale) < 1e-6 ? null : [(c1 * b2 - b1 * c2) / scale, (a1 * c2 - c1 * a2) / scale];
}
