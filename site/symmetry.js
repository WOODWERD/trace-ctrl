// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Symmetry: finds a tool's centerline and folds the outline over it, so both sides match.
// It works on a distance field, a grid that says how far each cell is from the outline, positive inside the tool.
// Averaging two of those averages the two sides, whatever their shape.

import { outline } from './mask.js';
import { bounds, extent, longAxis, smooth } from './geometry.js';

/** Cells along each side of the grid when looking for the line, and when folding the final outline. */
const SEARCH_GRID = 220;
const FOLD_GRID = 900;

const minOf = (values) => values.reduce((least, value) => Math.min(least, value), Infinity);
const maxOf = (values) => values.reduce((most, value) => Math.max(most, value), -Infinity);

/** A square grid of size x size cells, with its first cell at (left, top). */
const makeGrid = (left, top, cell, size) => ({ left, top, cell, size });

/** Fills a grid with each cell's distance from the outline, in the outline's own units, positive inside. */
function distanceField(ring, grid) {
  const { left, top, cell, size } = grid;
  const nearest = new Int32Array(size * size).fill(-1); // which edge of the ring is nearest
  const distances = new Float32Array(size * size).fill(Infinity); // squared until the last step

  const squaredDistanceToEdge = (edge, x, y) => {
    const a = ring[edge];
    const b = ring[edge + 1 === ring.length ? 0 : edge + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const share = ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1);
    const along = Math.max(0, Math.min(1, share));
    const offX = a[0] + dx * along - x;
    const offY = a[1] + dy * along - y;
    return offX * offX + offY * offY;
  };
  const offerEdge = (edge, column, row) => {
    const index = row * size + column;
    const distance = squaredDistanceToEdge(edge, left + column * cell, top + row * cell);
    if (distance < distances[index]) {
      distances[index] = distance;
      nearest[index] = edge;
    }
  };

  // Exact distances for the cells the outline passes through, and where it crosses each row
  const crossings = Array.from({ length: size }, () => []);
  for (let edge = 0; edge < ring.length; edge++) {
    const a = ring[edge];
    const b = ring[(edge + 1) % ring.length];
    const ax = (a[0] - left) / cell;
    const ay = (a[1] - top) / cell;
    const bx = (b[0] - left) / cell;
    const by = (b[1] - top) / cell;
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
    for (let step = 0; step <= steps; step++) {
      const column = Math.floor(ax + ((bx - ax) * step) / steps);
      const row = Math.floor(ay + ((by - ay) * step) / steps);
      for (let y = Math.max(0, row); y <= Math.min(size - 1, row + 1); y++) {
        for (let x = Math.max(0, column); x <= Math.min(size - 1, column + 1); x++) offerEdge(edge, x, y);
      }
    }
    if (ay === by) continue;
    const lastRow = Math.min(size, Math.max(ay, by));
    for (let y = Math.max(0, Math.ceil(Math.min(ay, by))); y < lastRow; y++) {
      crossings[y].push(ax + ((bx - ax) * (y - ay)) / (by - ay));
    }
  }

  // Every other cell takes the nearest edge its neighbors know of: sweep down the grid, then back up
  const takeFromNeighbor = (neighbor, index, column, row) => {
    const edge = nearest[neighbor];
    if (edge >= 0 && edge !== nearest[index]) offerEdge(edge, column, row);
  };
  const sweep = (firstRow, endRow, rowStep) => {
    for (let row = firstRow; row !== endRow; row += rowStep) {
      const previousRow = row - rowStep;
      const hasPrevious = previousRow >= 0 && previousRow < size;
      for (let column = 0; column < size; column++) {
        const index = row * size + column;
        if (column > 0) takeFromNeighbor(index - 1, index, column, row);
        if (!hasPrevious) continue;
        const above = previousRow * size + column;
        takeFromNeighbor(above, index, column, row);
        if (column > 0) takeFromNeighbor(above - 1, index, column, row);
        if (column < size - 1) takeFromNeighbor(above + 1, index, column, row);
      }
      for (let column = size - 2; column >= 0; column--) {
        const index = row * size + column;
        takeFromNeighbor(index + 1, index, column, row);
      }
    }
  };
  sweep(0, size, 1);
  sweep(size - 1, -1, -1);

  // A cell is inside when the outline has been crossed an odd number of times on the way to it
  for (let row = 0; row < size; row++) {
    const rowCrossings = crossings[row].sort((a, b) => a - b);
    let crossed = 0;
    for (let column = 0; column < size; column++) {
      while (crossed < rowCrossings.length && rowCrossings[crossed] < column) crossed++;
      const index = row * size + column;
      const distance = Math.sqrt(distances[index]);
      distances[index] = crossed % 2 ? distance : -distance;
    }
  }
  return distances;
}

