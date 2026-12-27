// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Plain operations on a grid of numbers, row after row. Every one returns a new grid.

/** Averages over a square reaching `reach` cells each way. Two passes come close to a smooth, bell-shaped blur. */
export function blur(values, width, height, reach, passes = 2) {
  const share = 1 / (2 * reach + 1);
  let source = values;
  for (let pass = 0; pass < passes; pass++) {
    const across = new Float32Array(width * height);
    const result = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      const last = row + width - 1;
      let sum = source[row] * (reach + 1);
      for (let x = 1; x <= reach; x++) sum += source[Math.min(last, row + x)];
      for (let x = 0; x < width; x++) {
        across[row + x] = sum * share;
        sum += source[Math.min(last, row + x + reach + 1)] - source[Math.max(row, row + x - reach)];
      }
    }
    // Down the columns, but all of them at once, row by row, which is much quicker
    const sums = new Float64Array(width);
    const addRow = (y, sign) => {
      const row = Math.min(height - 1, Math.max(0, y)) * width;
      for (let x = 0; x < width; x++) sums[x] += sign * across[row + x];
    };
    for (let y = -reach; y <= reach; y++) addRow(y, 1);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) result[y * width + x] = sums[x] * share;
      addRow(y + reach + 1, 1);
      addRow(y - reach, -1);
    }
    source = result;
  }
  return source;
}

/** The least (sign -1) or most (sign 1) over a square reaching `reach` cells each way. */
function extremes(values, width, height, reach, sign) {
  const across = new Float32Array(width * height);
  const result = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let best = values[row + x];
      const last = Math.min(width - 1, x + reach);
      for (let i = Math.max(0, x - reach); i <= last; i++) {
        if ((values[row + i] - best) * sign > 0) best = values[row + i];
      }
      across[row + x] = best;
    }
  }
  for (let y = 0; y < height; y++) {
    const first = Math.max(0, y - reach);
    const last = Math.min(height - 1, y + reach);
    for (let x = 0; x < width; x++) {
      let best = across[y * width + x];
      for (let i = first; i <= last; i++) {
        const value = across[i * width + x];
        if ((value - best) * sign > 0) best = value;
      }
      result[y * width + x] = best;
    }
  }
  return result;
}

export const shrink = (values, width, height, reach) => extremes(values, width, height, reach, -1);
export const grow = (values, width, height, reach) => extremes(values, width, height, reach, 1);

/** Takes away anything high that's too thin for the square to fit in, and leaves the rest as it was. */
export const removeThin = (values, width, height, reach) =>
  grow(shrink(values, width, height, reach), width, height, reach);

/** The connected regions of the cells that are set. Returns each cell's region number, 0 for none, and the regions. */
export function findRegions(mask, width, height) {
  const labels = new Int32Array(width * height);
  const waiting = new Int32Array(width * height);
  const regions = [];
  for (let seed = 0; seed < mask.length; seed++) {
    if (!mask[seed] || labels[seed]) continue;
    const label = regions.length + 1;
    const region = { label, cells: 0, x: 0, y: 0, x0: width, y0: height, x1: 0, y1: 0, edgeCells: 0 };
    let count = 0;
    const visit = (cell) => {
      if (!mask[cell] || labels[cell]) return;
      labels[cell] = label;
      waiting[count++] = cell;
    };
    visit(seed);
    while (count) {
      const cell = waiting[--count];
      const x = cell % width;
      const y = (cell - x) / width;
      region.cells++;
      region.x += x;
      region.y += y;
      region.x0 = Math.min(region.x0, x);
      region.x1 = Math.max(region.x1, x);
      region.y0 = Math.min(region.y0, y);
      region.y1 = Math.max(region.y1, y);
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) region.edgeCells++;
      if (x > 0) visit(cell - 1);
      if (x < width - 1) visit(cell + 1);
      if (y > 0) visit(cell - width);
      if (y < height - 1) visit(cell + width);
    }
    region.x /= region.cells;
    region.y /= region.cells;
    regions.push(region);
  }
  return { labels, regions };
}

