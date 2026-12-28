// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Finding the tool, on drawn photos where the right answer is known.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findTools, prepareCloseUp, traceEdge } from '../site/finder.js';

const WIDTH = 300;
const HEIGHT = 400;

/** A rounded bar in the middle of the picture. */
const isBar = (x, y) => {
  const nearestY = Math.min(300, Math.max(100, y));
  return Math.hypot(x - 150, y - nearestY) <= 30;
};

/** A steady stand-in for camera noise, from -1 to 1. */
const noise = (i) => ((Math.sin(i * 12.9898) * 43758.5453) % 1) * 2 - (Math.sin(i * 12.9898) > 0 ? 1 : -1);

/** Draws a photo. colorAt gives [red, green, blue] for a cell. */
function photo(colorAt) {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const color = colorAt(i % WIDTH, Math.floor(i / WIDTH));
    color.forEach((value, j) => {
      data[i * 4 + j] = value + 3 * noise(i * 3 + j);
    });
    data[i * 4 + 3] = 255;
  }
  return { data, width: WIDTH, height: HEIGHT };
}

/** How much the traced tool and the bar have in common: 1 is a perfect match. */
function matchWithBar(image, sheetMarks = null, options = {}) {
  const [found, ...others] = findTools(image, sheetMarks);
  assert.ok(found, 'something was found');
  assert.equal(others.length, 0, 'and only one');
  const cover = traceEdge(prepareCloseUp(image, found, { x: 0, y: 0, w: WIDTH, h: HEIGHT }), options);
  let both = 0;
  let either = 0;
  cover.forEach((value, i) => {
    const isTraced = value > 0.5;
    const isTool = isBar(i % WIDTH, Math.floor(i / WIDTH));
    if (isTraced && isTool) both++;
    if (isTraced || isTool) either++;
  });
  return both / either;
}

const lighter = (color, share) => color.map((value) => value * share);

test('a tool stands out from a surface that is brighter on one side', () => {
  const match = matchWithBar(photo((x, y) => (isBar(x, y) ? [170, 40, 35] : lighter([190, 188, 180], 0.6 + x / 750))));
  assert.ok(match > 0.97, `match ${match}`);
});

test('lines printed on the mat are not part of the tool', () => {
  const match = matchWithBar(
    photo((x, y) => {
      if (isBar(x, y)) return [60, 58, 55];
      return x % 40 === 0 || y % 40 === 0 ? [210, 200, 170] : [60, 120, 170];
    }),
  );
  assert.ok(match > 0.96, `match ${match}`);
});

test('a hard shadow beside a dark tool is left out', () => {
  const mat = [80, 140, 190];
  const match = matchWithBar(
    photo((x, y) => {
      if (isBar(x, y)) return [75, 60, 45];
      return isBar(x + 14, y - 6) ? lighter(mat, 0.12) : mat;
    }),
  );
  assert.ok(match > 0.95, `match ${match}`);
});

// On the photo sheet. Gray reads the same as white paper in a shadow, so only the edges can tell them apart.
const paper = [225, 218, 205];
const softShadow = (x, y) => 1 - 0.3 * Math.exp(-(((x - 105) / 30) ** 2) - ((y - 200) / 80) ** 4);

test('gray parts of a tool on paper are kept, and a soft shadow is not', () => {
  const match = matchWithBar(
    photo((x, y) => {
      if (isBar(x, y)) return y % 100 < 50 ? [45, 44, 46] : [125, 130, 131];
      return lighter(paper, softShadow(x, y));
    }),
    [],
  );
  assert.ok(match > 0.95, `match ${match}`);
});

test('a dim photo of a tool on paper traces the same', () => {
  const match = matchWithBar(
    photo((x, y) => lighter(isBar(x, y) ? [125, 130, 131] : lighter(paper, softShadow(x, y)), 0.45)),
    [],
  );
  assert.ok(match > 0.95, `match ${match}`);
});

test('the shadow control takes a shadow out that was traced, and leaves the tool alone', () => {
  // Half in the shade, with an edge nearly as steep as a tool's
  const shade = (x, y) => 1 - 0.55 / (1 + Math.exp((Math.hypot(x - 125, y - 210) - 48) / 1.5));
  const image = photo((x, y) => (isBar(x, y) ? [170, 40, 35] : lighter(paper, shade(x, y))));
  const matches = [-1, 0, 0.5, 1].map((shadow) => matchWithBar(image, [], { shadow }));
  assert.ok(matches[0] < 0.85, `all the way down the shadow counts as tool: ${matches}`);
  assert.ok(matches[2] > 0.95 && matches[3] > 0.95, `further up it doesn't: ${matches}`);
  assert.ok(matchWithBar(image, [], { shadow: 0.5, isQuick: true }) > 0.93, 'nor while the slider moves');
});

test("the sheet's corner marks and print are not taken for the tool", () => {
  const isMark = (x, y) => x > 10 && x < 90 && y > 10 && y < 90;
  const isPrint = (x, y) => y > 350 && y < 360 && x > 60 && x < 240 && x % 5 < 2;
  const match = matchWithBar(
    photo((x, y) => {
      if (isMark(x, y) || isPrint(x, y)) return [30, 30, 30];
      return isBar(x, y) ? [125, 130, 131] : paper;
    }),
    [
      [
        [10, 10],
        [90, 10],
        [90, 90],
        [10, 90],
      ],
    ],
  );
  assert.ok(match > 0.95, `match ${match}`);
});

test('an opening in a tool is filled, even when a slit leads into it', () => {
  const isOpening = (x, y) => Math.hypot(x - 150, y - 130) < 14 || (Math.abs(x - 150) < 2 && y < 130);
  const match = matchWithBar(
    photo((x, y) => (isBar(x, y) && !isOpening(x, y) ? [45, 44, 46] : paper)),
    [],
  );
  assert.ok(match > 0.97, `match ${match}`);
});

test('an empty surface has no tool on it', () => {
  assert.deepEqual(findTools(photo(() => [120, 130, 140])), []);
  assert.deepEqual(
    findTools(
      photo(() => paper),
      [],
    ),
    [],
  );
});

test('every tool on the sheet is found, from left to right', () => {
  const isDriver = (x, y, middle) => {
    if (y < 80 || y > 320) return false;
    return Math.abs(x - middle) < (y < 180 ? 5 : 17); // a thin shaft over a handle
  };
  const image = photo((x, y) => {
    if (isDriver(x, y, 70)) return y < 180 ? [120, 122, 125] : [30, 120, 50];
    if (isDriver(x, y, 150)) return y < 180 ? [90, 92, 95] : [230, 190, 30];
    return isDriver(x, y, 230) ? [45, 44, 46] : paper;
  });
  const found = findTools(image, []);
  assert.deepEqual(
    found.map(({ x0, x1 }) => Math.round((x0 + x1) / 20) * 10),
    [70, 150, 230],
  );
  for (const { y0, y1 } of found) assert.ok(Math.abs(y1 - y0 - 240) < 8, `length ${y1 - y0}`);
  assert.equal(findTools(image, [], 1).length, 1);
});
