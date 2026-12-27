// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Turns an outline in photo pixels into a finished one in millimeters: true size, upright and starting at 0,0.

import { flatten, pathBounds } from './arcs.js';
import { fitPath } from './fit.js';
import { bounds, box, extent, simplify, squareUp, warp } from './geometry.js';

/** How far, in mm, a point may sit from the traced edge once the spare points are gone, before the path is fitted. */
const POINT_TOLERANCE = 0.05;

/** The outline can be stretched across by this much at most. More is a wrong number, not a camera angle. */
const MOST_STRETCH = 0.15;

export const canFit = (widthError) => widthError !== null && Math.abs(widthError) <= MOST_STRETCH;

/** The box square to a centerline, so the outline stands straight on it. Null if the line runs across the tool. */
function boxAlong(points, [start, end]) {
  const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const { along, across } = extent(points, angle);
  return along >= across ? { length: along, width: across, angle } : null;
}

/** The turn that stands the length upright, keeping whichever end is already nearer the top at the top. */
function uprightTurn(angle) {
  const turn = -Math.PI / 2 - angle;
  const wrapped = Math.atan2(Math.sin(turn), Math.cos(turn));
  if (wrapped > Math.PI / 2) return wrapped - Math.PI;
  if (wrapped <= -Math.PI / 2) return wrapped + Math.PI;
  return wrapped;
}

/**
 * Photo-pixel outline to finished outline.
 *
 * length, width: the tool's real overall size, in mm.
 * ref: { corners, w, h }, a flat rectangle under the tool, with its size in mm.
 * axis: [a, b], a centerline to stand the tool on. If both sides match across it, they still do in the fitted path.
 * givenScale: what to multiply by when there's no length, from another tool in the same photo.
 * One of length, width, ref and givenScale is needed. The length sets the scale, and a width alone will do. Given both, `off` says
 * how far the traced width is from the measured one, and the outline is only stretched to match when `fit` asks for it.
 * tolerance: how far, in mm, the path may stray from the traced edge. isQuick skips fitting and gives the edge as it is.
 *
 * The result's `path` is lines and arcs, as arcs.js has them, and `points` is the same as plain points.
 */
export function finish(
  pixels,
  {
    length = null,
    width = null,
    fit = false,
    ref = null,
    givenScale = null,
    axis = null,
    tolerance,
    isQuick = false,
  } = {},
) {
  if (!ref && !length && !width && !givenScale) return null;
  const toFlat = ref ? squareUp(ref.corners, ref.w, ref.h) : (point) => point;
  if (!toFlat) return null;
  const flat = pixels.map(toFlat);
  const flatAxis = axis?.map(toFlat);
  const axisBox = axis && boxAlong(flat, flatAxis);
  const toolBox = axisBox || box(flat);

  let scale = 1;
  if (length) scale = length / toolBox.length;
  else if (givenScale) scale = givenScale;
  else if (width && !ref) scale = width / toolBox.width;
  const off = width ? (toolBox.width * scale) / width - 1 : null;
  const stretch = fit && canFit(off) ? 1 / (1 + off) : 1;

  const turn = uprightTurn(toolBox.angle);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const stand = ([x, y]) => [(x * cos - y * sin) * scale * stretch, (x * sin + y * cos) * scale];
  const traced = simplify(flat.map(stand), POINT_TOLERANCE);

  const { path: fitted, worst } = isQuick
    ? { path: traced.map(([x, y]) => [x, y, 0]), worst: 0 }
    : fitPath(traced, { tolerance, axisX: axisBox ? stand(flatAxis[0])[0] : null });
  // The length was measured, so the path has to have it exactly
  const [, tracedTop, , tracedBottom] = bounds(traced);
  const [left, top, , bottom] = pathBounds(fitted);
  const adjust = (tracedBottom - tracedTop) / (bottom - top);
  const path = fitted.map(([x, y, bulge]) => [
    round((x - left) * adjust, 3),
    round((y - top) * adjust, 3),
    round(bulge, 6),
  ]);

  const toPhoto = ref ? warp(rectangleOf(ref), ref.corners) : (point) => point;
  const backToFlat = ([x, y]) => {
    const standingX = (x / adjust + left) / (scale * stretch);
    const standingY = (y / adjust + top) / scale;
    return [standingX * cos + standingY * sin, standingY * cos - standingX * sin];
  };
  return {
    path,
    points: flatten(path).map(([x, y]) => [round(x, 2), round(y, 2)]),
    strays: round(worst, 2), // the furthest the traced edge is from the path, corners apart
    length: round(toolBox.length * scale, 1),
    width: round(toolBox.width * scale * stretch, 1),
    off,
    fitted: stretch !== 1,
    flat: ref ? round(toolBox.length, 1) : null, // the length as the flat rectangle alone gives it
    scale,
    toPhoto: (point) => toPhoto(backToFlat(point)),
    /** The path as the tool lay in the photo, for a set: the tool at its own size, its middle to the set's scale. */
    asItLay(setScale) {
      const [right, low] = size(path);
      const middle = [right / 2, low / 2];
      const [middleX, middleY] = backToFlat(middle).map((value) => value * setScale);
      return path.map(([x, y, bulge]) => {
        const [dx, dy] = [x - middle[0], y - middle[1]];
        return [middleX + dx * cos + dy * sin, middleY + dy * cos - dx * sin, bulge];
      });
    },
  };
}

const rectangleOf = ({ w, h }) => [
  [0, 0],
  [w, 0],
  [w, h],
  [0, h],
];

const round = (value, digits) => Number(value.toFixed(digits));

/** Width and height that several outlines take up together, and their top left corner, as { left, top, width, height }. */
export function sizeOfAll(paths) {
  const all = paths.map(pathBounds);
  const left = Math.min(...all.map((bounds) => bounds[0]));
  const top = Math.min(...all.map((bounds) => bounds[1]));
  const width = round(Math.max(...all.map((bounds) => bounds[2])) - left, 2);
  const height = round(Math.max(...all.map((bounds) => bounds[3])) - top, 2);
  return { left, top, width, height };
}

/** Width and height of a finished outline, which starts at 0,0. */
export function size(path) {
  const [, , right, bottom] = pathBounds(path);
  return [round(right, 2), round(bottom, 2)];
}
