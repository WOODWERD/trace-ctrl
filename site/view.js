// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// How the photo is shown: turned, straightened and cropped. Only the view changes. Outlines, corners and sizes all stay in
// the pixels of the photo as it was taken, so nothing done here can change a tool's size.

import { state, viewAngle } from './state.js';

/** From the photo's pixels to the turned view, in pixels of the same size. */
export function toView([x, y], angle = viewAngle()) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [x * cos - y * sin, x * sin + y * cos];
}

export const fromView = (point) => toView(point, -viewAngle());

export const cornersOf = ({ x, y, w, h }) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

/** The upright box around some points, as { x, y, w, h }. */
export function boxAround(points) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** The box on screen that some parts of the photo take up together. */
export const viewOf = (...areas) => boxAround(areas.flatMap(cornersOf).map((point) => toView(point)));

const wholePhoto = () => ({ x: 0, y: 0, w: state.photo.canvas.width, h: state.photo.canvas.height });

/** The whole photo as it's turned, or what's left of it after a crop. */
export const viewOfPhoto = ({ isCropped = true } = {}) =>
  isCropped && state.crop ? boxAround(state.crop.map((point) => toView(point))) : viewOf(wholePhoto());

/** The part of an area that's on the photo, or null if that's next to nothing. */
export function onPhoto(area) {
  const { w: width, h: height } = wholePhoto();
  const x = Math.max(0, area.x);
  const y = Math.max(0, area.y);
  const w = Math.min(width, area.x + area.w) - x;
  const h = Math.min(height, area.y + area.h) - y;
  return w > 40 && h > 40 ? { x, y, w, h } : null;
}

/** Where to look for tools, in the photo's pixels, or null for all of it. */
export const cropArea = () => state.crop && onPhoto(boxAround(state.crop));

/** Draws part of the turned view onto a canvas, that many canvas pixels to a photo pixel. */
export function drawView(context, image, area, scale, place = wholePhoto()) {
  const angle = viewAngle();
  const cos = Math.cos(angle) * scale;
  const sin = Math.sin(angle) * scale;
  context.save();
  context.transform(cos, sin, -sin, cos, -area.x * scale, -area.y * scale);
  context.drawImage(image, place.x, place.y, place.w, place.h);
  context.restore();
}

/** The photo as it's shown, turned and cropped, to save beside the outline. */
export function photoAsShown() {
  const { canvas: photo } = state.photo;
  if (!viewAngle() && !state.crop) return photo;
  const area = viewOfPhoto();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(area.w);
  canvas.height = Math.round(area.h);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  drawView(context, photo, area, 1);
  return canvas;
}
