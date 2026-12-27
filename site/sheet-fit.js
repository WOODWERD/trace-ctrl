// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Fits one or two photo sheets, lying on one table, to the marks seen in a photo, and works out where the camera was.
//
// A projection is eight numbers that turn a point on the sheet, in mm, into a point in the photo, in pixels.
// With a second sheet in view, three more say how it lies next to the first: moved across, moved down and turned.

import { solveEquations } from './equations.js';

const sumOfSquares = (values) => values.reduce((sum, value) => sum + value * value, 0);
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);

export function project(projection, [x, y]) {
  const [a, b, c, d, e, f, g, h] = projection;
  const depth = g * x + h * y + 1;
  return [(a * x + b * y + c) / depth, (d * x + e * y + f) / depth];
}

const move = ([across, down, angle], [x, y]) => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [cos * x - sin * y + across, sin * x + cos * y + down];
};

// ---------- a first guess ----------

/** The projection that best takes each point to its partner. */
function projectionBetween(from, to) {
  const rows = Array.from({ length: 8 }, () => new Array(9).fill(0));
  const add = (factors, value) => {
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) rows[i][j] += factors[i] * factors[j];
      rows[i][8] += factors[i] * value;
    }
  };
  from.forEach(([x, y], i) => {
    const [u, v] = to[i];
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  });
  return solveEquations(rows);
}

function middleOf(points) {
  const sum = (axis) => points.reduce((total, point) => total + point[axis], 0);
  return [sum(0) / points.length, sum(1) / points.length];
}

/** The move and turn that best take each point to its partner. */
function moveBetween(from, to) {
  const [fromX, fromY] = middleOf(from);
  const [toX, toY] = middleOf(to);
  let along = 0;
  let across = 0;
  from.forEach(([x, y], i) => {
    const before = [x - fromX, y - fromY];
    const after = [to[i][0] - toX, to[i][1] - toY];
    along += before[0] * after[0] + before[1] * after[1];
    across += before[0] * after[1] - before[1] * after[0];
  });
  const angle = Math.atan2(across, along);
  const [turnedX, turnedY] = move([0, 0, angle], [fromX, fromY]);
  return [toX - turnedX, toY - turnedY, angle];
}

function firstGuess(mainMarks, otherMarks) {
  const onSheet = mainMarks.flatMap((mark) => mark.onSheet);
  const inPhoto = mainMarks.flatMap((mark) => mark.corners);
  const projection = projectionBetween(onSheet, inPhoto);
  if (!projection || !otherMarks.length) return projection;

  const back = projectionBetween(inPhoto, onSheet);
  if (!back) return null;
  const otherOnSheet = otherMarks.flatMap((mark) => mark.onSheet);
  const otherOnMain = otherMarks.flatMap((mark) => mark.corners.map((corner) => project(back, corner)));
  return [...projection, ...moveBetween(otherOnSheet, otherOnMain)];
}

// ---------- making it exact ----------

/** About how much each of the eleven numbers has to change to matter, so that they weigh the same. */
const NUDGES = [1e-3, 1e-3, 1, 1e-3, 1e-3, 1, 1e-6, 1e-6, 0.1, 0.1, 1e-4];

/** Adjusts the numbers until the squares of missesOf(numbers) add up to the least (the Levenberg-Marquardt method). */
function refine(start, missesOf) {
  let numbers = start;
  let misses = missesOf(numbers);
  let caution = 1e-4; // more means smaller, safer steps
  for (let round = 0; round < 40; round++) {
    const effects = numbers.map((_, k) => {
      const step = NUDGES[k] * 0.01;
      const nudged = numbers.map((number, i) => (i === k ? number + step : number));
      return missesOf(nudged).map((miss, i) => ((miss - misses[i]) / step) * NUDGES[k]);
    });
    const rows = effects.map((effect, i) => {
      const factors = effects.map((other, j) => dot(effect, other) * (i === j ? 1 + caution : 1));
      return [...factors, -dot(effect, misses)];
    });
    const change = solveEquations(rows);
    if (!change) break;

    const next = numbers.map((number, i) => number + change[i] * NUDGES[i]);
    const nextMisses = missesOf(next);
    const gain = sumOfSquares(misses) - sumOfSquares(nextMisses);
    if (gain > 0) {
      numbers = next;
      misses = nextMisses;
      caution /= 5;
      if (gain < 1e-9 * sumOfSquares(misses) + 1e-12) break;
    } else {
      caution *= 8;
      if (caution > 1e8) break;
    }
  }
  return { numbers, misses };
}

