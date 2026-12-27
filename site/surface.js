// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Works out what the bench, mat or paper under the tool looks like all over the photo, lamp glare and all, and how
// unlike it each cell is. Shadows don't count as unlike: they're the surface's own color with less light on it.
//
// A cell's look is three numbers: how much light there is, how red it is next to green, and how yellow next to blue.
// They're logarithms, so half the light is the same step down whether the surface is bright or dim.

import { solveEquations } from './equations.js';
import { blur, grow, removeThin } from './raster.js';

/** Added to every color, so that black, where a camera has only noise, isn't infinitely dark. */
const DARKEST = 0.012;

/** The difference that counts as one step unlike: in color, for anything brighter, and for anything darker. */
const COLOR_STEP = 0.1;
const BRIGHTER_STEP = 0.22;
const DARKER_STEP = 0.45;

/** One step away from a shadow of the surface, in the photo's own 0 to 255. */
const SHADOW_STEP = 4;

/** Up to this many steps is surface, when learning what the surface looks like. */
const SURFACE_LIMIT = 2;

/** Steps past which it no longer matters how unlike a cell is. */
export const MOST_UNLIKE = 6;

/** From the photo's 0 to 255 to the log of the light. */
const LIGHT = Float32Array.from({ length: 256 }, (_, value) => {
  const share = value / 255;
  const light = share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  return Math.log(light + DARKEST);
});

/** And back. */
function toPhotoValue(logLight) {
  const light = Math.max(0, Math.exp(logLight) - DARKEST);
  return 255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);
}

/** The look of every cell of an image: { width, height, looks: [light, redness, yellowness] }. */
export function lookOf({ data, width, height }) {
  const cells = width * height;
  const light = new Float32Array(cells);
  const redness = new Float32Array(cells);
  const yellowness = new Float32Array(cells);
  for (let i = 0; i < cells; i++) {
    const red = LIGHT[data[i * 4]];
    const green = LIGHT[data[i * 4 + 1]];
    const blue = LIGHT[data[i * 4 + 2]];
    light[i] = (red + green + blue) / 3;
    redness[i] = red - green;
    yellowness[i] = (red + green) / 2 - blue;
  }
  return { width, height, looks: [light, redness, yellowness] };
}

/** How many steps each cell is from the surface, before shadows are allowed for. */
function stepsFrom(surface, looks) {
  const [light, redness, yellowness] = looks;
  return Float32Array.from(light, (value, i) => {
    const lightOff = value - surface[0][i];
    const lightSteps = lightOff / (lightOff < 0 ? DARKER_STEP : BRIGHTER_STEP);
    const trust = Math.max(0.25, Math.min(1, Math.exp(value + 3.2))); // the darker it is, the less color can be told
    const rednessSteps = ((redness[i] - surface[1][i]) * trust) / COLOR_STEP;
    const yellownessSteps = ((yellowness[i] - surface[2][i]) * trust) / COLOR_STEP;
    return Math.sqrt(lightSteps ** 2 + rednessSteps ** 2 + yellownessSteps ** 2);
  });
}

/** How many steps each cell is from the surface, lit or in shadow. */
export function unlikeSurface(surface, { looks }, { data }) {
  const steps = stepsFrom(surface, looks);
  const [light] = looks;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i] < 1 || light[i] > surface[0][i] - 0.1) continue;

    // The surface's color here, as the photo would have it
    const blue = surface[0][i] - (2 * surface[2][i]) / 3;
    const green = surface[2][i] + blue - surface[1][i] / 2;
    const red = green + surface[1][i];
    const lit = [toPhotoValue(red), toPhotoValue(green), toPhotoValue(blue)];
    const seen = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];

    // Colored surfaces give themselves away however dark the shadow. On a gray one, black could just as well be a tool.
    const brightest = Math.max(...lit, 1);
    const colorfulness = 1 - Math.min(...lit) / brightest;
    const darkestShare = 0.42 * Math.min(1, Math.max(0, (0.26 - colorfulness) / 0.16));

    const inLine = seen[0] * lit[0] + seen[1] * lit[1] + seen[2] * lit[2];
    const share = inLine / (lit[0] ** 2 + lit[1] ** 2 + lit[2] ** 2);
    const shadow = Math.min(1, Math.max(darkestShare, share));
    const offBy = seen.map((value, color) => value - shadow * lit[color]);
    const off = Math.sqrt(offBy[0] ** 2 + offBy[1] ** 2 + offBy[2] ** 2);
    steps[i] = Math.min(steps[i], off / SHADOW_STEP);
  }
  return steps;
}

