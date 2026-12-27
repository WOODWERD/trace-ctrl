// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Carries an outline on underneath something that lies over the tool, such as the rubber band that holds it shut.

/** How far back from the covered stretch to look for which way the edge was running, in photo pixels per pixel covered. */
const LOOK_BACK = 0.6;

/** A turn sharper than this isn't one edge running on, so the two ends are joined straight. */
const SHARPEST_TURN = Math.PI / 3;

/** The painted stretch is taken this much longer at both ends, as a share of it, since a band lifts the edge beside it. */
const EXTRA = 0.35;

const PIECES = 24;

const lengthOf = ([x, y]) => Math.hypot(x, y);
const between = ([x0, y0], [x1, y1]) => [x1 - x0, y1 - y0];

/** The way the edge runs at a point, as a unit vector, judged over some distance forward or back along the ring. */
function headingAt(ring, index, step, reach) {
  let walked = 0;
  let i = index;
  for (let count = 0; walked < reach && count < ring.length / 4; count++) {
    const next = (i + step + ring.length) % ring.length;
    walked += lengthOf(between(ring[i], ring[next]));
    i = next;
  }
  const [x, y] = between(ring[index], ring[i]);
  const length = lengthOf([x, y]) || 1;
  return [(step * x) / length, (step * y) / length];
}

/** A smooth curve from one point to another, leaving and arriving along the given headings. Without the end points. */
function curve(start, end, leaving, arriving) {
  const reach = lengthOf(between(start, end));
  const points = [];
  for (let i = 1; i < PIECES; i++) {
    const t = i / PIECES;
    const nearStart = 2 * t ** 3 - 3 * t ** 2 + 1;
    const nearEnd = 1 - nearStart;
    const out = (t ** 3 - 2 * t ** 2 + t) * reach;
    const into = (t ** 3 - t ** 2) * reach;
    points.push(
      [0, 1].map((axis) => {
        return nearStart * start[axis] + nearEnd * end[axis] + out * leaving[axis] + into * arriving[axis];
      }),
    );
  }
  return points;
}

/** The covered stretches, each a bit longer. */
function lengthened(covered) {
  const count = covered.length;
  const result = [...covered];
  covered.forEach((value, i) => {
    if (!value || covered[(i - 1 + count) % count]) return;
    let length = 1;
    while (length < count && covered[(i + length) % count]) length++;
    const extra = Math.min(Math.ceil(EXTRA * length), Math.floor((count - length) / 4));
    for (let j = 1; j <= extra; j++) {
      result[(i - j + count) % count] = true;
      result[(i + length - 1 + j) % count] = true;
    }
  });
  return result;
}

/**
 * Redraws the stretches of a ring of points that are covered. Where the edge goes in at one side and comes out at the
 * other heading much the same way, it runs on between them. isCovered says whether a point is under something.
 */
export function bridge(ring, isCovered) {
  const count = ring.length;
  const covered = lengthened(ring.map(isCovered));
  const first = covered.findIndex((value, i) => value && !covered[(i - 1 + count) % count]);
  if (first < 0) return ring; // nothing is covered, or all of it is

  const result = [];
  for (let i = 0; i < count;) {
    const index = (first + i) % count;
    if (!covered[index]) {
      result.push(ring[index]);
      i++;
      continue;
    }
    let length = 1;
    while (covered[(index + length) % count]) length++;
    const before = (index - 1 + count) % count;
    const after = (index + length) % count;
    const reach = LOOK_BACK * lengthOf(between(ring[before], ring[after]));
    let leaving = headingAt(ring, before, -1, reach);
    let arriving = headingAt(ring, after, 1, reach);
    const turn = Math.acos(Math.max(-1, Math.min(1, leaving[0] * arriving[0] + leaving[1] * arriving[1])));
    if (turn > SHARPEST_TURN) {
      const [x, y] = between(ring[before], ring[after]);
      const distance = lengthOf([x, y]) || 1;
      leaving = [x / distance, y / distance];
      arriving = leaving;
    }
    result.push(...curve(ring[before], ring[after], leaving, arriving));
    i += length;
  }
  return result;
}
