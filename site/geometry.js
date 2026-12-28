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

/** The extent of the points along a direction and across it. The angle is in radians. */
export function extent(points, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const [left, top, right, bottom] = bounds(points.map(([x, y]) => [x * cos + y * sin, y * cos - x * sin]));
  return { along: right - left, across: bottom - top };
}

/**
 * Which way a shape runs, as an angle in radians, and how much longer than wide it is. It goes by where all of the shape
 * lies (its principal axis), so an end that sticks out on one side, such as a scissor blade, hardly turns it.
 */
export function longAxis(ring) {
  const [originX, originY] = ring[0]; // sums stay small and exact this way
  let [doubled, x, y, xx, yy, xy] = [0, 0, 0, 0, 0, 0];
  ring.forEach((point, i) => {
    const next = ring[(i + 1) % ring.length];
    const [ax, ay, bx, by] = [point[0] - originX, point[1] - originY, next[0] - originX, next[1] - originY];
    const cross = ax * by - bx * ay;
    doubled += cross;
    x += (ax + bx) * cross;
    y += (ay + by) * cross;
    xx += (ax * ax + ax * bx + bx * bx) * cross;
    yy += (ay * ay + ay * by + by * by) * cross;
    xy += (ax * by + 2 * ax * ay + 2 * bx * by + bx * ay) * cross;
  });
  const middleX = x / (3 * doubled);
  const middleY = y / (3 * doubled);
  const spreadX = xx / (6 * doubled) - middleX * middleX;
  const spreadY = yy / (6 * doubled) - middleY * middleY;
  const both = xy / (12 * doubled) - middleX * middleY;
  const average = (spreadX + spreadY) / 2;
  const difference = Math.hypot((spreadX - spreadY) / 2, both);
  return {
    angle: Math.atan2(2 * both, spreadX - spreadY) / 2,
    elongation: Math.sqrt((average + difference) / Math.max(average - difference, 1e-9)),
  };
}

/** Straight sides count as running one way if they're within this of each other, and only near the way the tool runs. */
const SAME_WAY = (1.5 * Math.PI) / 180;
const NEARLY_LENGTHWISE = (20 * Math.PI) / 180;

/** The share of the lengthwise outline, and of the whole shape's length, that has to run one way to go by it. */
const MOST_SIDES = 0.65;
const LONG_ENOUGH = 0.8;

/**
 * Like longAxis, but for a shape with long straight sides the angle is theirs. A bent shape, such as a hex key, leans by
 * where its weight lies, though nobody would call it crooked.
 */
export function wayItRuns(ring) {
  const { angle, elongation } = longAxis(ring);
  const { along: length } = extent(ring, angle);
  const sides = [];
  const corners = simplify(ring, length / 300);
  corners.forEach(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % corners.length];
    const turned = Math.atan2(by - ay, bx - ax) - angle;
    const lean = turned - Math.round(turned / Math.PI) * Math.PI;
    if (Math.abs(lean) < NEARLY_LENGTHWISE) sides.push({ lean, length: Math.hypot(bx - ax, by - ay) });
  });
  const lengthOf = (some) => some.reduce((sum, side) => sum + side.length, 0);
  let best = { sides: [], length: 0 };
  for (const { lean } of sides) {
    const alike = sides.filter((side) => Math.abs(side.lean - lean) < SAME_WAY);
    const total = lengthOf(alike);
    if (total > best.length) best = { sides: alike, length: total };
  }
  if (best.length < MOST_SIDES * lengthOf(sides) || best.length < LONG_ENOUGH * length) return { angle, elongation };
  const lean = best.sides.reduce((sum, side) => sum + side.lean * side.length, 0) / best.length;
  return { angle: angle + lean, elongation };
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
