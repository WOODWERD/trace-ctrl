// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Finds the tool in a photo, with no trained model: whatever isn't the surface it lies on, or a shadow, is the tool.
//
// findTools takes a first look at a small copy of the photo. traceEdge then goes over a close-up, learns which colors
// are the tool's and which aren't, and places the edge between the cells.

import { findPrint, findRaised, floodPaper, followCrest } from './flood.js';
import {
  blur,
  closeOpenings,
  fillHoles,
  findRegions,
  grow,
  joinParts,
  largestRegion,
  removeThin,
  resize,
  shrink,
} from './raster.js';
import { MOST_UNLIKE, findSurface, lookOf, unlikeSurface } from './surface.js';

/** How big to make the two copies of the photo, along their longer side. The close-up is never blown up beyond this. */
export const FIRST_LOOK_SIZE = 700;
export const CLOSE_UP_SIZE = 1024;
export const MOST_ENLARGED = 1.6;

/** Steps from the surface before a cell counts as something on it. */
const TOOL_STEPS = 2.2;

/** Anything thinner than this share of the picture, such as the lines on a cutting mat, isn't a tool. */
const THIN_SHARE = 1 / 350;

/** The smallest tool, and the biggest hole that's filled in, as shares of the picture. */
const SMALLEST_TOOL = 0.002;
const BIGGEST_HOLE = 0.004;

/** How much darker than the paper around it print is, on the scale of looks. */
const PRINT_DARKNESS = 0.2;

/** Finds print on paper. */
function printOn({ looks, width, height }, thin) {
  const brightestNear = grow(looks[0], width, height, 3 * thin + 2);
  const isDark = looks[0].map((value, i) => (value < brightestNear[i] - PRINT_DARKNESS ? 1 : 0));
  return findPrint(isDark, width, height, thin);
}

/** How much darker than the paper no soft shadow ever gets: about a fifth of the light. */
const TOO_DARK = 1.5;

/** Marks what's too dark for a shadow on paper. */
function tooDarkForPaper({ looks: [light] }) {
  const paperLight = Float32Array.from(light).sort()[Math.floor(light.length * 0.8)]; // paper is most of the picture
  return light.map((value) => (value < paperLight - TOO_DARK ? 1 : 0));
}

/** How far a shadow's color can be from the paper's. It's never quite the same, since a red handle glows onto it. */
const SHADE_TINT = 0.6;

/** Marks what could be paper by its color alone, however dark it is. isPaper marks some that surely is. */
function likePaperInShade({ looks }, isPaper) {
  const isTinted = looks.slice(1).map((tints) => {
    const onPaper = tints.filter((_, i) => isPaper[i]).sort();
    const usual = onPaper[onPaper.length >> 1] ?? 0;
    return tints.map((tint) => (Math.abs(tint - usual) > SHADE_TINT ? 1 : 0));
  });
  return isTinted[0].map((value, i) => (value || isTinted[1][i] ? 0 : 1));
}

/** Sets the cells of a corner mark, and a little around it, to flat. */
function coverMark(isFlat, corners, width, height) {
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const room = 4;
  const x1 = Math.min(width - 1, Math.ceil(Math.max(...xs)) + room);
  const y1 = Math.min(height - 1, Math.ceil(Math.max(...ys)) + room);
  for (let y = Math.max(0, Math.floor(Math.min(...ys)) - room); y <= y1; y++) {
    for (let x = Math.max(0, Math.floor(Math.min(...xs)) - room); x <= x1; x++) isFlat[y * width + x] = 1;
  }
}

function boundsOf(mask, width, height) {
  const bounds = { x0: width, y0: height, x1: 0, y1: 0 };
  mask.forEach((value, i) => {
    if (!value) return;
    const x = i % width;
    const y = Math.floor(i / width);
    bounds.x0 = Math.min(bounds.x0, x);
    bounds.y0 = Math.min(bounds.y0, y);
    bounds.x1 = Math.max(bounds.x1, x + 1);
    bounds.y1 = Math.max(bounds.y1, y + 1);
  });
  return bounds;
}

/** A tool with what broke off it, such as a thin bright shaft from its handle: anything else no more than `gap` away. */
function withLooseParts(tool, { labels, regions, isPicked }, gap, width, height) {
  const isNear = grow(tool, width, height, gap);
  const isLoose = new Uint8Array(regions.length + 1);
  labels.forEach((label, i) => {
    if (label && isNear[i] && !isPicked.has(label)) isLoose[label] = 1;
  });
  return tool.map((value, i) => (value || isLoose[labels[i]] ? 1 : 0));
}

/** Next to the biggest tool on the sheet, anything smaller than this share of it is a crumb or a scrap of shadow. */
const SMALLEST_IN_SET = 0.06;

