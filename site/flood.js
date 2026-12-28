// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Tells a tool from the paper by its edges. A tool ends in a sharp edge, while a soft shadow fades away. So the paper is
// flooded from the sides of the picture, and whatever the water can't reach without climbing something steep lies on it,
// whatever its color. A gray grip counts as much as a black one, though a shadow may be just as gray.

import { outline } from './mask.js';
import { blur, findRegions, grow, shrink } from './raster.js';

/** How finely slopes are sorted while flooding, in levels for each shade, and the steepest that's told apart. */
const LEVELS_PER_SHADE = 4;
const STEEPEST = 64;

/** The slope that parts paper from tool lies between these, in shades (0 to 255) from one cell to the next. */
const LOWEST_PARTING = 2.5;
const HIGHEST_PARTING = 14;
const PARTING_STEPS = 32;

/** How much of the tool may be lost before a parting slope counts as a different answer. */
const SAME_ANSWER = 0.98;

/** A dark shadow can be this many times as steep as the parting slope. */
const DARK_SHADOW = 2;

/** How far to look for the crest of the edge, in cells outward and inward, and what each cell inward counts against it. */
const LOOK_OUTWARD = 7;
const LOOK_INWARD = 14;
const COST_INWARD = 0.03;

/** How much of the steepness all around a place is put down to a soft shadow. */
const SOFT_SHARE = 0.8;

/** What it costs the edge to step a cell in or out from one place to the next. */
const COST_OF_STEP = 0.2;

/** The shade that white paper is brought up to in a dim photo, and the most it's brightened by. */
const PAPER_SHADE = 220;
const MOST_BRIGHTENED = 4;

/** How bright the paper is, as the shade that one cell in five reaches. Paper is most of the picture. */
function paperShade(data) {
  const counts = new Uint32Array(256);
  for (let i = 1; i < data.length; i += 4) counts[data[i]]++;
  let shade = 255;
  for (let brighter = 0; shade > 1; shade--) {
    brighter += counts[shade];
    if (brighter * 4 * 5 > data.length) break;
  }
  return shade;
}

/** How steeply the photo's shade changes at each cell, in whichever color changes the most, as if it were well lit. */
export function slopesOf({ data, width, height }) {
  const cells = width * height;
  const brightened = Math.min(MOST_BRIGHTENED, Math.max(1, PAPER_SHADE / paperShade(data)));
  const slopes = new Float32Array(cells);
  for (let color = 0; color < 3; color++) {
    const shades = Float32Array.from({ length: cells }, (_, i) => data[i * 4 + color] * brightened);
    const values = blur(shades, width, height, 1, 1);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        const slope = Math.hypot(values[i + 1] - values[i - 1], values[i + width] - values[i - width]) / 2;
        if (slope > slopes[i]) slopes[i] = slope;
      }
    }
  }
  return slopes;
}

/** Takes the edges of soft shadows out: where it's steep for a good way around, only what's steeper than that is left. */
function onlySharp(slopes, width, height) {
  const around = blur(slopes, width, height, 4);
  return slopes.map((slope, i) => Math.max(0, slope - SOFT_SHARE * around[i]));
}

/**
 * Floods in from all four sides, over the gentlest slopes first. Returns the steepest climb on the way to each cell.
 */
export function climbsFromSides(slopes, width, height) {
  const climbs = new Float32Array(width * height).fill(-1);
  const waiting = Array.from({ length: STEEPEST * LEVELS_PER_SHADE + 1 }, () => []);
  const visit = (cell, climb) => {
    if (climbs[cell] >= 0) return;
    climbs[cell] = Math.min(STEEPEST, Math.max(climb, slopes[cell]));
    waiting[Math.floor(climbs[cell] * LEVELS_PER_SHADE)].push(cell);
  };
  for (let x = 0; x < width; x++) {
    visit(x, 0);
    visit((height - 1) * width + x, 0);
  }
  for (let y = 0; y < height; y++) {
    visit(y * width, 0);
    visit(y * width + width - 1, 0);
  }
  for (const level of waiting) {
    while (level.length) {
      const cell = level.pop();
      const x = cell % width;
      const climb = climbs[cell];
      if (x > 0) visit(cell - 1, climb);
      if (x < width - 1) visit(cell + 1, climb);
      if (cell >= width) visit(cell - width, climb);
      if (cell < width * (height - 1)) visit(cell + width, climb);
    }
  }
  return climbs;
}