/** Returns a function that reads a distance field at any point, blending the four cells around it. */
function fieldReader(field, { left, top, cell, size }) {
  return (x, y) => {
    const column = Math.max(0, Math.min(size - 1.001, (x - left) / cell));
    const row = Math.max(0, Math.min(size - 1.001, (y - top) / cell));
    const wholeColumn = Math.floor(column);
    const wholeRow = Math.floor(row);
    const s = column - wholeColumn;
    const t = row - wholeRow;
    const index = wholeRow * size + wholeColumn;
    const upper = field[index] * (1 - s) + field[index + 1] * s;
    const lower = field[index + size] * (1 - s) + field[index + size + 1] * s;
    return upper * (1 - t) + lower * t;
  };
}

/** A line from a to b, with what's needed to fold over it. */
function foldLine([ax, ay], [bx, by]) {
  const length = Math.hypot(bx - ax, by - ay) || 1;
  const dx = (bx - ax) / length;
  const dy = (by - ay) / length;
  const along = (x, y) => (x - ax) * dx + (y - ay) * dy;
  const side = (x, y) => (y - ay) * dx - (x - ax) * dy; // distance from the line, signed by side
  const mirrored = (x, y) => {
    const twice = 2 * side(x, y);
    return [x + twice * dy, y - twice * dx];
  };
  return { length, along, side, mirrored };
}

/** Finds the line that best folds the outline onto itself, along its length. Returns { a, b }, just past both ends. */
export function findAxis(ring) {
  const { angle: toolAngle } = longAxis(ring);
  const { along: toolLength, across: toolWidth } = extent(ring, toolAngle);
  const [x0, y0, x1, y1] = bounds(ring);
  const span = Math.max(x1 - x0, y1 - y0) * 1.3;
  const grid = makeGrid((x0 + x1 - span) / 2, (y0 + y1 - span) / 2, span / (SEARCH_GRID - 1), SEARCH_GRID);
  const distanceAt = fieldReader(distanceField(ring, grid), grid);

  const sampleStep = Math.max(1, Math.floor(ring.length / 300));
  const samples = ring.filter((_, i) => i % sampleStep === 0);

  // Lines are tried as a turn from the way the tool runs and a shift sideways from its middle
  const cos = Math.cos(toolAngle);
  const sin = Math.sin(toolAngle);
  const lengthwise = ring.map(([x, y]) => x * cos + y * sin);
  const crosswise = ring.map(([x, y]) => y * cos - x * sin);
  const middleAlong = (minOf(lengthwise) + maxOf(lengthwise)) / 2;
  const middleAcross = (minOf(crosswise) + maxOf(crosswise)) / 2;
  const centerX = middleAlong * cos - middleAcross * sin;
  const centerY = middleAlong * sin + middleAcross * cos;
  const lineAt = (turn, shift) => {
    const x = centerX - shift * sin;
    const y = centerY + shift * cos;
    const angle = toolAngle + turn;
    return [
      [x, y],
      [x + Math.cos(angle), y + Math.sin(angle)],
    ];
  };

  // Each point's miss is capped, so one odd feature, such as a clip on one side, can't tip the line
  const cap = toolLength * 0.05;
  const missOf = (turn, shift) => {
    const line = foldLine(...lineAt(turn, shift));
    return samples.reduce((sum, point) => sum + Math.min(cap, Math.abs(distanceAt(...line.mirrored(...point)))), 0);
  };
  let best = { turn: 0, shift: 0, miss: missOf(0, 0) };
  const tryLine = (turn, shift) => {
    const miss = missOf(turn, shift);
    if (miss < best.miss) best = { turn, shift, miss };
  };

  // A coarse look all round, then smaller and smaller steps from the best so far
  for (let turn = -8; turn <= 8; turn++) {
    for (let shift = -10; shift <= 10; shift++) tryLine(turn * 0.03, shift * 0.02 * toolWidth);
  }
  let turnStep = 0.015;
  let shiftStep = 0.01 * toolWidth;
  while (turnStep > 0.0002) {
    for (let round = 0; round < 4; round++) {
      const { turn, shift } = best;
      for (const i of [-1, 0, 1]) {
        for (const j of [-1, 0, 1]) {
          if (i || j) tryLine(turn + i * turnStep, shift + j * shiftStep);
        }
      }
    }
    turnStep /= 2;
    shiftStep /= 2;
  }

  const [from, to] = lineAt(best.turn, best.shift);
  const along = ring.map((point) => foldLine(from, to).along(...point));
  const start = minOf(along);
  const end = maxOf(along);
  const overhang = (end - start) * 0.04;
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const pointAlong = (distance) => [from[0] + dx * distance, from[1] + dy * distance];
  const startPoint = pointAlong(start - overhang);
  const endPoint = pointAlong(end + overhang);

  // a is the top end, or the left one if the tool lies on its side
  const isUpright = Math.abs(dy) >= Math.abs(dx);
  const isInOrder = isUpright ? startPoint[1] <= endPoint[1] : startPoint[0] <= endPoint[0];
  return isInOrder ? { a: startPoint, b: endPoint } : { a: endPoint, b: startPoint };
}

