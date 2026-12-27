// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The Simplify brush: swaps a wiggly stretch of outline for a smooth curve.

/** How many points away to look when judging which way the outline is heading. */
const HEADING_REACH = 5;

/** The direction from one point to another, one unit long. */
function direction(from, to) {
  const x = to[0] - from[0];
  const y = to[1] - from[1];
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
}

/** The point furthest from the middle of the ring: a tip, so a good place to start when all of it is being smoothed. */
function furthestFromMiddle(ring) {
  const [middleX, middleY] = ring.reduce(
    ([x, y], point) => [x + point[0] / ring.length, y + point[1] / ring.length],
    [0, 0],
  );
  let furthest = 0;
  let furthestDistance = -1;
  ring.forEach(([x, y], i) => {
    const distance = Math.hypot(x - middleX, y - middleY);
    if (distance > furthestDistance) {
      furthestDistance = distance;
      furthest = i;
    }
  });
  return furthest;
}

/**
 * Replaces parts of the outline with the simplest smooth curve that stays close to them.
 * toleranceAt(point) says how close, or 0 to leave that point alone. A new stretch meets the untouched outline on
 * either side at the same point and slope.
 */
export function tidy(ring, toleranceAt) {
  const count = ring.length;
  const tolerances = ring.map(toleranceAt);
  if (count < 8 || !tolerances.some((tolerance) => tolerance > 0)) return ring;

  // Start where the tolerance changes, so no stretch is cut in two by the ring's first point
  let start = tolerances.findIndex((tolerance, i) => tolerance !== tolerances[(i + count - 1) % count]);
  const isWholeRing = start < 0;
  if (isWholeRing) start = furthestFromMiddle(ring);
  const pointAt = (i) => ring[(start + i + 4 * count) % count];
  const toleranceOf = (i) => tolerances[(start + i) % count];

  const result = [];
  for (let i = 0; i < count;) {
    const tolerance = toleranceOf(i);
    let end = i + 1;
    while (end < count && toleranceOf(end) === tolerance) end++;

    const isTooShort = end - i < 4 && !isWholeRing;
    if (!(tolerance > 0) || isTooShort) {
      for (; i < end; i++) result.push(pointAt(i));
      continue;
    }

    const first = isWholeRing ? 0 : i - 1;
    const last = isWholeRing ? count : end;
    const stretch = [];
    for (let j = first; j <= last; j++) stretch.push(pointAt(j));
    const reach = HEADING_REACH;
    const startHeading = isWholeRing
      ? direction(pointAt(first), pointAt(first + reach))
      : direction(pointAt(first - reach), pointAt(first));
    const endHeading = isWholeRing
      ? direction(pointAt(last), pointAt(last - reach))
      : direction(pointAt(last + reach), pointAt(last));
    const curve = fitCurve(stretch, startHeading, endHeading, tolerance);
    result.push(...(isWholeRing ? curve.slice(0, -1) : curve.slice(1, -1)));
    i = end;
  }
  return result;
}

/** The four weights of a cubic Bezier at t. */
function bezierWeights(t) {
  const s = 1 - t;
  return [s * s * s, 3 * t * s * s, 3 * t * t * s, t * t * t];
}

function bezierPoint(controls, t) {
  const weights = bezierWeights(t);
  return [0, 1].map(
    (axis) =>
      weights[0] * controls[0][axis] +
      weights[1] * controls[1][axis] +
      weights[2] * controls[2][axis] +
      weights[3] * controls[3][axis],
  );
}