/** The slope that best parts paper from tool: toward the high end of the widest stretch over which the answer hardly changes. */
function partingSlope(climbs, slopes, width, height) {
  // Going into a shadow it only gets steeper. Past the edge of a tool it levels off, and that's what to count
  const level = climbs.map((climb, i) => (slopes[i] < 0.5 * climb ? 1 : 0));
  const isInside = grow(shrink(level, width, height, 1), width, height, 1);
  const slopeAt = (step) => LOWEST_PARTING * (HIGHEST_PARTING / LOWEST_PARTING) ** (step / PARTING_STEPS);
  const counts = Array.from({ length: PARTING_STEPS + 1 }, (_, step) => {
    const slope = slopeAt(step);
    return climbs.reduce((count, climb, i) => count + (isInside[i] && climb > slope ? 1 : 0), 0);
  });
  let widest = 0;
  let best = 0;
  for (let from = 0; from <= PARTING_STEPS; from++) {
    let to = from;
    while (to < PARTING_STEPS && counts[to + 1] > SAME_ANSWER * counts[from]) to++;
    if (counts[from] && to - from > widest) {
      widest = to - from;
      best = from + 0.85 * (to - from);
    }
  }
  return slopeAt(best);
}

/** Marks print, such as letters and ruler ticks: anything darker than the paper with no solid part, only thin strokes. */
export function findPrint(isDark, width, height, thin) {
  const { labels, regions } = findRegions(isDark, width, height);
  const solid = shrink(isDark, width, height, thin);
  const hasSolid = new Uint8Array(regions.length + 1);
  labels.forEach((label, i) => {
    if (solid[i]) hasSolid[label] = 1;
  });
  return grow(
    labels.map((label) => (label && !hasSolid[label] ? 1 : 0)),
    width,
    height,
    2,
  );
}

/**
 * Takes away the dark shadows that a thick, colorful tool casts right beside it. They stand out from the paper only a
 * little more than other shadows do, they're as gray as it is, and the tool they lie against isn't. isGrayish marks the
 * cells with a color that paper can have in the shade. Beside a gray part there's no telling, so there they stay.
 */
function withoutDarkShadows({ isRaised, isGrayish, climbs, steepest }, width, height) {
  const isDoubtful = isRaised.map((value, i) => (value && isGrayish[i] && climbs[i] <= steepest ? 1 : 0));
  const { labels, regions } = findRegions(isDoubtful, width, height);
  const isColorfulNear = grow(
    isRaised.map((value, i) => (value && !isGrayish[i] ? 1 : 0)),
    width,
    height,
    3,
  );
  // How much of each region's rim is against color, against more gray, and out on the paper
  const rims = regions.map(() => ({ color: 0, gray: 0, paper: 0 }));
  for (let i = width; i < labels.length - width; i++) {
    if (!labels[i]) continue;
    const rim = rims[labels[i] - 1];
    for (const next of [i - 1, i + 1, i - width, i + width]) {
      if (labels[next]) continue;
      if (!isRaised[next]) rim.paper++;
      else if (isColorfulNear[i]) rim.color++;
      else rim.gray++;
    }
  }
  const isShadow = rims.map(({ color, gray, paper }) => color > 2 * gray && 2 * paper > color);
  return isRaised.map((value, i) => (value && !(labels[i] && isShadow[labels[i] - 1]) ? 1 : 0));
}

/**
 * Floods the paper around whatever lies on it. isFlat marks cells to flood right over, such as print, and isSure any that
 * are too dark for most shadows. isGrayish marks cells that could be paper in a dark shadow, if there's detail enough to
 * look for those. What this returns is for findRaised, as often as needed.
 */