/** The commonest look in the image, as the middle of the fullest patch of a coarse three-way count. */
function commonestLook(looks) {
  const steps = [0.35, 0.15, 0.15];
  const counts = new Map();
  const keyOf = (bins) => bins.join();
  for (let i = 0; i < looks[0].length; i++) {
    const key = keyOf(looks.map((look, j) => Math.floor(look[i] / steps[j])));
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  let commonest = null;
  let most = 0;
  for (const key of counts.keys()) {
    const [a, b, c] = key.split(',').map(Number);
    let count = 0;
    for (const i of [-1, 0, 1]) {
      for (const j of [-1, 0, 1]) {
        for (const k of [-1, 0, 1]) count += counts.get(keyOf([a + i, b + j, c + k])) || 0;
      }
    }
    if (count > most) {
      most = count;
      commonest = [a, b, c];
    }
  }
  return commonest.map((bin, j) => (bin + 0.5) * steps[j]);
}

/** What a sheet is made of: flat, sloping, or sloping and bending. */
const SHEET_TERMS = [() => [1], (x, y) => [1, x, y], (x, y) => [1, x, y, x * x, x * y, y * y]];

/** The smooth sheet that best runs through the cells marked as surface. Null if there are too few to tell. */
function fitSheet({ width, height, looks }, isSurface, order) {
  const termsAt = (x, y) => SHEET_TERMS[order](x / width - 0.5, y / height - 0.5);
  const size = termsAt(0, 0).length;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 40000)));
  const rows = looks.map(() => Array.from({ length: size }, () => new Array(size + 1).fill(0)));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = y * width + x;
      if (!isSurface[i]) continue;
      const terms = termsAt(x, y);
      looks.forEach((look, j) => {
        for (let p = 0; p < size; p++) {
          for (let q = 0; q < size; q++) rows[j][p][q] += terms[p] * terms[q];
          rows[j][p][size] += terms[p] * look[i];
        }
      });
    }
  }
  const sheets = rows.map((equations) => {
    for (let p = 1; p < size; p++) equations[p][p] += 2e-5 * equations[0][0]; // a slight pull toward flat
    return solveEquations(equations);
  });
  if (sheets.some((sheet) => !sheet)) return null;
  return sheets.map((sheet) => {
    const values = new Float32Array(width * height);
    const [flat, x1 = 0, y1 = 0, x2 = 0, xy = 0, y2 = 0] = sheet;
    for (let row = 0; row < height; row++) {
      const y = row / height - 0.5;
      for (let column = 0; column < width; column++) {
        const x = column / width - 0.5;
        values[row * width + column] = flat + x * (x1 + x2 * x + xy * y) + y * (y1 + y2 * y);
      }
    }
    return values;
  });
}

/** Rounds of learning the surface's look nearby from the cells that already pass for it. */
const LOCAL_ROUNDS = 10;

/**
 * The look of the surface everywhere, the tool's place included, in the same three numbers as lookOf.
 * It starts as one color, then a smooth sheet of color, and then follows the photo wherever the surface shows.
 */
export function findSurface(image) {
  const { width, height, looks } = image;
  const cells = width * height;
  let surface = commonestLook(looks).map((value) => new Float32Array(cells).fill(value));
  const sheetRounds = [
    { order: 0, limit: 2.5 },
    { order: 1, limit: 2.5 },
    { order: 1, limit: 2 },
    { order: 2, limit: 2 },
    { order: 2, limit: 1.6 },
    { order: 2, limit: 1.6 },
  ];
  for (const { order, limit } of sheetRounds) {
    const isSurface = stepsFrom(surface, looks).map((steps) => (steps < limit ? 1 : 0));
    surface = fitSheet(image, isSurface, order) || surface;
  }

  const reach = Math.round(Math.max(width, height) / 28);
  for (let round = 0; round < LOCAL_ROUNDS; round++) {
    const steps = stepsFrom(surface, looks);
    // Once it's settled a little, keep clear of anything solid, whose edges and shadows blend into the surface
    let isNearSomething = null;
    if (round > LOCAL_ROUNDS / 2) {
      const capped = steps.map((value) => Math.min(value, MOST_UNLIKE));
      isNearSomething = grow(removeThin(capped, width, height, 2), width, height, 6);
    }
    const isSurface = steps.map((value, i) => {
      const isDark = looks[0][i] <= surface[0][i] - 0.5;
      return value < SURFACE_LIMIT && !isDark && !(isNearSomething?.[i] > 1.8) ? 1 : 0;
    });
    const near = blur(isSurface, width, height, reach);
    const wide = blur(isSurface, width, height, reach * 4);
    surface = looks.map((look, j) => {
      const shown = isSurface.map((value, i) => value * look[i]);
      const nearSum = blur(shown, width, height, reach);
      const wideSum = blur(shown, width, height, reach * 4);
      return nearSum.map((sum, i) => {
        const weight = near[i] + wide[i] * 0.03; // the wider look only matters where nothing nearer shows
        return weight > 1e-4 ? (sum + wideSum[i] * 0.03) / weight : surface[j][i];
      });
    });
  }
  return surface;
}