/** The best cubic from the first point to the last, leaving along startHeading and arriving against endHeading. */
function bestBezier(points, times, startHeading, endHeading, length) {
  const first = points[0];
  const last = points[points.length - 1];
  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  let e = 0;
  points.forEach((point, i) => {
    const [w0, w1, w2, w3] = bezierWeights(times[i]);
    const restX = point[0] - first[0] * (w0 + w1) - last[0] * (w2 + w3);
    const restY = point[1] - first[1] * (w0 + w1) - last[1] * (w2 + w3);
    a += w1 * w1;
    b += w1 * w2 * (startHeading[0] * endHeading[0] + startHeading[1] * endHeading[1]);
    c += w2 * w2;
    d += w1 * (startHeading[0] * restX + startHeading[1] * restY);
    e += w2 * (endHeading[0] * restX + endHeading[1] * restY);
  });
  const determinant = a * c - b * b;
  const isSolvable = Math.abs(determinant) > 1e-12;
  let startHandle = isSolvable ? (d * c - b * e) / determinant : 0;
  let endHandle = isSolvable ? (a * e - b * d) / determinant : 0;

  // Handles that are tiny, backward or very long make loops, so use the usual third of the way instead
  const isSensible = (handle) => handle > length * 0.02 && handle < length;
  if (!isSensible(startHandle) || !isSensible(endHandle)) {
    const chord = Math.hypot(last[0] - first[0], last[1] - first[1]);
    startHandle = (chord || length) / 3;
    endHandle = startHandle;
  }
  return [
    first,
    [first[0] + startHeading[0] * startHandle, first[1] + startHeading[1] * startHandle],
    [last[0] + endHeading[0] * endHandle, last[1] + endHeading[1] * endHandle],
    last,
  ];
}

/** Moves t toward the place on the curve nearest to the point (one Newton step). */
function nearerTime(controls, t, point) {
  const s = 1 - t;
  const onCurve = bezierPoint(controls, t);
  let numerator = 0;
  let denominator = 0;
  for (const axis of [0, 1]) {
    const [p0, p1, p2, p3] = controls.map((control) => control[axis]);
    const slope = 3 * (s * s * (p1 - p0) + 2 * t * s * (p2 - p1) + t * t * (p3 - p2));
    const bend = 6 * (s * (p2 - 2 * p1 + p0) + t * (p3 - 2 * p2 + p1));
    const offset = onCurve[axis] - point[axis];
    numerator += offset * slope;
    denominator += slope * slope + offset * bend;
  }
  if (Math.abs(denominator) <= 1e-9) return t;
  return Math.min(1, Math.max(0, t - numerator / denominator));
}

/**
 * Schneider's curve fitting: one cubic if it's close enough, or else split at the worst point and fit each half.
 * startHeading points into the stretch at its start, endHeading into it at its end.
 */
function fitCurve(points, startHeading, endHeading, tolerance) {
  const last = points.length - 1;
  if (last < 3) return points;

  // Each point's place along the stretch, from 0 to 1
  let times = [0];
  for (let i = 1; i <= last; i++) {
    times.push(times[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const length = times[last];
  times = times.map((time) => time / length);

  let splitAt = last >> 1;
  for (let attempt = 0; attempt < 6; attempt++) {
    const controls = bestBezier(points, times, startHeading, endHeading, length);
    let worst = 0;
    for (let i = 1; i < last; i++) {
      const [x, y] = bezierPoint(controls, times[i]);
      const distance = Math.hypot(x - points[i][0], y - points[i][1]);
      if (distance > worst) {
        worst = distance;
        splitAt = i;
      }
    }
    if (worst <= tolerance) return points.map((_, i) => bezierPoint(controls, i / last));
    if (worst > tolerance * 4) break; // too far off for a better fit of the same curve to help
    times = times.map((time, i) => (i === 0 || i === last ? time : nearerTime(controls, time, points[i])));
  }

  splitAt = Math.min(last - 1, Math.max(1, splitAt));
  const reach = Math.max(2, Math.min(8, splitAt, last - splitAt));
  const before = points[Math.max(0, splitAt - reach)];
  const after = points[Math.min(last, splitAt + reach)];
  const headingBack = direction(points[splitAt], before);
  const headingOn = direction(points[splitAt], after);
  const through = direction(after, before);
  // A real corner stays a corner: each half gets its own heading there. Elsewhere the halves join smoothly.
  const isCorner = headingBack[0] * headingOn[0] + headingBack[1] * headingOn[1] > -0.5;
  return [
    ...fitCurve(points.slice(0, splitAt + 1), startHeading, isCorner ? headingBack : through, tolerance).slice(0, -1),
    ...fitCurve(points.slice(splitAt), isCorner ? headingOn : [-through[0], -through[1]], endHeading, tolerance),
  ];
}
