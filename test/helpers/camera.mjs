// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Takes made-up photos of the photo sheet, from any distance and angle, for testing the reader without image files.

import { MARK_POSITIONS, SHEET_HEIGHT, SHEET_WIDTH } from '../../site/sheet.js';
import { MARK_CODES } from '../../site/sheet-marks.js';

export const LENS = 26; // mm, as on 35 mm film
const FILM_DIAGONAL = 43.267;

const PAPER = 235;
const INK = 25;
const TABLE = 95;
const COVERED = 150;
const MARGIN_X = 12.95; // paper outside the marks, in mm
const MARGIN_Y = 12.2;
const CELL = 3; // mm

const SAMPLES = [-1 / 3, 0, 1 / 3]; // each pixel is the average of nine points

/** How bright the sheet is at a point on it, in mm, or null off the paper. */
function sheetBrightness(x, y, firstId, coveredIds) {
  if (x < -MARGIN_X || y < -MARGIN_Y || x > SHEET_WIDTH + MARGIN_X || y > SHEET_HEIGHT + MARGIN_Y) return null;
  for (let i = 0; i < MARK_POSITIONS.length; i++) {
    const column = Math.floor((x - MARK_POSITIONS[i][0]) / CELL);
    const row = Math.floor((y - MARK_POSITIONS[i][1]) / CELL);
    if (column < 0 || row < 0 || column > 7 || row > 7) continue;
    if (coveredIds.includes(firstId + i) && column + row > 5) return COVERED;
    const isBorder = column === 0 || row === 0 || column === 7 || row === 7;
    const bit = 35 - (row - 1) * 6 - (column - 1);
    const isWhite = !isBorder && Math.floor(MARK_CODES[firstId + i] / 2 ** bit) % 2 === 1;
    return isWhite ? PAPER : INK;
  }
  return PAPER;
}

/**
 * Takes a photo. Angles are in degrees and lengths in mm.
 *   sheets   [{ firstId, x, y, turn }], where turn is in radians
 *   covered  ids of marks with something lying over them
 *   aim      the point on the table in the middle of the photo
 * Returns the image, the camera's height, and worstCorner(corners): how far off a reading is, in mm.
 */
export function takePhoto({
  distance,
  tilt,
  roll = 0,
  sheets = [{ firstId: 0, x: 0, y: 0, turn: 0 }],
  covered = [],
  aim = [SHEET_WIDTH / 2, SHEET_HEIGHT / 2],
}) {
  const width = 1200;
  const height = 1600;
  const focal = (LENS * Math.hypot(width, height)) / FILM_DIAGONAL;
  const tiltAngle = (tilt * Math.PI) / 180;
  const rollAngle = (roll * Math.PI) / 180;

  /** The point on the table that a point in the photo shows. */
  function onTable(photoX, photoY) {
    const x = (photoX - (width - 1) / 2) / focal;
    const y = (photoY - (height - 1) / 2) / focal;
    const down = Math.cos(tiltAngle) - Math.sin(tiltAngle) * y;
    const scale = (distance * Math.cos(tiltAngle)) / down;
    const across = x * scale;
    const along = (Math.cos(tiltAngle) * y + Math.sin(tiltAngle)) * scale - distance * Math.sin(tiltAngle);
    return [
      aim[0] + across * Math.cos(rollAngle) - along * Math.sin(rollAngle),
      aim[1] + across * Math.sin(rollAngle) + along * Math.cos(rollAngle),
    ];
  }

  function tableBrightness([tableX, tableY]) {
    for (const { firstId, x, y, turn } of sheets) {
      const fromX = tableX - x;
      const fromY = tableY - y;
      const sheetX = Math.cos(turn) * fromX + Math.sin(turn) * fromY;
      const sheetY = Math.cos(turn) * fromY - Math.sin(turn) * fromX;
      const brightness = sheetBrightness(sheetX, sheetY, firstId, covered);
      if (brightness !== null) return brightness;
    }
    return TABLE;
  }

  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (const dy of SAMPLES) {
        for (const dx of SAMPLES) sum += tableBrightness(onTable(x + dx, y + dy));
      }
      const noise = ((x * 7919 + y * 104729) % 7) - 3; // the same on every run
      data.fill(sum / 9 + noise, (y * width + x) * 4, (y * width + x) * 4 + 3);
      data[(y * width + x) * 4 + 3] = 255;
    }
  }

  const trueCorners = [
    [0, 0],
    [SHEET_WIDTH, 0],
    [SHEET_WIDTH, SHEET_HEIGHT],
    [0, SHEET_HEIGHT],
  ];
  const worstCorner = (corners) =>
    Math.max(
      ...corners.map((corner, i) => {
        const [x, y] = onTable(...corner);
        return Math.hypot(x - trueCorners[i][0], y - trueCorners[i][1]);
      }),
    );
  return { image: { data, width, height }, cameraHeight: distance * Math.cos(tiltAngle), worstCorner };
}
