// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The Trace Ctrl photo sheet: finds its corner marks in a photo and says where the sheet lies, in mm.
// sheet-marks.js finds the marks and sheet-fit.js fits the sheet to them. No page code, so this runs in a worker or Node.

import { fitSheets, project, viewFrom } from './sheet-fit.js';
import { findMarks } from './sheet-marks.js';

/** The rectangle through the outer corners of the sheet's four marks, in mm. */
export const SHEET_WIDTH = 190;
export const SHEET_HEIGHT = 255;

/** The side of one mark, in mm. */
export const MARK_SIZE = 24;

/** Where each mark starts on its sheet, from top left, clockwise. Sheet A has marks 0 to 3, and sheet B 4 to 7. */
export const MARK_POSITIONS = [
  [0, 0],
  [SHEET_WIDTH - MARK_SIZE, 0],
  [SHEET_WIDTH - MARK_SIZE, SHEET_HEIGHT - MARK_SIZE],
  [0, SHEET_HEIGHT - MARK_SIZE],
];

/** A mark this far from the fit, in mm, was misread or is lifted off the table. */
const MARK_IS_OFF = 1;
const FEWEST_MARKS = 3;

/** Most phones' main lens, for photos that don't say. */
const PHONE_LENS = 26;

const sheetOf = (id) => Math.floor(id / 4);

/** The corners of a mark on its sheet, in mm, clockwise from top left. */
function cornersOnSheet(id) {
  const [x, y] = MARK_POSITIONS[id % 4];
  return [
    [x, y],
    [x + MARK_SIZE, y],
    [x + MARK_SIZE, y + MARK_SIZE],
    [x, y + MARK_SIZE],
  ];
}

/** Fits the sheet, leaving out the worst mark while it's too far off. Returns { used, fit }, or null. */
function fitWithoutStrays(marks) {
  let used = marks;
  while (used.length >= FEWEST_MARKS) {
    const placed = used.map(({ id, corners }) => ({ sheet: sheetOf(id), onSheet: cornersOnSheet(id), corners }));
    const fit = fitSheets(placed, MARK_SIZE);
    if (!fit) return null;
    const worst = Math.max(...fit.markErrors);
    if (worst < MARK_IS_OFF || used.length === FEWEST_MARKS) return { used, fit };
    used = used.filter((_, i) => i !== fit.markErrors.indexOf(worst));
  }
  return null;
}

/**
 * Finds the sheet in an image such as an ImageData: { data (RGBA), width, height }.
 *
 * focalLength is the lens's, from focalLength35() in lens.js. Without it, the tilt and height are only as good as a guess
 * at the lens.
 *
 * Returns null when fewer than three marks can be read. Otherwise:
 *   corners, w, h  the sheet's rectangle, in photo pixels (clockwise from top left) and in mm
 *   sheet          'A' or 'B', whose rectangle that is: the one with more marks showing. Both shape the fit
 *   ids            the marks that were used
 *   marks          every mark seen, as { id, corners } in photo pixels
 *   partial        whether a sheet in view is missing a mark
 *   error          how far the marks are from the fit, in mm. Over about 0.5, the paper is curled or a mark is covered
 *   tilt           degrees between where the camera points and straight down
 *   height         the lens's height over the paper in mm
 *   isLensKnown    whether that's from the photo's own focal length, and not from a guess
 */
export function readSheet(image, { focalLength = null } = {}) {
  const marks = findMarks(image);
  const result = fitWithoutStrays(marks);
  if (!result) return null;

  const { used, fit } = result;
  const { tilt, height } = viewFrom(fit.projection, image, focalLength ?? PHONE_LENS);
  const marksPerSheet = [0, 1].map((sheet) => used.filter(({ id }) => sheetOf(id) === sheet).length);
  const outline = [
    [0, 0],
    [SHEET_WIDTH, 0],
    [SHEET_WIDTH, SHEET_HEIGHT],
    [0, SHEET_HEIGHT],
  ];
  return {
    corners: outline.map((point) => project(fit.projection, point)),
    w: SHEET_WIDTH,
    h: SHEET_HEIGHT,
    sheet: 'AB'[fit.mainSheet],
    ids: used.map(({ id }) => id),
    marks,
    partial: marksPerSheet.some((count) => count > 0 && count < 4),
    error: fit.error,
    tilt,
    height,
    isLensKnown: focalLength !== null,
  };
}
