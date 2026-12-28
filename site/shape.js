// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Turns an outline in photo pixels into a finished one in millimeters: true size, upright and starting at 0,0.

import { flatten, pathBounds } from './arcs.js';
import { fitPath } from './fit.js';
import { bounds, extent, wayItRuns, simplify, squareUp, warp } from './geometry.js';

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

/** Brings an angle to within half a turn of zero. */
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Anything rounder than this doesn't clearly run one way. */
const LONG_FROM = 1.3;

/** How far a tool leans from straight up or straight across, in radians, or 0 if it's too round to tell. */
function leanOf(points) {
  const { angle, elongation } = wayItRuns(points);
  const quarter = Math.PI / 2;
  return elongation > LONG_FROM ? angle - Math.round(angle / quarter) * quarter : 0;
}

/** The box that a tool is measured in: along the way it runs, or square to the screen once that's been set by hand. */
function boxAlongTool(points, screenTurn, isStraightened) {
  const onScreen = points.map(([x, y]) => [
    x * Math.cos(screenTurn) - y * Math.sin(screenTurn),
    x * Math.sin(screenTurn) + y * Math.cos(screenTurn),
  ]);
  const angle = (isStraightened ? 0 : leanOf(onScreen)) - screenTurn;
  const { along, across } = extent(points, angle);
  if (along >= across) return { length: along, width: across, angle };
  return { length: across, width: along, angle: angle + Math.PI / 2 };
}

/** The turn that stands the length upright, keeping whichever end is nearer the top on screen at the top. */
function uprightTurn(angle, screenTurn) {
  const fromScreen = wrap(-Math.PI / 2 - angle - screenTurn);
  if (fromScreen > Math.PI / 2) return fromScreen + screenTurn - Math.PI;
  if (fromScreen <= -Math.PI / 2) return fromScreen + screenTurn + Math.PI;
  return fromScreen + screenTurn;
}

/** How far to turn what's been laid flat so that it's the way up it is on screen, with the photo turned by viewAngle. */
function turnToScreen(viewAngle, ref, toFlat) {
  if (!ref) return viewAngle;
  const middle = [0, 1].map((axis) => ref.corners.reduce((sum, corner) => sum + corner[axis], 0) / 4);
  const above = [middle[0] - Math.sin(viewAngle), middle[1] - Math.cos(viewAngle)]; // one pixel up on screen
  const [from, to] = [middle, above].map(toFlat);
  return wrap(-Math.PI / 2 - Math.atan2(to[1] - from[1], to[0] - from[0]));
}

/**
 * Photo-pixel outline to finished outline.
 *
 * length, width: the tool's real overall size, in mm.
 * ref: { corners, w, h }, a flat rectangle under the tool, with its size in mm.
 * axis: [a, b], a centerline to stand the tool on. If both sides match across it, they still do in the fitted path.
 * givenScale: what to multiply by when there's no length, from another tool in the same photo.
 * viewAngle: how far the photo is turned on screen, clockwise in radians. It decides which end is up, and with
 * isStraightened, which says that the person set that angle, exactly how the outline stands.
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
    viewAngle = 0,
    isStraightened = false,
    isQuick = false,
  } = {},
) {
  if (!ref && !length && !width && !givenScale) return null;
  const toFlat = ref ? squareUp(ref.corners, ref.w, ref.h) : (point) => point;
  if (!toFlat) return null;
  const flat = pixels.map(toFlat);
  const flatAxis = axis?.map(toFlat);
  const axisBox = axis && boxAlong(flat, flatAxis);
  const screenTurn = turnToScreen(viewAngle, ref, toFlat);
  const toolBox = axisBox || boxAlongTool(flat, screenTurn, isStraightened);

  let scale = 1;
  if (length) scale = length / toolBox.length;
  else if (givenScale) scale = givenScale;
  else if (width && !ref) scale = width / toolBox.width;
  const off = width ? (toolBox.width * scale) / width - 1 : null;
  const stretch = fit && canFit(off) ? 1 / (1 + off) : 1;

  const turn = uprightTurn(toolBox.angle, screenTurn);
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
    /**
     * The path as the tool lay on screen, for a set: the tool at its own size, its middle to the set's scale. On a flat
     * rectangle it's turned by whole quarters, so that a set stays square to the paper.
     */
    asItLay(setScale) {
      const [right, low] = size(path);
      const middle = [right / 2, low / 2];
      const quarter = Math.PI / 2;
      const setTurn = ref ? Math.round(screenTurn / quarter) * quarter : screenTurn;
      const [setCos, setSin] = [Math.cos(setTurn), Math.sin(setTurn)];
      const [flatX, flatY] = backToFlat(middle).map((value) => value * setScale);
      const [middleX, middleY] = [flatX * setCos - flatY * setSin, flatX * setSin + flatY * setCos];
      const [layCos, laySin] = [Math.cos(setTurn - turn), Math.sin(setTurn - turn)];
      return path.map(([x, y, bulge]) => {
        const [dx, dy] = [x - middle[0], y - middle[1]];
        return [middleX + dx * layCos - dy * laySin, middleY + dx * laySin + dy * layCos, bulge];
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