/** The most tools in one photo. Grid Ctrl reads sets of up to this many. */
export const MOST_TOOLS = 24;

/**
 * A first look. image is { data, width, height }, as from a canvas. sheetMarks is for tools on the photo sheet:
 * the sheet's corner marks, each as its corners in cells. There a tool's edges tell more than its color, since gray
 * looks just like white paper in a shadow. Off the sheet, clutter is too easily taken for tools, so it finds only one.
 * It never finds more than `most`, the likeliest first.
 * Returns a list, from left to right, of each tool's bounds in cells, { x0, y0, x1, y1 }, with what traceEdge needs.
 */
export function findTools(image, sheetMarks = null, most = MOST_TOOLS) {
  const { width, height } = image;
  const look = lookOf(image);
  const surface = findSurface(look);
  const thin = Math.max(1, Math.round(Math.max(width, height) * THIN_SHARE));
  let isTool;
  if (sheetMarks) {
    const isFlat = printOn(look, thin);
    for (const corners of sheetMarks) coverMark(isFlat, corners, width, height);
    isTool = findRaised(floodPaper(image, { isFlat, isSure: tooDarkForPaper(look) }), thin).mask;
  } else {
    const steps = unlikeSurface(surface, look, image).map((value) => Math.min(value, MOST_UNLIKE));
    isTool = removeThin(steps, width, height, thin).map((value) => (value > TOOL_STEPS ? 1 : 0));
  }
  const { labels, regions } = findRegions(isTool, width, height);

  // The tool is big, near the middle, and doesn't run off the photo
  const isCutOff = (region) => region.edgeCells > 0.02 * (width + height);
  const score = (region) => {
    const offCenter = Math.hypot(region.x / width - 0.5, region.y / height - 0.5);
    return region.cells * Math.max(0.05, 1 - 1.3 * offCenter) * (isCutOff(region) ? 0.15 : 1);
  };
  const [main, ...others] = regions
    .filter((region) => region.cells >= width * height * SMALLEST_TOOL)
    .sort((a, b) => score(b) - score(a));
  if (!main) return [];
  const hasBody = new Uint8Array(regions.length + 1); // unlike a stretch of the ruler, which is all thin lines
  shrink(isTool, width, height, 3 * thin).forEach((value, i) => {
    if (value) hasBody[labels[i]] = 1;
  });
  const isAnother = (region) =>
    hasBody[region.label] && !isCutOff(region) && region.cells > SMALLEST_IN_SET * main.cells;
  const tools = [main, ...(sheetMarks ? others.filter(isAnother) : [])].slice(0, most);
  const isPicked = new Set(tools.map(({ label }) => label));
  return tools
    .sort((a, b) => a.x - b.x)
    .map(({ label }) => {
      let mask = labels.map((value) => (value === label ? 1 : 0));
      if (sheetMarks) mask = withLooseParts(mask, { labels, regions, isPicked }, 3 * thin, width, height);
      return {
        ...boundsOf(mask, width, height),
        width,
        height,
        surface,
        isOnSheet: sheetMarks !== null,
        mask: Float32Array.from(mask),
      };
    });
}

// ---------- the close-up ----------

/** Shades of each of the three colors, when counting which belong to the tool. */
const SHADES = 48;

/** Steps from the surface past which a cell is surely tool, and below which it surely isn't. */
const SURELY_TOOL = 3;
const SURELY_NOT = 2.5;

/** How far from the first guess, in cells, the tool can still be. */
const GUESS_REACH = 25;

/** And on paper, where the first look is closer. */
const PAPER_REACH = 10;

/** Off the paper, what the shadow control does at its end: how many times as unlike the surface, and what odds, it takes. */
const SHADOW_STEPS = 1.8;
const SHADOW_ODDS = 1.5;

/** How often to learn the colors and look again, and how much a cell's color and its neighbors each count. */
const COLOR_ROUNDS = 3;
const COLOR_WEIGHT = 4;
const NEIGHBOR_WEIGHT = 6;

/** Half the widest slit that still counts as closed, as a share of the close-up: about 3 mm wide on a 200 mm tool. */
const SLIT_SHARE = 1 / 128;

/** How far the final edge may move from where the colors put it, and how widely to compare the two sides, in cells. */
const EDGE_REACH = 4;
const EDGE_ROUNDS = [6, 5, 4];

const isSet = (value) => (value > 0.5 ? 1 : 0);

/** Which shade each cell is, as one number, from a slightly blurred copy. */
function shadesOf({ data, width, height }) {
  const cells = width * height;
  const shades = new Int32Array(cells);
  for (let color = 0; color < 3; color++) {
    const values = blur(channel(data, cells, color), width, height, 1, 1);
    for (let i = 0; i < cells; i++) {
      const shade = Math.min(SHADES - 1, Math.floor(Math.sqrt(values[i] / 256) * SHADES)); // finer steps in the dark
      shades[i] = shades[i] * SHADES + shade;
    }
  }
  return shades;
}

