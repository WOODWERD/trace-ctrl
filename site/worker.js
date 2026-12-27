// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The tracer: finds the tool in a photo, on this device. The photo never leaves the page.
// finder.js does the looking. It runs here, beside the page, so the page stays quick meanwhile.
//
// Takes { id, bitmap, area, knownSheet, focalLength }, where area is a box around the one tool to look for and knownSheet
// the photo sheet if it was found before. Answers with one of these, after any number of { id, step }:
//   { id, tools, sheet, runsPastSheet }   each tool as { mask, area }, a GRID x GRID mask over that area of the photo
//   { id, nothingFound, sheet }
//   { id, error }

import { GRID } from './core.js';
import { CLOSE_UP_SIZE, FIRST_LOOK_SIZE, MOST_ENLARGED, findTools, traceEdge } from './finder.js';
import { resize } from './raster.js';
import { readSheet } from './sheet.js';

/** The pixels of one area of the photo, with its longer side this many cells, or fewer if it's a small area. */
function pixelsOf(bitmap, area, longestSide, mostEnlarged = 1) {
  const scale = Math.min(mostEnlarged, longestSide / Math.max(area.w, area.h));
  const width = Math.max(2, Math.round(area.w * scale));
  const height = Math.max(2, Math.round(area.h * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, area.x, area.y, area.w, area.h, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

/** Finds the printed photo sheet and the area it covers, marks and all, or null. */
function findSheet(bitmap, focalLength) {
  const { width, height } = bitmap;
  const sheet = readSheet(pixelsOf(bitmap, { x: 0, y: 0, w: width, h: height }, Infinity), { focalLength });
  if (!sheet) return null;
  const points = [...sheet.corners, ...sheet.marks.flatMap((mark) => mark.corners)];
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const x = Math.max(0, Math.min(...xs));
  const y = Math.max(0, Math.min(...ys));
  const area = { x, y, w: Math.min(width, Math.max(...xs)) - x, h: Math.min(height, Math.max(...ys)) - y };
  return { sheet, area };
}

/** Close up on what was found, with a little room around it, in the first look's cells. */
function closeUpOf({ x0, y0, x1, y1, width, height }) {
  const room = 0.05 * Math.max(x1 - x0, y1 - y0);
  const x = Math.max(0, x0 - room);
  const y = Math.max(0, y0 - room);
  return { x, y, w: Math.min(width, x1 + room) - x, h: Math.min(height, y1 + room) - y };
}

const touchesEdge = ({ x0, y0, x1, y1, width, height }) => Math.min(x0, y0) < 3 || x1 > width - 3 || y1 > height - 3;

/** Whether an area lies on the sheet, all of it. */
function isWithinSheet({ x, y, w, h }, { corners, marks }) {
  const points = [...corners, ...marks.flatMap((mark) => mark.corners)];
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  return x >= Math.min(...xs) && y >= Math.min(...ys) && x + w <= Math.max(...xs) && y + h <= Math.max(...ys);
}

function trace({ id, bitmap, area, knownSheet, focalLength }) {
  let lookIn = area ?? { x: 0, y: 0, w: bitmap.width, h: bitmap.height };
  let sheet = area && knownSheet && isWithinSheet(area, knownSheet) ? knownSheet : null;
  if (!area) {
    postMessage({ id, step: 'sheet' });
    let found = null;
    try {
      found = findSheet(bitmap, focalLength);
    } catch (problem) {
      console.warn('The photo sheet could not be read', problem); // the tool can still be traced without it
    }
    if (found) {
      // Look only inside the sheet: over the whole photo, the paper itself would stand out from the bench
      sheet = found.sheet;
      lookIn = found.area;
    }
  }

  postMessage({ id, step: 'find' });
  const firstLook = pixelsOf(bitmap, lookIn, FIRST_LOOK_SIZE);
  const toFirstLook = ([x, y]) => [
    ((x - lookIn.x) * firstLook.width) / lookIn.w,
    ((y - lookIn.y) * firstLook.height) / lookIn.h,
  ];
  const sheetMarks = sheet && sheet.marks.map(({ corners }) => corners.map(toFirstLook));
  const found = findTools(firstLook, sheetMarks, area ? 1 : undefined);

  const tools = [];
  found.forEach((tool, i) => {
    postMessage({ id, step: 'edge', tool: i + 1, count: found.length });
    const traced = closeUpTrace(bitmap, tool, lookIn);
    if (traced) tools.push(traced);
  });
  if (!tools.length) return { id, nothingFound: true, sheet };
  return { id, tools, sheet, runsPastSheet: sheet !== null && !area && found.some(touchesEdge) };
}

/** Goes over one tool close up. Returns { mask, area }, or null. */
function closeUpTrace(bitmap, tool, lookIn) {
  const closeUp = closeUpOf(tool);
  const cellWidth = lookIn.w / tool.width;
  const cellHeight = lookIn.h / tool.height;
  const area = {
    x: lookIn.x + closeUp.x * cellWidth,
    y: lookIn.y + closeUp.y * cellHeight,
    w: closeUp.w * cellWidth,
    h: closeUp.h * cellHeight,
  };
  const image = pixelsOf(bitmap, area, CLOSE_UP_SIZE, MOST_ENLARGED);
  const cover = traceEdge(image, tool, closeUp);
  if (!cover) return null;
  const { width, height } = image;
  const mask = resize(
    { values: cover, width, height },
    { x: 0, y: 0, w: width, h: height },
    { width: GRID, height: GRID },
  );
  return { mask, area };
}

onmessage = ({ data }) => {
  try {
    const answer = trace(data);
    postMessage(
      answer,
      (answer.tools ?? []).map(({ mask }) => mask.buffer),
    );
  } catch (problem) {
    postMessage({ id: data.id, error: `Tracing stopped: ${problem.message}` });
  }
};
