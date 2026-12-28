// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  GRID,
  area,
  bounds,
  bridge,
  dab,
  dxf,
  findAxis,
  finish,
  fitPath,
  flatten,
  mirror,
  outline,
  path,
  pathsOf,
  readLength,
  record,
  recordText,
  repoError,
  setRecord,
  simplify,
  size,
  sizeOfAll,
  slug,
  smooth,
  squareUp,
  svg,
  tidy,
  warp,
} from '../site/core.js';

// ---------- helpers ----------

function assertNear(actual, expected, tolerance, what = '') {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} is not within ${tolerance} of ${expected}`);
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const turnBy = (angle, [x, y]) => [
  x * Math.cos(angle) - y * Math.sin(angle),
  x * Math.sin(angle) + y * Math.cos(angle),
];

/** A closed ring through the corners, with this many points along each side. */
function ringThrough(corners, pointsOn) {
  return corners.flatMap(([x, y], i) => {
    const [nextX, nextY] = corners[(i + 1) % corners.length];
    const count = pointsOn(distance([x, y], [nextX, nextY]));
    return Array.from({ length: count }, (_, j) => {
      const t = j / count;
      return [x + (nextX - x) * t, y + (nextY - y) * t];
    });
  });
}

function rectangle(width, height, angle = 0) {
  const corners = [
    [-width / 2, -height / 2],
    [width / 2, -height / 2],
    [width / 2, height / 2],
    [-width / 2, height / 2],
  ];
  return corners.map((corner) => {
    const [x, y] = turnBy(angle, corner);
    return [500 + x, 500 + y];
  });
}

// ---------- text ----------

test('lengths are read in mm, cm and inches', () => {
  const lengths = {
    185: 185,
    '185 mm': 185,
    '18,5cm': 185,
    '7 1/4 in': 184.15,
    '7-1/4"': 184.15,
    '1/2 in': 12.7,
    '7.25in': 184.15,
  };
  for (const [text, mm] of Object.entries(lengths)) assertNear(readLength(text), mm, 1e-6, text);
  for (const text of ['', 'abc', '0', '1/0 in', '-5', '185 kg']) assert.equal(readLength(text), null, text);
});

test('names become tidy folders', () => {
  assert.equal(slug('  Knipex 08 22 185 S01 '), 'knipex-08-22-185-s01');
  assert.equal(slug('///'), '');
  assert.equal(repoError('me/tool-record'), '');
  assert.ok(repoError('tool-record'));
});

// ---------- from mask to outline ----------

test('the outline follows a soft-edged ellipse to a fraction of a cell, and ignores holes and specks', () => {
  const [centerX, centerY] = [500.3, 511.7];
  const [radiusX, radiusY] = [300, 90];
  const mask = Float32Array.from({ length: GRID * GRID }, (_, i) => {
    const x = i % GRID;
    const y = Math.floor(i / GRID);
    const inside = (1 - Math.hypot((x - centerX) / radiusX, (y - centerY) / radiusY)) * radiusY;
    return Math.min(1, Math.max(0, 0.5 + inside / 2));
  });
  dab(mask, 500, 512, 20, 20, 0); // a hole
  dab(mask, 60, 60, 25, 25, 1); // a speck

  const ring = outline(mask);
  const trueArea = Math.PI * radiusX * radiusY;
  assertNear(Math.abs(area(ring)), trueArea, trueArea * 0.003, 'area');

  const [left, top, right, bottom] = bounds(smooth(ring, 1, 1.5));
  const [length, width] = [right - left, bottom - top];
  assertNear(length, 600, 1, 'length');
  assertNear(width, 180, 1, 'width');
});

test('the outline closes at the edge of the mask, and copes with cells that only touch at a corner', () => {
  const corner = new Float32Array(GRID * GRID);
  for (let y = 0; y < 100; y++) corner.fill(1, y * GRID, y * GRID + 200);
  assertNear(Math.abs(area(outline(corner))), 20000, 200, 'area');

  const touching = new Float32Array(64);
  for (const cell of [9, 10, 17, 18, 27]) touching[cell] = 1;
  assert.ok(outline(touching, 8).length >= 8);
  assert.equal(outline(new Float32Array(64), 8), null, 'nothing there');
});

test('extra points along straight sides are dropped', () => {
  const corners = [
    [0, 0],
    [100, 0],
    [100, 50],
    [0, 50],
  ];
  assert.equal(simplify(ringThrough(corners, Math.round), 0.05).length, 4);
});

// ---------- the path ----------

/** The furthest any of the points is from the path. */
const furthestFrom = (nodes, points) => Math.max(...points.map((point) => distanceToRing(point, flatten(nodes))));

/** Shakes each point of a ring by up to this much, the same way every time. */
function shaken(ring, amount) {
  return ring.map(([x, y], i) => [x + amount * Math.sin(i * 1.7), y + amount * Math.cos(i * 2.3)]);
}

test('a rectangle comes back as four sharp corners', () => {
  const corners = [
    [0, 0],
    [30, 0],
    [30, 120],
    [0, 120],
  ];
  const { path: nodes } = fitPath(shaken(ringThrough(corners, Math.round), 0.05));
  assert.equal(nodes.length, 4);
  assert.ok(nodes.every(([, , bulge]) => bulge === 0));
  for (const corner of corners) {
    assert.ok(Math.min(...nodes.map((node) => distance(node, corner))) < 0.15, `corner ${corner}`);
  }
});

test('a slot comes back as two lines and a few arcs that run smoothly into them', () => {
  const ring = [];
  for (let y = 10; y < 110; y++) ring.push([20, y]);
  for (let i = 0; i < 40; i++) {
    ring.push([10 + 10 * Math.cos((i * Math.PI) / 40), 110 + 10 * Math.sin((i * Math.PI) / 40)]);
  }
  for (let y = 110; y > 10; y--) ring.push([0, y]);
  for (let i = 0; i < 40; i++) {
    ring.push([10 - 10 * Math.cos((i * Math.PI) / 40), 10 - 10 * Math.sin((i * Math.PI) / 40)]);
  }
  const { path: nodes, worst } = fitPath(ring);
  assert.ok(nodes.length <= 12, `${nodes.length} points`);
  assert.ok(worst <= 0.3);

  // Nowhere does the way it's heading jump
  nodes.forEach(([x, y, bulge], i) => {
    const before = nodes.at(i - 1);
    const next = nodes[(i + 1) % nodes.length];
    const arriving = Math.atan2(y - before[1], x - before[0]) + 2 * Math.atan(before[2]);
    const leaving = Math.atan2(next[1] - y, next[0] - x) - 2 * Math.atan(bulge);
    assertNear(Math.sin(arriving - leaving), 0, 0.04, `turn at ${x}, ${y}`);
  });
});

test('the path stays as close as asked, and takes fewer points the looser it is', () => {
  const ring = shaken(taperedTool(0.3), 0.3).map(([x, y]) => [x / 5, y / 5]); // 200 mm long
  const counts = [0.15, 0.3, 0.6].map((tolerance) => {
    const { path: nodes, worst } = fitPath(ring, { tolerance });
    assert.ok(worst <= tolerance + 0.01, `${worst} strays past ${tolerance}`);
    assert.ok(furthestFrom(nodes, ring) < tolerance + 0.6, 'corners, which are sharpened, included');
    return nodes.length;
  });
  assert.ok(counts[0] >= counts[1] && counts[1] >= counts[2], String(counts));
  assert.ok(counts[1] < 50, `${counts[1]} points`);
});

test('a symmetrical tool gets a path that is exactly the same on both sides', () => {
  const ring = taperedTool(0).map(([x, y]) => [(y - TOOL_START[1]) / 5, (x - TOOL_START[0]) / 5]);
  const { path: nodes } = fitPath(ring, { axisX: 0 });
  for (const [x, y] of nodes) {
    assert.ok(Math.min(...nodes.map((node) => distance(node, [-x, y]))) < 1e-9, `${x}, ${y} has no twin`);
  }
});

// ---------- true size ----------

test('a typed length sets the scale, and the tool stands upright', () => {
  for (const angle of [0, 0.3, -0.3, 1.2, 1.57, 2.8]) {
    const shape = finish(rectangle(40, 400, angle), { length: 185 });
    assert.equal(shape.length, 185);
    assertNear(shape.width, 18.5, 0.1, 'width');
    const [width, height] = size(shape.points);
    assertNear(height, 185, 0.05, 'height');
    assertNear(width, 18.5, 0.05, 'width of the points');
  }
  assert.equal(finish(rectangle(40, 400), {}), null, 'no size, no shape');
});

test('the end nearer the top stays at the top, and the shape is never mirrored', () => {
  const letterL = [
    [0, 0],
    [30, 0],
    [30, 300],
    [100, 300],
    [100, 400],
    [0, 400],
  ];
  for (const angle of [0, 0.4, -0.4]) {
    const { points } = finish(
      letterL.map((point) => turnBy(angle, point)),
      { length: 400 },
    );
    const bottom = points.filter(([, y]) => y > 395).map(([x]) => x);
    const top = points.filter(([, y]) => y < 5).map(([x]) => x);
    assert.ok(Math.max(...bottom) > 95, 'the foot points right');
    assert.ok(Math.max(...top) < 35 && Math.min(...top) < 5, 'the stem is on the left');
  }
});

test('scissors stand the way they are shown, though a slanted box around them would be smaller', () => {
  // A blade on the right, and two handles of which the left one reaches further out
  const scissors = [
    [45, 0],
    [60, 90],
    [80, 125],
    [70, 160],
    [55, 164],
    [40, 150],
    [30, 160],
    [15, 157],
    [0, 125],
    [30, 90],
  ];
  const shape = finish(scissors, { length: 164 });
  assertNear(shape.width, 80, 1.5, 'width');
  const [across] = shape.points.reduce((best, point) => (point[1] < best[1] ? point : best));
  assertNear(across, 45, 5, 'the tip of the blade is above the middle');
  const slanted = scissors.map((point) => turnBy(0.5, point));
  assertNear(finish(slanted, { length: 164 }).width, shape.width, 0.2, 'a slant is measured along the tool');
  const straightened = finish(slanted, { length: 164, viewAngle: -0.5, isStraightened: true });
  assertNear(straightened.width, 80, 0.01, 'straightened by hand, it is as it was');
});

test('turning the photo on screen turns the outline end for end, and changes nothing else', () => {
  const wedge = [
    [0, 0],
    [30, 0],
    [60, 400],
    [-30, 400],
  ];
  const paper = [
    [-100, -50],
    [116, -50],
    [116, 450],
    [-100, 450],
  ];
  const widthAtTop = ({ points }) => {
    const top = points.filter(([, y]) => y < 5).map(([x]) => x);
    return Math.max(...top) - Math.min(...top);
  };
  for (const options of [{ length: 200 }, { ref: { corners: paper, w: 108, h: 250 } }]) {
    const asShot = finish(wedge, options);
    for (const [degrees, isTurnedOver] of [
      [80, false],
      [180, true],
      [-100, true],
    ]) {
      const turned = finish(wedge, { ...options, viewAngle: (degrees * Math.PI) / 180 });
      assert.equal(turned.length, asShot.length);
      assert.equal(turned.width, asShot.width);
      assert.equal(widthAtTop(turned) > 40, isTurnedOver, `${degrees} degrees`);
    }
    const lay = sizeOfAll([asShot.asItLay(1)]);
    const quarter = sizeOfAll([finish(wedge, { ...options, viewAngle: Math.PI / 2 }).asItLay(1)]);
    assertNear(quarter.width, lay.height, 0.01, 'in a set, as long across as it was down');
    assertNear(quarter.height, lay.width, 0.01);
  }
});

test('squaring up undoes perspective, with or without a length', () => {
  const throughCamera = ([x, y]) => {
    const depth = 1 + 0.0008 * x + 0.0005 * y;
    return [(3 * x + 0.2 * y + 90) / depth, (0.1 * x + 3.1 * y + 60) / depth];
  };
  const [paperWidth, paperHeight] = [215.9, 279.4];
  const paper = [
    [0, 0],
    [paperWidth, 0],
    [paperWidth, paperHeight],
    [0, paperHeight],
  ];
  const tool = [
    [50, 40],
    [80, 40],
    [80, 240],
    [50, 240],
  ];
  const ref = { corners: paper.map(throughCamera), w: paperWidth, h: paperHeight };
  const seen = ringThrough(tool, () => 40).map(throughCamera);

  const measured = finish(seen, { ref });
  assertNear(measured.length, 200, 0.1, 'length');
  assertNear(measured.width, 30, 0.1, 'width');

  const typed = finish(seen, { ref, length: 190 });
  assertNear(typed.length, 190, 0.01, 'typed length');
  assertNear(typed.width, 28.5, 0.1, 'width to match');
  assertNear(typed.flat, 200, 0.1, 'length by the paper');

  const toUnitSquare = squareUp(ref.corners, 1, 1);
  assertNear(toUnitSquare(ref.corners[2])[0], 1, 1e-9);
});

test('a typed width checks the length, and stretches the outline only when asked', () => {
  const ring = rectangle(40, 400, 0.3);
  assertNear(finish(ring, { length: 200, width: 20 }).off, 0, 0.01, 'they agree');

  const checked = finish(ring, { length: 200, width: 22 });
  assertNear(checked.width, 20, 0.1, 'width as traced');
  assertNear(checked.off, -1 / 11, 0.01, 'how far off');
  assert.equal(checked.fitted, false);

  const stretched = finish(ring, { length: 200, width: 22, fit: true });
  assert.equal(stretched.fitted, true);
  assert.deepEqual([stretched.width, stretched.length], [22, 200]);
  const [width, height] = size(stretched.points);
  assertNear(width, 22, 0.1);
  assertNear(height, 200, 0.1);

  const tooFar = finish(ring, { length: 200, width: 40, fit: true });
  assert.equal(tooFar.fitted, false);
  assertNear(tooFar.width, 20, 0.1, 'left as traced');

  assertNear(finish(ring, { width: 20 }).length, 200, 1, 'the width alone sets the scale');
});

test('a point taken to another rectangle and back ends where it started', () => {
  const inPhoto = [
    [10, 12],
    [300, 40],
    [280, 400],
    [30, 380],
  ];
  const flat = [
    [0, 0],
    [5, 0],
    [5, 7],
    [0, 7],
  ];
  const back = warp(flat, inPhoto)(warp(inPhoto, flat)([120, 200]));
  assertNear(distance(back, [120, 200]), 0, 1e-6);
});

// ---------- files ----------

test('arcs go into the SVG and the DXF as arcs, and into the points as short steps', () => {
  // A 20 by 60 slot: two straight sides and two half circles, each drawn as two arcs
  const quarter = Math.tan(Math.PI / 8);
  const slot = [
    [20, 10, 0],
    [20, 50, quarter],
    [10, 60, quarter],
    [0, 50, 0],
    [0, 10, quarter],
    [10, 0, quarter],
  ];
  assert.deepEqual(size(slot), [20, 60]);
  assert.equal(path(slot), 'M20 10L20 50A10 10 0 0 1 10 60A10 10 0 0 1 0 50L0 10A10 10 0 0 1 10 0A10 10 0 0 1 20 10Z');
  assert.equal(
    path([
      [0, 0],
      [5, 0],
      [5, 9],
    ]),
    'M0 0L5 0L5 9Z',
    'plain points are joined by lines',
  );
  const trueArea = 20 * 40 + Math.PI * 100;
  assertNear(Math.abs(area(flatten(slot))), trueArea, trueArea * 0.002, 'area');
  const text = dxf([slot]);
  assert.equal(text.match(/VERTEX/g).length, 6);
  assert.equal(text.match(/^42\n-0\.4142/gm).length, 4, 'the bulges turn the other way, as y does');
});

test('files are true size, and the record holds the points and sizes', () => {
  const shape = finish(rectangle(40, 400), { length: 185 });
  const trace = record({ name: 'A <b> & "c"', shape, thickness: 11.3, scale: 'typed length' });
  assert.equal(trace.thickness, 11.3);
  assert.match(svg([trace.outline], trace.name), /width="18.5mm" height="185mm".*&lt;b&gt; &amp;/);
  assert.match(svg([trace.outline], 'A', '11.3 mm thick'), /<desc>11.3 mm thick<.desc>/);
  assert.equal(dxf([trace.outline]).match(/VERTEX/g).length, 4);
  assert.equal(JSON.parse(recordText(trace)).outline.length, 4);
  assert.ok(recordText(trace).split('\n').length < 40, 'short enough to read');
});

// ---------- Simplify ----------

/** 400 by 100, with a wiggle in the middle of its top side. */
function wigglyRectangle() {
  const corners = [
    [0, 0],
    [400, 0],
    [400, 100],
    [0, 100],
  ];
  const ring = ringThrough(corners, Math.round);
  return ring.map(([x, y]) => (y === 0 && x > 100 && x < 300 ? [x, 1.5 * Math.sin(x / 5)] : [x, y]));
}

test('Simplify takes the wiggle out where it is painted and leaves the rest alone', () => {
  const ring = wigglyRectangle();
  const isPainted = ([x, y]) => x > 80 && x < 320 && y < 20;
  const tidied = tidy(ring, (point) => (isPainted(point) ? 5 : 0));

  const middle = tidied.filter(([x, y]) => x > 90 && x < 310 && y < 20);
  assert.ok(Math.max(...middle.map(([, y]) => Math.abs(y))) < 0.4, 'the wiggle is gone');
  const kept = new Set(tidied.map(String));
  assert.ok(ring.filter((point) => !isPainted(point)).every((point) => kept.has(String(point))));
  assert.equal(
    tidy(ring, () => 0),
    ring,
  );
});

test('Simplify never moves the edge further than allowed, and keeps corners', () => {
  const ring = wigglyRectangle();
  const distanceTo = (point, others) => Math.min(...others.map((other) => distance(point, other)));
  for (const allowed of [1, 3, 8]) {
    const tidied = tidy(ring, () => allowed);
    const isClose = (point, others) => distanceTo(point, others) <= allowed + 1; // points are 1 apart
    assert.ok(tidied.every((point) => point.every(Number.isFinite) && isClose(point, ring)));
    const corners = [
      [0, 0],
      [400, 0],
      [400, 100],
      [0, 100],
    ];
    for (const corner of corners) assert.ok(isClose(corner, tidied), `corner ${corner}, ${allowed} allowed`);
  }
});

test('Simplify turns a small step into a gentle slope', () => {
  const corners = [
    [0, 0],
    [150, 0],
    [150, 6],
    [300, 6],
    [300, 206],
    [0, 206],
  ];
  const isPainted = ([x, y]) => x > 80 && x < 220 && y < 20;
  const tidied = tidy(ringThrough(corners, Math.round), (point) => (isPainted(point) ? 6 : 0));
  const top = tidied.filter(([x, y]) => x > 81 && x < 219 && y < 20);
  const slopes = top.slice(1).map(([x, y], i) => Math.abs((y - top[i][1]) / (x - top[i][0])));
  assert.ok(Math.max(...slopes) < 0.2, `steepest ${Math.max(...slopes)}`);
});

// ---------- symmetry ----------

const TOOL_START = [300, 200];

/** A tapered tool, 1000 long and turned, with a lump in the middle of one side. */
function taperedTool(angle, lump = 0) {
  const halfWidth = (along) => 40 + 25 * Math.sin(along / 90) + along * 0.03;
  const stations = Array.from({ length: 501 }, (_, i) => i * 2);
  const left = stations.map((x) => [x, halfWidth(x) + (Math.abs(x - 500) < 40 ? lump : 0)]);
  const right = stations.map((x) => [x, -halfWidth(x)]).reverse();
  return [...left, ...right].map((point) => {
    const [x, y] = turnBy(angle, point);
    return [TOOL_START[0] + x, TOOL_START[1] + y];
  });
}

function distanceToRing(point, ring) {
  let nearest = Infinity;
  ring.forEach((start, i) => {
    const end = ring[(i + 1) % ring.length];
    const side = [end[0] - start[0], end[1] - start[1]];
    const along = (point[0] - start[0]) * side[0] + (point[1] - start[1]) * side[1];
    const t = Math.max(0, Math.min(1, along / (side[0] ** 2 + side[1] ** 2 || 1)));
    nearest = Math.min(nearest, distance(point, [start[0] + side[0] * t, start[1] + side[1] * t]));
  });
  return nearest;
}

/** How far apart two rings are, leaving out the worst 2% of points. */
function gapBetween(ring, other) {
  const gaps = ring.filter((_, i) => i % 5 === 0).map((point) => distanceToRing(point, other));
  return gaps.sort((a, b) => a - b)[Math.floor(gaps.length * 0.98)];
}

test('the centerline is found on a turned tool, even with a lump on one side', () => {
  const tools = [
    { angle: 0.3, lump: 0 },
    { angle: 1.4, lump: 0 },
    { angle: -0.7, lump: 25 },
  ];
  for (const { angle, lump } of tools) {
    const { a, b } = findAxis(taperedTool(angle, lump));
    const direction = [b[0] - a[0], b[1] - a[1]];
    const angleOff = Math.atan2(direction[1], direction[0]) - angle;
    assertNear(Math.sin(angleOff), 0, 0.003, 'angle'); // it can run either way
    const cross = (TOOL_START[0] - a[0]) * direction[1] - (TOOL_START[1] - a[1]) * direction[0];
    assertNear(cross / Math.hypot(...direction), 0, 2, 'distance from the middle');
  }
});

test('folding keeps the chosen side, and part of a tool can be left alone', () => {
  const angle = 0.3;
  const clean = taperedTool(angle);
  const lumpy = taperedTool(angle, 20);
  const onCenterline = (along) => {
    const [x, y] = turnBy(angle, [along, 0]);
    return [TOOL_START[0] + x, TOOL_START[1] + y];
  };
  const line = { a: onCenterline(-40), b: onCenterline(1040) };
  const areaOf = (ring) => Math.abs(area(ring));

  const cleanSide = mirror(lumpy, { ...line, keep: -1 });
  assert.ok(gapBetween(cleanSide.points, clean) < 0.6, 'the lump is gone');
  const lumpySide = mirror(lumpy, { ...line, keep: 1 });
  assert.ok(areaOf(lumpySide.points) > areaOf(lumpy) + 1000, 'the lump is on both sides');
  const average = mirror(lumpy, line);
  assertNear(areaOf(average.points) / areaOf(lumpy), 1, 0.004, 'the average keeps its area');

  const lowerEnd = mirror(lumpy, { ...line, keep: -1, from: 0.65, to: 1 });
  assert.ok(gapBetween(lowerEnd.points, lumpy) < 0.6, 'the lump is outside the stretch, so it stays');
  assert.ok(mirror(clean, line).gap < 0.6 && cleanSide.gap > 10, 'the gap tells even from uneven');
});

test('a folded outline stands straight on its centerline', () => {
  const ring = taperedTool(1.4);
  const { a, b } = findAxis(ring);
  const { points, length } = finish(ring, { length: 200, axis: [a, b] });
  assert.equal(length, 200);
  const halfway = points.filter(([, y]) => Math.abs(y - 100) < 3).map(([x]) => x);
  const [width] = size(points);
  assertNear(Math.min(...halfway) + Math.max(...halfway), width, 0.4, 'both sides are as far in');
});

test('a set keeps each tool at its own size, where it lay', () => {
  // Two bars on a sheet of 200 x 200 mm, at 5 pixels to the mm, the second lying a little turned
  const corners = [
    [0, 0],
    [1000, 0],
    [1000, 1000],
    [0, 1000],
  ];
  const ref = { corners, w: 200, h: 200 };
  const bar = (x, y, turn) => {
    const across = [Math.cos(turn), Math.sin(turn)];
    return [
      [-25, -250],
      [25, -250],
      [25, 250],
      [-25, 250],
    ].map(([u, v]) => [x + u * across[0] - v * across[1], y + u * across[1] + v * across[0]]);
  };
  const shapes = [bar(200, 500, 0), bar(500, 500, 0.1)].map((pixels) => finish(pixels, { ref, tolerance: 0.15 }));
  const trace = setRecord({
    name: 'Two bars',
    tools: shapes.map((shape, i) => ({ name: `Bar ${i + 1}`, thickness: null, shape })),
    setScale: 1,
    scale: 'reference',
  });
  assert.equal(trace.outline, undefined, 'an older reader has to see that it is not one tool');
  assert.equal(trace.tools.length, 2);
  const middles = trace.tools.map(({ outline }) =>
    [0, 1].map((axis) => {
      const values = outline.map((point) => point[axis]);
      return (Math.min(...values) + Math.max(...values)) / 2;
    }),
  );
  assert.ok(Math.abs(middles[1][0] - middles[0][0] - 60) < 0.1, `apart ${middles[1][0] - middles[0][0]}`);
  assert.ok(Math.abs(middles[1][1] - middles[0][1]) < 0.1);
  assert.deepEqual(
    trace.tools.map(({ length }) => length),
    [100, 100],
  );
  const lows = trace.tools.flatMap(({ outline }) => outline).map(([x, y]) => Math.min(x, y));
  assert.ok(Math.abs(Math.min(...lows)) < 0.02, 'it starts at 0,0');
  assert.equal(dxf(pathsOf(trace)).match(/POLYLINE/g).length, 2);
  assert.equal(svg(pathsOf(trace), 'Two bars').match(/<path/g).length, 2);
});

test('the outline runs on underneath a rubber band', () => {
  // A bar along x with a band around it that stands out 8 at the top and the bottom
  const ring = [];
  for (let x = 0; x < 400; x++) ring.push([x, x > 180 && x < 220 ? -8 : 0]);
  for (let x = 400; x > 0; x--) ring.push([x, x > 180 && x < 220 ? 58 : 50]);
  const bridged = bridge(ring, ([x]) => x > 170 && x < 230);
  for (const [, y] of bridged) assert.ok(Math.abs(y) < 0.01 || Math.abs(y - 50) < 0.01, `y ${y}`);
  assert.equal(
    bridge(ring, () => false),
    ring,
  );
});