const channel = (data, cells, color) => Float32Array.from({ length: cells }, (_, i) => data[i * 4 + color]);

/** Spreads each count over the shades next to it, since a photo never repeats a color exactly. */
function spreadCounts(counts) {
  let result = counts;
  for (const stride of [1, SHADES, SHADES * SHADES]) {
    const before = result;
    result = before.map((count, i) => {
      const shade = Math.floor(i / stride) % SHADES;
      const darker = shade > 0 ? before[i - stride] : 0;
      const brighter = shade < SHADES - 1 ? before[i + stride] : 0;
      return 0.5 * count + 0.25 * (darker + brighter);
    });
  }
  return result;
}

/**
 * Learns which colors are the tool's and which aren't from the cells there's no doubt about, and uses that to settle
 * the rest, such as a black handle beside its own hard shadow. The more `shadow`, the more it takes to be tool. Returns the
 * tool as a mask, or null.
 */
function sortByColor(image, guess, steps, thin, shadow) {
  const { width, height } = image;
  const cells = width * height;
  const shades = shadesOf(image);
  const isNear = grow(guess, width, height, GUESS_REACH);
  const stricter = SHADOW_STEPS ** shadow;
  const known = Float32Array.from(steps, (step, i) => {
    const value = step / stricter;
    if (!isNear[i] || value < SURELY_NOT) return 0;
    return value > SURELY_TOOL ? 1 : 0.5; // half means nobody knows yet
  });

  let likely = known;
  for (let round = 0; round < COLOR_ROUNDS; round++) {
    const inside = round ? shrink(likely.map(isSet), width, height, 2) : known.map((value) => (value === 1 ? 1 : 0));
    const outside = round ? grow(likely.map(isSet), width, height, 2) : known.map((value) => (value === 0 ? 0 : 1));
    let toolCounts = new Float32Array(SHADES ** 3);
    let otherCounts = new Float32Array(SHADES ** 3);
    let toolCells = 0;
    let otherCells = 0;
    for (let i = 0; i < cells; i++) {
      if (inside[i]) {
        toolCounts[shades[i]]++;
        toolCells++;
      } else if (!outside[i]) {
        otherCounts[shades[i]]++;
        otherCells++;
      }
    }
    if (!toolCells || !otherCells) return null;
    toolCounts = spreadCounts(toolCounts);
    otherCounts = spreadCounts(otherCounts);

    const rare = 2e-5; // so a color seen once doesn't settle anything
    const byColor = Float32Array.from(shades, (shade) => {
      const odds =
        -SHADOW_ODDS * shadow +
        Math.log((toolCounts[shade] / toolCells + rare) / (otherCounts[shade] / otherCells + rare));
      return Math.max(-3, Math.min(3, odds));
    });
    const smoothed = blur(byColor, width, height, 2);
    const neighbors = blur(likely, width, height, 7);
    likely = smoothed.map((odds, i) => {
      return 1 / (1 + Math.exp(-COLOR_WEIGHT * odds - NEIGHBOR_WEIGHT * (neighbors[i] - 0.5)));
    });
  }
  const solid = removeThin(likely, width, height, thin).map(isSet);
  return largestRegion(solid, width, height, BIGGEST_HOLE * cells);
}

/**
 * Settles the edge to a fraction of a cell. Near it, each cell is a mix of the tool's color just inside and the other
 * color just outside, and how much of each says where the edge runs through it.
 */
