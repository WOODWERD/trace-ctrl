// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The tool's mask: a square grid of numbers from 0 (background) to 1 (tool), stretched over a rectangle of the photo.

import { area } from './geometry.js';

/** The mask is always GRID x GRID cells. */
export const GRID = 1024;

/** Paints a round dab, in mask cells. The two radii differ because the mask is stretched over the photo. */
export function dab(mask, centerX, centerY, radiusX, radiusY, value, size = GRID) {
  const top = Math.max(0, Math.floor(centerY - radiusY));
  const bottom = Math.min(size - 1, Math.ceil(centerY + radiusY));
  const left = Math.max(0, Math.floor(centerX - radiusX));
  const right = Math.min(size - 1, Math.ceil(centerX + radiusX));
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const inside = ((x - centerX) / radiusX) ** 2 + ((y - centerY) / radiusY) ** 2 <= 1;
      if (inside) mask[y * size + x] = value;
    }
  }
}

// Marching squares. Each case is the four corners of a cell, as bits: top left 8, top right 4, bottom right 2,
// bottom left 1. It lists the edges the outline goes in and out by, with the tool kept on its left.
const [TOP, BOTTOM, LEFT, RIGHT] = [0, 1, 2, 3];
const CROSSINGS = [
  [],
  [[LEFT, BOTTOM]],
  [[BOTTOM, RIGHT]],
  [[LEFT, RIGHT]],
  [[RIGHT, TOP]],
  [
    [RIGHT, TOP],
    [LEFT, BOTTOM],
  ],
  [[BOTTOM, TOP]],
  [[LEFT, TOP]],
  [[TOP, LEFT]],
  [[TOP, BOTTOM]],
  [
    [TOP, LEFT],
    [BOTTOM, RIGHT],
  ],
  [[TOP, RIGHT]],
  [[RIGHT, LEFT]],
  [[RIGHT, BOTTOM]],
  [[BOTTOM, LEFT]],
  [],
];

/**
 * The outer outline of the largest region, at sub-cell precision (marching squares).
 * Returns a ring of [x, y] points in mask cells, or null if the mask is empty. Openings inside the region are dropped.
 */
export function outline(mask, size = GRID, level = 0.5) {
  const valueAt = (x, y) => (x < 0 || y < 0 || x >= size || y >= size ? 0 : mask[y * size + x]);

  // An edge between two grid points, as one number: bit 0 is 0 for (x,y)-(x+1,y) and 1 for (x,y)-(x,y+1).
  const rowLength = size + 2;
  const edgeKey = (x, y, isVertical) => ((y + 1) * rowLength + (x + 1)) * 2 + isVertical;

  const nextEdge = new Map();
  for (let y = -1; y < size; y++) {
    for (let x = -1; x < size; x++) {
      const corners =
        (valueAt(x, y) >= level ? 8 : 0) |
        (valueAt(x + 1, y) >= level ? 4 : 0) |
        (valueAt(x + 1, y + 1) >= level ? 2 : 0) |
        (valueAt(x, y + 1) >= level ? 1 : 0);
      if (corners === 0 || corners === 15) continue;
      const edges = [edgeKey(x, y, 0), edgeKey(x, y + 1, 0), edgeKey(x, y, 1), edgeKey(x + 1, y, 1)];
      for (const [from, to] of CROSSINGS[corners]) nextEdge.set(edges[from], edges[to]);
    }
  }

  // Where along an edge the mask passes through the level
  const pointOn = (key) => {
    const isVertical = key & 1;
    const index = key >> 1;
    const x = (index % rowLength) - 1;
    const y = Math.floor(index / rowLength) - 1;
    const start = valueAt(x, y);
    const end = isVertical ? valueAt(x, y + 1) : valueAt(x + 1, y);
    const share = (level - start) / (end - start);
    return isVertical ? [x, y + share] : [x + share, y];
  };

  let largest = null;
  let largestArea = 0;
  while (nextEdge.size) {
    const ring = [];
    let key = nextEdge.keys().next().value;
    while (key !== undefined && nextEdge.has(key)) {
      ring.push(pointOn(key));
      const following = nextEdge.get(key);
      nextEdge.delete(key);
      key = following;
    }
    const ringArea = Math.abs(area(ring));
    if (ringArea > largestArea) {
      largestArea = ringArea;
      largest = ring;
    }
  }
  return largest;
}
