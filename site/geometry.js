// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Plain geometry on outlines. An outline is a closed ring of [x, y] points; the last one isn't a repeat of the first.

import { solveEquations } from './equations.js';

/** Signed area: its sign says which way round the ring goes. */
export function area(ring) {
  let doubled = 0;
  for (let i = 0, before = ring.length - 1; i < ring.length; before = i++) {
    doubled += ring[before][0] * ring[i][1] - ring[i][0] * ring[before][1];
  }
  return doubled / 2;
}

/** The upright box around the points: [left, top, right, bottom]. */
export function bounds(points) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [x, y] of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return [left, top, right, bottom];
}

/** Points at an even spacing along the ring. */
function resample(ring, spacing) {
  const points = [];
  let carry = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[(i + 1) % ring.length];
    const length = Math.hypot(bx - ax, by - ay);
    let along = carry;
    while (along < length) {
      points.push([ax + ((bx - ax) * along) / length, ay + ((by - ay) * along) / length]);
      along += spacing;
    }
    carry = along - length;
  }
  return points;
}

/** Evens out the spacing, then averages lightly along the ring, so pixel stair-steps go and corners stay. */
export function smooth(ring, spacing, sigma) {
  const points = resample(ring, spacing);
  const count = points.length;
  const reach = Math.ceil(sigma * 3);
  if (count < 2 * reach + 3) return points;

  const weights = [];
  let total = 0;
  for (let i = -reach; i <= reach; i++) {
    const weight = Math.exp(-(i * i) / (2 * sigma * sigma));
    weights.push(weight);
    total += weight;
  }
  return points.map((_, i) => {
    let x = 0;
    let y = 0;
    for (let j = -reach; j <= reach; j++) {
      const point = points[(i + j + count) % count];
      x += point[0] * weights[j + reach];
      y += point[1] * weights[j + reach];
    }
    return [x / total, y / total];
  });
}

/** Fewer points, with the outline never further than the tolerance from where it was (Douglas-Peucker). */
export function simplify(ring, tolerance) {
  const count = ring.length;
  if (count < 8) return ring;

  // A ring has no ends, so split it at the first point and the one furthest from it
  let furthest = 0;
  let furthestDistance = -1;
  for (let i = 1; i < count; i++) {
    const distance = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
    if (distance > furthestDistance) {
      furthestDistance = distance;
      furthest = i;
    }
  }
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[furthest] = 1;

  const stretches = [
    [0, furthest],
    [furthest, count],
  ];
  while (stretches.length) {
    const [start, end] = stretches.pop();
    const [ax, ay] = ring[start];
    const [bx, by] = ring[end % count];
    const dx = bx - ax;
    const dy = by - ay;
    const length = Math.hypot(dx, dy) || 1e-9;
    let worst = -1;
    let worstDistance = tolerance;
    for (let i = start + 1; i < end; i++) {
      const distance = Math.abs((ring[i][0] - ax) * dy - (ring[i][1] - ay) * dx) / length;
      if (distance > worstDistance) {
        worstDistance = distance;
        worst = i;
      }
    }
    if (worst > 0) {
      keep[worst] = 1;
      stretches.push([start, worst], [worst, end]);
    }
  }
  return ring.filter((_, i) => keep[i]);
}

/** The convex hull (Andrew's monotone chain). */
export function hull(points) {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const halfHull = (ordered) => {
    const chain = [];
    for (const point of ordered) {
      while (chain.length > 1) {
        const [a, b] = chain.slice(-2);
        const turn = (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);
        if (turn > 0) break;
        chain.pop();
      }
      chain.push(point);
    }
    chain.pop(); // the other half starts with it
    return chain;
  };
  return [...halfHull(sorted), ...halfHull(sorted.reverse())];
}

/** The extent of the points along a direction and across it. The angle is in radians. */
export function extent(points, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const [left, top, right, bottom] = bounds(points.map(([x, y]) => [x * cos + y * sin, y * cos - x * sin]));
  return { along: right - left, across: bottom - top };
}

/** The smallest box around the shape, at any angle: its length, its width and the angle of its length. */
export function box(points) {
  const corners = hull(points);
  let best = null;
  corners.forEach(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % corners.length];
    const angle = Math.atan2(by - ay, bx - ax);
    const { along, across } = extent(corners, angle);
    if (!best || along * across < best.along * best.across) best = { along, across, angle };
  });
  return best.along >= best.across
    ? { length: best.along, width: best.across, angle: best.angle }
    : { length: best.across, width: best.along, angle: best.angle + Math.PI / 2 };
}

/**
 * The perspective change that takes four points to four others.
 * Returns a function from [x, y] to [x, y], or null if the points don't make a proper four-sided shape.
 */
export function warp(from, to) {
  const rows = [];
  from.forEach(([x, y], i) => {
    const [u, v] = to[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });

  const m = solveEquations(rows);
  if (!m) return null;
  return ([x, y]) => {
    const depth = m[6] * x + m[7] * y + 1;
    return [(m[0] * x + m[1] * y + m[2]) / depth, (m[3] * x + m[4] * y + m[5]) / depth];
  };
}

/** Flattens a tilted rectangle in the photo. Corners run top left, top right, bottom right, bottom left. */
export function squareUp(corners, width, height) {
  return warp(corners, [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ]);
}
