// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Paths made of straight lines and circular arcs.
//
// A path is a closed ring of nodes, [x, y, bulge]. The bulge says how the path gets from that node to the next one:
// 0 is a straight line, and otherwise an arc, with the bulge the tangent of a quarter of the angle it turns through.
// It's what DXF files use. Positive turns from x toward y.

/** How far, in mm, a flattened arc may sit from the true one. */
const FLAT_TOLERANCE = 0.02;

/** Below this, an arc is straight for every purpose here. */
const STRAIGHT = 1e-6;

/** The circle an arc is part of, or null for a straight line. */
export function circleOf([ax, ay], [bx, by], bulge = 0) {
  if (Math.abs(bulge) < STRAIGHT) return null;
  const toCenter = (1 - bulge * bulge) / (4 * bulge);
  return {
    x: (ax + bx) / 2 - (by - ay) * toCenter,
    y: (ay + by) / 2 + (bx - ax) * toCenter,
    radius: (Math.hypot(bx - ax, by - ay) * (1 + bulge * bulge)) / (4 * Math.abs(bulge)),
    sweep: 4 * Math.atan(bulge),
  };
}

/** The bulge of the arc that leaves a in the given direction, in radians, and ends at b. */
export function bulgeFrom([ax, ay], heading, [bx, by]) {
  const turn = Math.atan2(by - ay, bx - ax) - heading;
  return Math.tan(Math.atan2(Math.sin(turn), Math.cos(turn)) / 2);
}

/** The same as Math.hypot, which is many times slower. Fitting a path asks for millions of these. */
const lengthOf = (dx, dy) => Math.sqrt(dx * dx + dy * dy);

/** Returns a function giving the distance from a point to the arc or line from a to b. */
export function distanceTo(a, b, bulge) {
  const circle = circleOf(a, b, bulge);
  const [ax, ay] = a;
  const [bx, by] = b;
  if (!circle) {
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy || 1;
    return ([x, y]) => {
      const share = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / lengthSquared));
      return lengthOf(ax + dx * share - x, ay + dy * share - y);
    };
  }
  const { x: centerX, y: centerY, radius, sweep } = circle;
  const middle = Math.atan2(ay - centerY, ax - centerX) + sweep / 2;
  const middleX = Math.cos(middle);
  const middleY = Math.sin(middle);
  const reach = Math.cos(Math.abs(sweep) / 2);
  return ([x, y]) => {
    const dx = x - centerX;
    const dy = y - centerY;
    const fromCenter = lengthOf(dx, dy);
    if (dx * middleX + dy * middleY >= reach * fromCenter) return Math.abs(fromCenter - radius);
    return Math.min(lengthOf(x - ax, y - ay), lengthOf(x - bx, y - by));
  };
}

/** The path as plain points, close enough together that nobody can tell. */
export function flatten(path, tolerance = FLAT_TOLERANCE) {
  const points = [];
  path.forEach((node, i) => {
    const next = path[(i + 1) % path.length];
    points.push([node[0], node[1]]);
    const circle = circleOf(node, next, node[2]);
    if (!circle) return;
    const { x, y, radius, sweep } = circle;
    const widestStep = 2 * Math.acos(Math.max(0, 1 - tolerance / radius)) || Math.PI;
    const steps = Math.ceil(Math.abs(sweep) / widestStep);
    const start = Math.atan2(node[1] - y, node[0] - x);
    for (let step = 1; step < steps; step++) {
      const angle = start + (sweep * step) / steps;
      points.push([x + radius * Math.cos(angle), y + radius * Math.sin(angle)]);
    }
  });
  return points;
}

/** The upright box around the path, arcs and all: [left, top, right, bottom]. */
export function pathBounds(path) {
  let [left, top] = path[0];
  let [right, bottom] = path[0];
  const include = (x, y) => {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  };
  path.forEach((node, i) => {
    include(node[0], node[1]);
    const circle = circleOf(node, path[(i + 1) % path.length], node[2]);
    if (!circle) return;
    const { x, y, radius, sweep } = circle;
    const start = Math.atan2(node[1] - y, node[0] - x);
    for (let quarter = 0; quarter < 4; quarter++) {
      const angle = (quarter * Math.PI) / 2;
      const ahead = sweep > 0 ? angle - start : start - angle; // from the arc's start, the way it turns
      const wrapped = ((ahead % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      if (wrapped < Math.abs(sweep)) include(x + radius * Math.cos(angle), y + radius * Math.sin(angle));
    }
  });
  return [left, top, right, bottom];
}