export function floodPaper(image, { isFlat, isSure, isGrayish = null }) {
  const { width, height } = image;
  const slopes = slopesOf(image).map((slope, i) => (isFlat[i] ? 0 : slope));
  const climbs = climbsFromSides(slopes, width, height);
  const parting = partingSlope(climbs, slopes, width, height);
  return { width, height, isFlat, isSure, isGrayish, slopes, climbs, parting };
}

/** Up to twice this many cells of a tool's edge can be faint, if it's steep on both sides of them. */
const FAINT_SPOT = 6;

/**
 * Floods again for the shadow control, to go further into what's gray. Color can't be shadow, so the water never crosses
 * it. Nor does it slip into a steel blade through a faint spot in its edge.
 */
function climbsThroughGray({ isFlat, isGrayish, slopes, width, height }) {
  const barriers = slopes.map((slope, i) => (isGrayish[i] || isFlat[i] ? slope : STEEPEST));
  const closed = shrink(grow(barriers, width, height, FAINT_SPOT), width, height, FAINT_SPOT);
  return climbsFromSides(closed, width, height);
}

/** How many times as steep the edge of a shadow may be with the shadow control all the way up. Down, it's the inverse. */
const SHADOW_RANGE = 5;

/**
 * Everything lying on the paper, as a mask, and the slopes it was found by. Nothing thinner than twice `thin` cells
 * counts. The mask takes in the steepest part of the shadows too. `shadow` moves the line between shadow and tool, from -1,
 * where more is tool, to 1, where more is shadow. At 0 it's where the photo itself puts it.
 */
export function findRaised(flood, thin, shadow = 0) {
  const { width, height, isFlat, isSure, isGrayish, slopes, climbs } = flood;
  const tidied = (mask) => grow(shrink(mask, width, height, thin), width, height, thin);
  const factor = SHADOW_RANGE ** shadow;
  const parting = Math.min(0.9 * STEEPEST, flood.parting * factor); // short of what keeps the water out
  const partedAt = (slope) => {
    const isRaised = climbs.map((climb, i) => (climb > slope || (isSure[i] && !isFlat[i]) ? 1 : 0));
    const found = { isRaised, isGrayish, climbs, steepest: DARK_SHADOW * flood.parting * Math.min(1, factor) };
    return isGrayish ? withoutDarkShadows(found, width, height) : isRaised;
  };
  if (shadow <= 0 || !isGrayish) return { mask: tidied(partedAt(parting)), slopes, parting };

  flood.climbsThroughGray ??= climbsThroughGray(flood);
  const isTool = partedAt(flood.parting).map((value, i) => (value && flood.climbsThroughGray[i] > parting ? 1 : 0));
  return { mask: tidied(isTool), slopes, parting };
}

/** Evenly spaced points along a ring, about one cell apart. */
function evenly(ring) {
  const points = [];
  let left = 0;
  ring.forEach(([x, y], i) => {
    const [nextX, nextY] = ring[(i + 1) % ring.length];
    const length = Math.hypot(nextX - x, nextY - y);
    for (; left < length; left++) {
      const t = left / length;
      points.push([x + (nextX - x) * t, y + (nextY - y) * t]);
    }
    left -= length;
  });
  return points;
}

/** Each point of a ring averaged with its neighbors, `reach` on either side. */
function averaged(ring, reach) {
  const count = ring.length;
  return ring.map((_, i) => {
    let x = 0;
    let y = 0;
    for (let j = -reach; j <= reach; j++) {
      const point = ring[(i + j + count) % count];
      x += point[0];
      y += point[1];
    }
    return [x / (2 * reach + 1), y / (2 * reach + 1)];
  });
}

/**
 * The best way round: for each place, which of the choices to take, given what each is worth there and what it costs to
 * change to the next choice up or down. The way ends where it began.
 */