function settleEdge(image, mask, isLine) {
  const { width, height, data } = image;
  const cells = width * height;
  const reachable = grow(mask, width, height, EDGE_REACH);
  const certain = shrink(mask, width, height, EDGE_REACH);
  // Dark colors are stretched apart, or an edge between two of them would hardly show
  const colors = [0, 1, 2].map((color) => {
    const values = channel(data, cells, color).map((value) => (value / 255) ** 0.35);
    return blur(values, width, height, 1, 1);
  });

  let cover = Float32Array.from(mask);
  for (const reach of EDGE_ROUNDS) {
    const inside = shrink(cover.map(isSet), width, height, 2);
    const outside = grow(cover.map(isSet), width, height, 2).map((value, i) => (value || isLine[i] ? 0 : 1));
    const averageOver = (weights) => {
      const total = blur(weights, width, height, reach);
      const averages = colors.map((color) => {
        const sums = blur(
          weights.map((weight, i) => weight * color[i]),
          width,
          height,
          reach,
        );
        return sums.map((sum, i) => sum / (total[i] || 1));
      });
      return { total, averages };
    };
    const tool = averageOver(inside);
    const other = averageOver(outside);

    const mixed = cover.map((before, i) => {
      if (certain[i]) return 1;
      if (!reachable[i]) return 0;
      let along = 0;
      let contrast = 0;
      if (tool.total[i] > 0.01 && other.total[i] > 0.01) {
        for (let color = 0; color < 3; color++) {
          const step = tool.averages[color][i] - other.averages[color][i];
          along += step * (colors[color][i] - other.averages[color][i]);
          contrast += step * step;
        }
      }
      // With little between the two colors, or on a printed line, what was there before counts for more
      const trust = (contrast / (contrast + 0.004)) * (isLine[i] && before <= 0.99 ? 0.02 : 1);
      const share = Math.min(1, Math.max(0, along / (contrast + 1e-6)));
      return trust * share + (1 - trust) * before;
    });
    cover = blur(mixed, width, height, 1, 1);

    const whole = largestRegion(cover.map(isSet), width, height, 0.0015 * cells);
    if (!whole) return cover;
    cover = cover.map((value, i) => {
      if (value > 0.5) return whole[i] ? value : 0;
      return whole[i] ? 1 : value;
    });
  }
  return cover;
}

/** Floods the paper around the tool. guess is what the first look found, stretched over the close-up. */
function floodAround(image, guess, thin) {
  const { width, height } = image;
  const look = lookOf(image);
  const isPrint = printOn(look, thin);
  const isNear = grow(guess, width, height, PAPER_REACH);
  const isClose = grow(guess, width, height, thin); // a thin dark line this close belongs to the tool
  const isFlat = isPrint.map((value, i) => (isNear[i] < 0.01 || (value && isClose[i] < 0.5) ? 1 : 0));
  return floodPaper(image, {
    isFlat,
    isSure: tooDarkForPaper(look),
    isGrayish: likePaperInShade(look, isFlat),
  });
}

/** The tool on paper, by its edges, as a mask, or null. */
function sortByEdges(flood, thin, shadow) {
  const { width, height } = flood;
  const raised = findRaised(flood, thin, shadow);
  const joined = joinParts(raised.mask, width, height, 2 * thin);
  const whole = largestRegion(joined, width, height, Infinity);
  return whole && followCrest({ ...raised, mask: whole }, width, height);
}

/**
 * Gets a close-up of what findTools found ready for traceEdge, which can then go over it again and again. area is where the
 * close-up lies on the first picture, in its cells.
 */
export function prepareCloseUp(image, found, area) {
  const { width, height } = image;
  const stretch = (values) => resize({ values, width: found.width, height: found.height }, area, image);
  const steps = unlikeSurface(found.surface.map(stretch), lookOf(image), image);

  const enlarged = width / area.w;
  const thin = Math.max(2, Math.round(enlarged * Math.max(found.width, found.height) * THIN_SHARE));
  const solid = removeThin(
    steps.map((value) => Math.min(value, MOST_UNLIKE)),
    width,
    height,
    thin,
  );
  const isNear = grow(stretch(found.mask), width, height, thin);
  const isSolid = Uint8Array.from(solid, (value, i) => (value > 2 && isNear[i] >= 0.5 ? 1 : 0));
  const isLine = grow(
    steps.map((value, i) => (value > 1.2 && solid[i] < 1.2 && !isSolid[i] ? 1 : 0)),
    width,
    height,
    1,
  );

  const guess = fillHoles(isSolid, width, height, BIGGEST_HOLE * width * height);
  const flood = found.isOnSheet ? floodAround(image, stretch(found.mask), thin) : null;
  return { image, flood, guess, steps, isLine, thin };
}

/**
 * Traces the edge in a close-up. `shadow` is from -1, where doubtful places count as tool, to 1, where they count as shadow.
 * isQuick is for keeping up with the slider: the edge then runs from cell to cell. Returns how much of each cell the tool
 * covers, from 0 to 1, or null.
 */
export function traceEdge({ image, flood, guess, steps, isLine, thin }, { shadow = 0, isQuick = false } = {}) {
  const { width, height } = image;
  const mask = flood ? sortByEdges(flood, thin, shadow) : sortByColor(image, guess, steps, thin, shadow);
  if (!mask) return null;
  const settled = isQuick ? Float32Array.from(mask) : settleEdge(image, mask, isLine);
  const cover = removeThin(settled, width, height, Math.max(1, Math.round(thin / 2)));
  // A pocket has to be clear all the way under the tool, so the tool counts as solid
  const slit = Math.round(Math.max(width, height) * SLIT_SHARE);
  const solidTool = closeOpenings(cover.map(isSet), width, height, slit);
  return cover.map((value, i) => (solidTool[i] && !isSet(value) ? 1 : value));
}