/**
 * Folds the outline over the line a-b.
 * keep: -1 or 1 copies that side onto the other, and 0 meets in the middle.
 * from, to: the stretch of the line it applies to, as fractions of a-b. Past it, the edge eases back to its own shape.
 * Returns { points, gap }, where gap is how far apart the two sides were for 95% of the points along that stretch.
 */
export function mirror(ring, { a, b, keep = 0, from = 0, to = 1 }, size = FOLD_GRID) {
  const line = foldLine(a, b);
  const [x0, y0, x1, y1] = bounds([...ring, ...ring.map((point) => line.mirrored(...point))]);
  const cell = Math.max(x1 - x0, y1 - y0) / (size - 9);
  const grid = makeGrid(x0 - 4 * cell, y0 - 4 * cell, cell, size);
  const field = distanceField(ring, grid);
  const distanceAt = fieldReader(field, grid);

  const start = from * line.length;
  const end = to * line.length;
  const easeLength = line.length * 0.04;
  const fullWidth = cell * size;
  const folded = new Float32Array(size * size);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const index = row * size + column;
      const x = grid.left + column * cell;
      const y = grid.top + row * cell;
      const along = line.along(x, y);
      const beyond = Math.max(start - along, along - end, 0);
      const isKeptSide = keep * line.side(x, y) > 0;
      let distance = field[index];
      if (beyond < easeLength && !isKeptSide) {
        const closeness = 1 - beyond / easeLength;
        const eased = closeness * closeness * (3 - 2 * closeness);
        const share = keep ? eased : eased / 2;
        distance = distance * (1 - share) + distanceAt(...line.mirrored(x, y)) * share;
      }
      folded[index] = 0.5 + distance / fullWidth; // as a mask, whose edge is at 0.5
    }
  }

  const foldedRing = outline(folded, size);
  if (!foldedRing) return null;
  const inPhoto = foldedRing.map(([x, y]) => [grid.left + x * cell, grid.top + y * cell]);

  const gaps = ring
    .filter((point) => {
      const along = line.along(...point);
      return along >= start && along <= end;
    })
    .map((point) => Math.abs(distanceAt(...line.mirrored(...point))))
    .sort((first, second) => first - second);
  return { points: smooth(inPhoto, cell, 0.8), gap: gaps[Math.floor(gaps.length * 0.95)] || 0 };
}