function bestWayRound(worth, places, choices) {
  const walk = (isStart) => {
    let totals = Float64Array.from({ length: choices }, (_, choice) => (isStart(choice) ? 0 : -Infinity));
    const cameFrom = new Int8Array(places * choices);
    for (let place = 0; place < places; place++) {
      const next = new Float64Array(choices);
      for (let choice = 0; choice < choices; choice++) {
        let best = totals[choice];
        for (const step of [-1, 1]) {
          const before = choice + step;
          if (before < 0 || before >= choices || totals[before] - COST_OF_STEP <= best) continue;
          best = totals[before] - COST_OF_STEP;
          cameFrom[place * choices + choice] = step;
        }
        next[choice] = best + worth[place * choices + choice];
      }
      totals = next;
    }
    return { totals, cameFrom };
  };
  const wayBack = (cameFrom, end) => {
    const way = new Int32Array(places);
    let choice = end;
    for (let place = places - 1; place >= 0; place--) {
      way[place] = choice;
      choice += cameFrom[place * choices + choice];
    }
    return way;
  };
  const free = walk(() => true);
  const middle = wayBack(free.cameFrom, free.totals.indexOf(Math.max(...free.totals)))[0];
  const closed = walk((choice) => choice === middle);
  return wayBack(closed.cameFrom, middle);
}

/** Fills a ring in, as a mask. */
function fillRing(ring, width, height) {
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const crossings = [];
    ring.forEach(([x0, y0], i) => {
      const [x1, y1] = ring[(i + 1) % ring.length];
      if (y0 <= y !== y1 <= y) crossings.push([x0 + ((y - y0) / (y1 - y0)) * (x1 - x0), y1 > y0 ? 1 : -1]);
    });
    crossings.sort((a, b) => a[0] - b[0]);
    let turns = 0;
    crossings.forEach(([x, turn], i) => {
      turns += turn;
      if (!turns) return;
      const end = Math.min(width - 1, Math.floor(crossings[i + 1][0]));
      for (let column = Math.max(0, Math.ceil(x)); column <= end; column++) mask[y * width + column] = 1;
    });
  }
  return mask;
}

/**
 * Moves the outline of a raised mask onto the crest of the edge: the first steep place met from outside, and in one
 * smooth line all the way round, so that a speck in a shadow can't pull it off.
 */
export function followCrest({ mask, slopes, parting }, width, height) {
  const size = Math.max(width, height);
  const square = new Float32Array(size * size);
  const softened = blur(mask, width, height, 2);
  for (let y = 0; y < height; y++) square.set(softened.subarray(y * width, (y + 1) * width), y * size);
  const start = outline(square, size);
  if (!start) return mask;

  const ring = averaged(evenly(start), 3);
  const places = ring.length;
  const choices = LOOK_OUTWARD + LOOK_INWARD + 1;
  const directions = ring.map((_, i) => {
    const [x0, y0] = ring[(i - 5 + places) % places];
    const [x1, y1] = ring[(i + 5) % places];
    const length = Math.hypot(x1 - x0, y1 - y0) || 1;
    return [(y1 - y0) / length, (x0 - x1) / length];
  });
  // Which way is in depends on which way round the ring goes
  let twiceArea = 0;
  ring.forEach(([x, y], i) => {
    const [nextX, nextY] = ring[(i + 1) % places];
    twiceArea += x * nextY - nextX * y;
  });
  const inward = twiceArea > 0 ? -1 : 1;
  const pointAt = (place, choice) => {
    const depth = (choice - LOOK_OUTWARD) * inward;
    return [ring[place][0] + directions[place][0] * depth, ring[place][1] + directions[place][1] * depth];
  };

  const sharp = onlySharp(slopes, width, height);
  const worth = new Float32Array(places * choices);
  for (let place = 0; place < places; place++) {
    for (let choice = 0; choice < choices; choice++) {
      const [x, y] = pointAt(place, choice);
      const column = Math.round(Math.min(width - 1, Math.max(0, x)));
      const row = Math.round(Math.min(height - 1, Math.max(0, y)));
      const slope = sharp[row * width + column];
      worth[place * choices + choice] = slope / (slope + parting) - COST_INWARD * choice;
    }
  }
  const way = bestWayRound(worth, places, choices);
  const crest = averaged(
    ring.map((_, place) => pointAt(place, way[place])),
    1,
  );
  return fillRing(crest, width, height);
}