/** Keeps the largest region only, and fills any holes in it of up to `mostCells`. Null if nothing is set. */
export function largestRegion(mask, width, height, mostCells) {
  const { labels, regions } = findRegions(mask, width, height);
  if (!regions.length) return null;
  const largest = regions.reduce((a, b) => (b.cells > a.cells ? b : a));
  return fillHoles(
    Uint8Array.from(labels, (label) => (label === largest.label ? 1 : 0)),
    width,
    height,
    mostCells,
  );
}

/** Sets the cells of every hole of up to `mostCells`. A gap that reaches the edge of the grid isn't a hole. */
export function fillHoles(mask, width, height, mostCells) {
  const { labels, regions } = findRegions(
    Uint8Array.from(mask, (value) => (value ? 0 : 1)),
    width,
    height,
  );
  const isHole = (label) => regions[label - 1].edgeCells === 0 && regions[label - 1].cells <= mostCells;
  return Uint8Array.from(mask, (value, i) => (value || isHole(labels[i]) ? 1 : 0));
}

/**
 * Sets every opening the shape closes around, and any slit up to twice `reach` cells wide that leads into it, such as
 * the one between the jaws of a pair of pliers. Other narrow gaps stay as they are.
 */
export function closeOpenings(mask, width, height, reach) {
  // With room around it, so that a shape near the edge of the grid closes no differently
  const room = reach + 1;
  const [wide, high] = [width + 2 * room, height + 2 * room];
  const roomy = new Uint8Array(wide * high);
  for (let y = 0; y < height; y++) {
    roomy.set(
      Uint8Array.from(mask.subarray(y * width, (y + 1) * width), (value) => (value ? 1 : 0)),
      (y + room) * wide + room,
    );
  }
  const closed = shrink(grow(roomy, wide, high, reach), wide, high, reach);
  const whole = fillHoles(closed, wide, high, Infinity);
  const added = Uint8Array.from(whole, (value, i) => (value && !roomy[i] ? 1 : 0));
  const { labels, regions } = findRegions(added, wide, high);
  const hasOpening = new Uint8Array(regions.length + 1);
  labels.forEach((label, i) => {
    if (label && !closed[i]) hasOpening[label] = 1;
  });
  return Uint8Array.from(mask, (value, i) => {
    const cell = (Math.floor(i / width) + room) * wide + (i % width) + room;
    return value || hasOpening[labels[cell]] ? 1 : 0;
  });
}

/** Joins parts that lie up to twice `reach` cells apart, by setting the cells between them and no others. */
export function joinParts(mask, width, height, reach) {
  const parts = findRegions(mask, width, height).labels;
  const closed = shrink(grow(mask, width, height, reach), width, height, reach);
  const added = Uint8Array.from(closed, (value, i) => (value && !parts[i] ? 1 : 0));
  const { labels, regions } = findRegions(added, width, height);
  const touched = regions.map(() => new Set());
  for (let i = width; i < labels.length - width; i++) {
    if (!labels[i]) continue;
    for (const next of [i - 1, i + 1, i - width, i + width]) {
      if (parts[next]) touched[labels[i] - 1].add(parts[next]);
    }
  }
  return Uint8Array.from(mask, (value, i) => (value || (labels[i] && touched[labels[i] - 1].size > 1) ? 1 : 0));
}

/**
 * Stretches part of a grid over a new one, blending between cells.
 * from: { values, width, height }. area: { x, y, w, h } in its cells. to: { width, height }.
 */
export function resize({ values, width, height }, area, to) {
  const result = new Float32Array(to.width * to.height);
  for (let row = 0; row < to.height; row++) {
    const y = Math.min(height - 1, Math.max(0, area.y + ((row + 0.5) * area.h) / to.height - 0.5));
    const top = Math.min(height - 2, Math.floor(y));
    const t = y - top;
    for (let column = 0; column < to.width; column++) {
      const x = Math.min(width - 1, Math.max(0, area.x + ((column + 0.5) * area.w) / to.width - 0.5));
      const left = Math.min(width - 2, Math.floor(x));
      const s = x - left;
      const i = top * width + left;
      const upper = values[i] * (1 - s) + values[i + 1] * s;
      const lower = values[i + width] * (1 - s) + values[i + width + 1] * s;
      result[row * to.width + column] = upper * (1 - t) + lower * t;
    }
  }
  return result;
}
