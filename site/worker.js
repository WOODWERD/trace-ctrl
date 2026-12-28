// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The tracer: finds the tool in a photo, on this device. The photo never leaves the page.
// finder.js does the looking. It runs here, beside the page, so the page stays quick meanwhile.
//
// First takes { id, find: 'sheet', bitmap, focalLength }, and answers { id, sheet }: the photo sheet, or null.
// Then takes { id, find: 'tools', bitmap, area, crop, sheet }, where area is a box around the one tool to look for, and crop
// the part of the photo to look in for all of them. Answers with one of these, after any number of { id, step }:
//   { id, tools, runsPastSheet }   each tool as { key, mask, area }, a GRID x GRID mask over that area of the photo
//   { id, nothingFound }
// And { id, find: 'edge', key, shadow, isQuick } goes over one of those again, with the line between shadow and tool moved. Answers
// { id, key, shadow, mask }, with null for the mask if there's no tool left.
//   { id, error }

import { GRID } from './core.js';
import { CLOSE_UP_SIZE, FIRST_LOOK_SIZE, MOST_ENLARGED, findTools, prepareCloseUp, traceEdge } from './finder.js';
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

const wholeOf = ({ width, height }) => ({ x: 0, y: 0, w: width, h: height });

/** Finds the printed photo sheet, or null. */
function findSheet({ id, bitmap, focalLength }) {
  postMessage({ id, step: 'sheet' });
  traced.clear(); // it's another photo
  ready = null;
  try {
    return { id, sheet: readSheet(pixelsOf(bitmap, wholeOf(bitmap), Infinity), { focalLength }) ?? null };
  } catch (problem) {
    console.warn('The photo sheet could not be read', problem); // the tool can still be traced without it
    return { id, sheet: null };
  }
}

/** The part of the photo that the sheet covers, marks and all. */
function areaOfSheet(sheet, { width, height }) {
  const points = [...sheet.corners, ...sheet.marks.flatMap((mark) => mark.corners)];
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const x = Math.max(0, Math.min(...xs));
  const y = Math.max(0, Math.min(...ys));
  return { x, y, w: Math.min(width, Math.max(...xs)) - x, h: Math.min(height, Math.max(...ys)) - y };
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

/** Whether a tool that was found, in the cells of what was looked in, has its middle in the crop. */
function isInCrop({ x0, y0, x1, y1, width, height }, lookIn, crop) {
  const x = lookIn.x + (((x0 + x1) / 2) * lookIn.w) / width;
  const y = lookIn.y + (((y0 + y1) / 2) * lookIn.h) / height;
  return x >= crop.x && x <= crop.x + crop.w && y >= crop.y && y <= crop.y + crop.h;
}

function trace({ id, bitmap, area, crop, sheet: knownSheet }) {
  const sheet = knownSheet && (!area || isWithinSheet(area, knownSheet)) ? knownSheet : null;
  let lookIn = area ?? crop ?? wholeOf(bitmap);
  // Look only inside the sheet: over the whole photo, the paper itself would stand out from the bench. A crop doesn't make
  // that any smaller, as the finder goes by how much of the picture is paper
  if (sheet && !area) lookIn = areaOfSheet(sheet, bitmap);

  postMessage({ id, step: 'find' });
  const firstLook = pixelsOf(bitmap, lookIn, FIRST_LOOK_SIZE);
  const toFirstLook = ([x, y]) => [
    ((x - lookIn.x) * firstLook.width) / lookIn.w,
    ((y - lookIn.y) * firstLook.height) / lookIn.h,
  ];
  const sheetMarks = sheet && sheet.marks.map(({ corners }) => corners.map(toFirstLook));
  const all = findTools(firstLook, sheetMarks, area ? 1 : undefined);
  const found = sheet && crop && !area ? all.filter((tool) => isInCrop(tool, lookIn, crop)) : all;

  const tools = [];
  found.forEach((tool, i) => {
    postMessage({ id, step: 'edge', tool: i + 1, count: found.length });
    const key = `${id}-${i}`;
    traced.set(key, { bitmap, tool, lookIn });
    const mask = maskOf(key);
    if (mask) tools.push({ key, mask, area: ready.area });
  });
  if (!tools.length) return { id, nothingFound: true };
  return { id, tools, runsPastSheet: sheet !== null && !area && found.some(touchesEdge) };
}

/** Where each tool so far was found, by its key, and the last one gone over, ready to be gone over again. */
const traced = new Map();
let ready = null;

/** A tool's close-up, ready for the tracer: { key, area, closeUp }. */
function getReady(key) {
  const { bitmap, tool, lookIn } = traced.get(key);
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
  return { key, area, closeUp: prepareCloseUp(image, tool, closeUp) };
}

/** Traces one tool close up, as a GRID x GRID mask, or null. */
function maskOf(key, options) {
  if (ready?.key !== key) ready = getReady(key);
  const { width, height } = ready.closeUp.image;
  const values = traceEdge(ready.closeUp, options);
  return (
    values && resize({ values, width, height }, { x: 0, y: 0, w: width, h: height }, { width: GRID, height: GRID })
  );
}

const finders = {
  sheet: findSheet,
  tools: trace,
  edge: ({ id, key, ...options }) => ({ id, key, ...options, mask: maskOf(key, options) }),
};

onmessage = ({ data }) => {
  try {
    const answer = finders[data.find](data);
    const masks = [answer, ...(answer.tools ?? [])].map(({ mask }) => mask?.buffer);
    postMessage(answer, masks.filter(Boolean));
  } catch (problem) {
    postMessage({ id: data.id, error: `Tracing stopped: ${problem.message}` });
  }
};