/**
 * Fits the marks, [{ sheet: 0 or 1, onSheet, corners }], all at once. Returns null if they can't be fitted, or:
 *   projection  from the main sheet to the photo
 *   mainSheet   the one with more marks: 0 or 1
 *   markErrors  how far each mark is from the fit, in mm
 *   error       the same for all of them together (root mean square)
 */
export function fitSheets(marks, markSize) {
  const marksOn = (sheet) => marks.filter((mark) => mark.sheet === sheet);
  const mainSheet = marksOn(1).length > marksOn(0).length ? 1 : 0;
  const guess = firstGuess(marksOn(mainSheet), marksOn(1 - mainSheet));
  if (!guess) return null;

  const missesOf = (numbers) =>
    marks.flatMap(({ sheet, onSheet, corners }) =>
      onSheet.flatMap((point, i) => {
        const onMain = sheet === mainSheet ? point : move(numbers.slice(8), point);
        const [x, y] = project(numbers, onMain);
        return [x - corners[i][0], y - corners[i][1]];
      }),
    );
  const { numbers, misses } = refine(guess, missesOf);

  const markErrors = marks.map(({ corners }, i) => {
    const sides = corners.map(([x, y], j) => {
      const [nextX, nextY] = corners[(j + 1) % 4];
      return Math.hypot(nextX - x, nextY - y);
    });
    const pixelsPerMm = sides.reduce((sum, side) => sum + side, 0) / 4 / markSize;
    const own = misses.slice(i * 8, i * 8 + 8); // across and down, for each of its four corners
    return Math.sqrt(sumOfSquares(own) / 4) / pixelsPerMm;
  });
  return {
    projection: numbers.slice(0, 8),
    mainSheet,
    markErrors,
    error: Math.sqrt(sumOfSquares(markErrors) / markErrors.length),
  };
}

// ---------- the camera ----------

const FILM_DIAGONAL = 43.267; // mm, corner to corner on 35 mm film

/** Where the camera was: its tilt from straight down, in degrees, and its height over the sheet, in mm. */
export function viewFrom(projection, { width, height }, focalLength35) {
  const focal = (focalLength35 * Math.hypot(width, height)) / FILM_DIAGONAL; // in pixels
  const middleX = (width - 1) / 2;
  const middleY = (height - 1) / 2;
  const [a, b, c, d, e, f, g, h] = projection;
  const toCamera = (x, y, depth) => [(x - middleX * depth) / focal, (y - middleY * depth) / focal, depth];

  // The sheet's two directions and its corner as the camera sees them, scaled so that the directions are 1 long
  const directions = [toCamera(a, d, g), toCamera(b, e, h)];
  const scale = 2 / (Math.hypot(...directions[0]) + Math.hypot(...directions[1]));
  const [right, down] = directions.map((direction) => direction.map((value) => value * scale));
  const corner = toCamera(c, f, 1).map((value) => value * scale);

  const upright = [
    right[1] * down[2] - right[2] * down[1],
    right[2] * down[0] - right[0] * down[2],
    right[0] * down[1] - right[1] * down[0],
  ];
  const length = Math.hypot(...upright);
  return {
    tilt: (Math.acos(Math.min(1, Math.abs(upright[2] / length))) * 180) / Math.PI,
    height: Math.abs(dot(upright, corner)) / length,
  };
}
