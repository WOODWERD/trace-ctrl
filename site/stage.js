// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The photo on screen: draws it with the outline, and turns drags on it into edits.

import { GRID, dab } from './core.js';
import { allTools, isSet, isSymmetryOn, rememberForUndo, state, updateOutline, updateReference } from './state.js';
import { boxAround, cornersOf, drawView, fromView, onPhoto, toView, viewOf, viewOfPhoto } from './view.js';

const ORANGE = '#FF9F43';
const INK = '#0C0B09';
const WHITE = '#fff';
const CENTERLINE_DASH = [14, 4, 3, 4];

/** Simplify lets the edge move by up to this share of the brush, so a bigger brush smooths more. */
const SIMPLIFY_STRENGTH = 0.2;

/** What's done on the whole photo, and what a drag does nothing in. */
const WIDE_MODES = ['photo', 'crop', 'pick', 'more', 'corners'];
const STILL_MODES = ['photo', 'look'];

const canvas = () => document.getElementById('view');

/** The drag in progress, or null. Its kind is symmetry, box, corner or paint. */
let drag = null;

// ---------- which part of the photo shows ----------

/** All of it while picking a tool or marking corners, all the tools while looking, and otherwise close up on one. */
function visibleArea() {
  const { mode, mask, maskArea } = state;
  if (mode === 'sym' && maskArea) {
    const { x, y, w, h } = viewOf(maskArea);
    const margin = Math.max(w, h) * 0.06; // room for the ends of the centerline
    return { x: x - margin, y: y - margin, w: w + 2 * margin, h: h + 2 * margin };
  }
  if (mode === 'look' && isSet()) return viewOf(...allTools().map((tool) => tool.maskArea));
  const isCloseUp = maskArea && mask && !WIDE_MODES.includes(mode);
  return isCloseUp ? viewOf(maskArea) : viewOfPhoto({ isCropped: !['crop', 'corners'].includes(mode) });
}

/** Where a pointer is in the photo, and how many photo pixels one screen pixel covers. */
function pointerInPhoto(event) {
  const screen = canvas().getBoundingClientRect();
  const area = visibleArea();
  const x = area.x + ((event.clientX - screen.left) / screen.width) * area.w;
  const y = area.y + ((event.clientY - screen.top) / screen.height) * area.h;
  return { point: fromView([x, y]), pixelSize: area.w / screen.width };
}

// ---------- drawing ----------

/** Draws in photo coordinates, turned as the photo is, with line widths and handle sizes in screen pixels. */
class Pen {
  constructor(context, area, scale, pixelRatio) {
    Object.assign(this, { context, area, scale, pixelRatio });
  }

  toCanvas(point) {
    const [x, y] = toView(point);
    return [(x - this.area.x) * this.scale, (y - this.area.y) * this.scale];
  }

  path(points, { isClosed = false } = {}) {
    const path = new Path2D();
    points.forEach((point, i) => {
      if (i === 0) path.moveTo(...this.toCanvas(point));
      else path.lineTo(...this.toCanvas(point));
    });
    if (isClosed) path.closePath();
    return path;
  }

  stroke(path, color, width, dash = []) {
    const { context, pixelRatio } = this;
    context.strokeStyle = color;
    context.lineWidth = width * pixelRatio;
    context.setLineDash(dash.map((length) => length * pixelRatio));
    context.stroke(path);
    context.setLineDash([]);
  }

  circle(center, radius) {
    const path = new Path2D();
    path.arc(...this.toCanvas(center), radius * this.pixelRatio, 0, 2 * Math.PI);
    return path;
  }

  square(center, radius) {
    const [x, y] = this.toCanvas(center);
    const reach = radius * this.pixelRatio;
    const path = new Path2D();
    path.rect(x - reach, y - reach, 2 * reach, 2 * reach);
    return path;
  }

  handle(path) {
    this.context.fillStyle = WHITE;
    this.context.fill(path);
    this.stroke(path, INK, 2);
  }
}

/** hasGrid lays level and upright lines over the photo, to straighten it by. */
export function draw({ hasGrid = false } = {}) {
  const view = canvas();
  if (!view) return;
  const area = visibleArea();
  const pixelRatio = window.devicePixelRatio || 1;
  const roomAcross = view.parentElement.clientWidth;
  const share = ['photo', 'crop'].includes(state.mode) ? 0.55 : 0.7; // small enough to see its buttons too
  const roomDown = Math.max(320, window.innerHeight * share);
  const fit = Math.min(roomAcross / area.w, roomDown / area.h);
  view.style.width = `${area.w * fit}px`;
  view.style.height = `${area.h * fit}px`;
  const width = Math.round(area.w * fit * pixelRatio);
  const height = Math.round(area.h * fit * pixelRatio);
  if (view.width !== width || view.height !== height) {
    view.width = width;
    view.height = height;
  }

  const context = view.getContext('2d');
  const pen = new Pen(context, area, fit * pixelRatio, pixelRatio);
  context.lineJoin = 'round';
  context.lineCap = 'butt';
  context.fillStyle = INK;
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  drawView(context, state.photo.canvas, area, pen.scale);

  if (state.outline) drawOutline(pen);
  if (isSymmetryOn()) (state.mode === 'sym' ? drawSymmetryHandles : drawCenterline)(pen);
  if (state.mode === 'corners' && state.reference) drawCorners(pen);
  if (drag?.trail) drawSimplifyTrail(pen);
  if (drag?.kind === 'box') drawBox(pen);
  if (hasGrid) drawGrid(pen);
}

function drawGrid(pen) {
  const { width, height } = pen.context.canvas;
  const cell = Math.max(width, height) / 12;
  const grid = new Path2D();
  for (let x = (width / 2) % cell; x < width; x += cell) {
    grid.moveTo(x, 0);
    grid.lineTo(x, height);
  }
  for (let y = (height / 2) % cell; y < height; y += cell) {
    grid.moveTo(0, y);
    grid.lineTo(width, y);
  }
  pen.stroke(grid, 'rgba(12,11,9,.5)', 2.5);
  pen.stroke(grid, 'rgba(255,255,255,.6)', 1);
}

function drawOutline(pen) {
  const { context } = pen;
  const outline = pen.path(state.drawn?.points ?? state.outline, { isClosed: true });
  const others = isSet() ? allTools().filter((tool, i) => i !== state.chosen && tool.outline) : [];
  const otherOutlines = others.map((tool) => pen.path(tool.drawn?.points ?? tool.outline, { isClosed: true }));
  const background = new Path2D();
  background.rect(0, 0, context.canvas.width, context.canvas.height);
  for (const shape of [outline, ...otherOutlines]) background.addPath(shape);
  context.fillStyle = 'rgba(12,11,9,.45)';
  context.fill(background, 'evenodd');
  for (const shape of otherOutlines) {
    pen.stroke(shape, INK, 3);
    pen.stroke(shape, WHITE, 1.5);
  }
  pen.stroke(outline, INK, 4);
  pen.stroke(outline, ORANGE, 2);
  if (state.mode === 'skip') drawIgnored(pen);
  if (state.drawn && state.mode === 'look') drawNodes(pen);
}

/** What's been painted over with Ignore. */
function drawIgnored(pen) {
  const { ignored, maskArea } = state;
  if (!ignored) return;
  const layer = new OffscreenCanvas(GRID, GRID);
  const context = layer.getContext('2d');
  const image = context.createImageData(GRID, GRID);
  ignored.forEach((value, i) => {
    if (value) image.data.set([255, 255, 255, 90], i * 4);
  });
  context.putImageData(image, 0, 0);
  drawView(pen.context, layer, pen.area, pen.scale, maskArea);
}

/** A dot at each point of the path, so it's clear how few there are. */
function drawNodes(pen) {
  const { context } = pen;
  for (const node of state.drawn.nodes) {
    const dot = pen.circle(node, 2.4);
    context.fillStyle = WHITE;
    context.fill(dot);
    pen.stroke(dot, INK, 1);
  }
}

/** Quiet, but in sight in every step, so it's clear symmetry is still on. */
function drawCenterline(pen) {
  const line = pen.path([state.symmetry.a, state.symmetry.b]);
  pen.stroke(line, 'rgba(12,11,9,.5)', 3);
  pen.stroke(line, 'rgba(255,255,255,.85)', 1.2, CENTERLINE_DASH);
}

function drawSymmetryHandles(pen) {
  const { a, b } = state.symmetry;
  const rule = (points, dash) => {
    const line = pen.path(points);
    pen.stroke(line, 'rgba(12,11,9,.7)', 3.5);
    pen.stroke(line, WHITE, 1.5, dash);
  };
  pen.stroke(pen.path(state.unfoldedOutline, { isClosed: true }), 'rgba(255,255,255,.75)', 1.5, [4, 4]);
  rule([a, b], CENTERLINE_DASH);
  for (const { foot, grip } of Object.values(stretchHandles())) {
    rule([foot, grip], [6, 4]);
    pen.handle(pen.square(grip, 7));
  }
  pen.handle(pen.circle(a, 9));
  pen.handle(pen.circle(b, 9));
}

function drawCorners(pen) {
  const { corners } = state.reference;
  const { context, pixelRatio } = pen;
  pen.stroke(pen.path(corners, { isClosed: true }), WHITE, 2);
  for (const corner of corners) {
    const ring = pen.circle(corner, 11);
    pen.stroke(ring, INK, 4);
    pen.stroke(ring, WHITE, 2);
    context.fillStyle = ORANGE;
    context.fill(pen.square(corner, 1));
  }
  if (drag?.kind === 'corner') drawMagnifier(pen, corners[drag.index], pixelRatio);
}

/** A close-up of the corner being dragged, in the top corner of the photo away from the finger. */
function drawMagnifier(pen, corner, pixelRatio) {
  const { context } = pen;
  const photo = state.photo.canvas;
  const size = 130 * pixelRatio;
  const reach = 60 * (photo.width / 2000);
  const isOnLeft = pen.toCanvas(corner)[0] < context.canvas.width / 2;
  const left = isOnLeft ? context.canvas.width - size - 8 : 8;
  const top = 8;
  const frame = new Path2D();
  frame.rect(left, top, size, size);
  const [x, y] = toView(corner);
  context.save();
  context.clip(frame);
  context.translate(left, top);
  drawView(context, photo, { x: x - reach, y: y - reach }, size / (2 * reach));
  context.restore();
  pen.stroke(frame, WHITE, 2);
  const cross = new Path2D();
  cross.moveTo(left + size / 2, top);
  cross.lineTo(left + size / 2, top + size);
  cross.moveTo(left, top + size / 2);
  cross.lineTo(left + size, top + size / 2);
  pen.stroke(cross, ORANGE, 1);
}

function drawSimplifyTrail(pen) {
  const { context } = pen;
  const [first] = drag.trail;
  const trail = drag.trail.length > 1 ? drag.trail : [first, [first[0] + 0.1, first[1]]]; // a tap still shows as a dot
  context.lineCap = 'round';
  pen.stroke(pen.path(trail), 'rgba(255,255,255,.28)', (drag.brushWidth * pen.scale) / pen.pixelRatio);
}

/** The four corners, on the photo, of a box that's upright on screen, from two that are across from each other. */
const draggedBox = (ends) => cornersOf(boxAround(ends.map((end) => toView(end)))).map(fromView);

function drawBox(pen) {
  pen.stroke(pen.path(draggedBox(drag.corners), { isClosed: true }), ORANGE, 2);
}

// ---------- dragging the centerline ----------

/** The square handles for where symmetry starts and stops, each out to one side of the centerline. */
function stretchHandles() {
  const { a, b, from, to } = state.symmetry;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy) || 1;
  const reach = Math.min(state.maskArea.w, state.maskArea.h) * 0.42;
  const handleAt = (share) => {
    const foot = [a[0] + dx * share, a[1] + dy * share];
    return { foot, grip: [foot[0] - (dy / length) * reach, foot[1] + (dx / length) * reach] };
  };
  return { from: handleAt(from), to: handleAt(to) };
}

/** What a press takes hold of: an end (a, b), a square handle (from, to), the line itself, or nothing. */
function symmetryPartAt([x, y], pixelSize) {
  const { a, b } = state.symmetry;
  const handles = stretchHandles();
  const reach = 26 * pixelSize;
  const spots = { a, b, from: handles.from.grip, to: handles.to.grip };
  let nearest = null;
  let nearestDistance = reach;
  for (const [part, spot] of Object.entries(spots)) {
    const distance = Math.hypot(spot[0] - x, spot[1] - y);
    if (distance < nearestDistance) {
      nearest = part;
      nearestDistance = distance;
    }
  }
  if (nearest) return nearest;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const fromLine = Math.abs((y - a[1]) * (b[0] - a[0]) - (x - a[0]) * (b[1] - a[1])) / length;
  return fromLine < reach ? 'line' : null;
}

function dragSymmetry(point) {
  const { part, before, start } = drag;
  const { a, b } = before;
  const movedX = point[0] - start[0];
  const movedY = point[1] - start[1];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy || 1;
  const change = { isHandPlaced: true };

  if (part === 'line') {
    // Sideways only: along itself the line would look the same
    const shift = (movedY * dx - movedX * dy) / lengthSquared;
    change.a = [a[0] - dy * shift, a[1] + dx * shift];
    change.b = [b[0] - dy * shift, b[1] + dx * shift];
  } else if (part === 'a' || part === 'b') {
    // Turns about the other end, keeping its length
    const [moving, pivot] = part === 'a' ? [a, b] : [b, a];
    const armX = moving[0] + movedX - pivot[0];
    const armY = moving[1] + movedY - pivot[1];
    const scale = Math.sqrt(lengthSquared) / (Math.hypot(armX, armY) || 1);
    change[part] = [pivot[0] + armX * scale, pivot[1] + armY * scale];
  } else {
    const share = Math.min(1, Math.max(0, before[part] + (movedX * dx + movedY * dy) / lengthSquared));
    const shortest = 0.05;
    const { from, to } = state.symmetry;
    change[part] = part === 'from' ? Math.min(share, to - shortest) : Math.max(share, from + shortest);
  }
  state.symmetry = { ...state.symmetry, ...change };
}

// ---------- painting ----------

/** What each brush paints: which layer of the trace, and what value for a brush this wide, in photo pixels. */
const BRUSHES = {
  add: { layer: 'mask', value: () => 1, painted: 1 },
  erase: { layer: 'mask', value: () => 0, painted: -1 },
  tidy: { layer: 'smoothing', value: (width) => width * SIMPLIFY_STRENGTH, hasTrail: true },
  skip: { layer: 'ignored', value: () => 1 },
};

function paint({ point: [x, y], pixelSize }) {
  const { x: left, y: top, w, h } = state.maskArea;
  const { layer: layerName, value, painted } = BRUSHES[state.mode];
  const brushWidth = state.brushSize * pixelSize;
  const radiusX = ((brushWidth / w) * GRID) / 2;
  const radiusY = ((brushWidth / h) * GRID) / 2;
  const cellX = ((x - left) / w) * GRID - 0.5;
  const cellY = ((y - top) / h) * GRID - 0.5;
  const layer = state[layerName];

  // Dabs close enough together to join up since the last move
  const [lastX, lastY] = drag.lastCell || [cellX, cellY];
  const dabs = Math.max(1, Math.ceil(Math.hypot((cellX - lastX) / radiusX, (cellY - lastY) / radiusY) * 2));
  for (let i = 1; i <= dabs; i++) {
    const at = [lastX + ((cellX - lastX) * i) / dabs, lastY + ((cellY - lastY) * i) / dabs, radiusX, radiusY];
    dab(layer, ...at, value(brushWidth));
    if (painted) dab(state.painted, ...at, painted);
  }
  drag.lastCell = [cellX, cellY];
  drag.trail?.push([x, y]);
}

function startPainting(pointer) {
  const { layer, hasTrail, painted } = BRUSHES[state.mode];
  rememberForUndo();
  // Paint on a copy, so undo keeps the earlier one
  const copy = (name) => state[name]?.slice() ?? new Float32Array(GRID * GRID);
  state[layer] = copy(layer);
  if (painted) state.painted = copy('painted');
  drag = { kind: 'paint', trail: hasTrail ? [] : null, brushWidth: state.brushSize * pointer.pixelSize };
  paint(pointer);
  updateOutline();
}

// ---------- pointer ----------

function startDrag(pointer) {
  const { point, pixelSize } = pointer;
  if (state.mode === 'sym') {
    const part = isSymmetryOn() && symmetryPartAt(point, pixelSize);
    if (!part) return;
    rememberForUndo();
    drag = { kind: 'symmetry', part, start: point, before: state.symmetry };
  } else if (['pick', 'more', 'crop'].includes(state.mode)) {
    drag = { kind: 'box', corners: [point, point] };
  } else if (state.mode === 'corners') {
    const { corners } = state.reference;
    const distances = corners.map(([x, y]) => Math.hypot(x - point[0], y - point[1]));
    const index = distances.indexOf(Math.min(...distances));
    if (distances[index] >= 44 * pixelSize) return;
    const grabOffset = [corners[index][0] - point[0], corners[index][1] - point[1]];
    drag = { kind: 'corner', index, grabOffset };
  } else {
    startPainting(pointer);
  }
  draw();
}

function continueDrag(pointer) {
  const [x, y] = pointer.point;
  if (drag.kind === 'symmetry') dragSymmetry(pointer.point);
  else if (drag.kind === 'box') drag.corners[1] = pointer.point;
  else if (drag.kind === 'paint') paint(pointer);
  else {
    const { width, height } = state.photo.canvas;
    state.reference.corners[drag.index] = [
      Math.min(width, Math.max(0, x + drag.grabOffset[0])),
      Math.min(height, Math.max(0, y + drag.grabOffset[1])),
    ];
  }
}

/** Which tool is under a point in the photo, or -1. */
function toolAt([x, y]) {
  return allTools().findIndex(({ outline }) => {
    let isInside = false;
    outline?.forEach(([x0, y0], i) => {
      const [x1, y1] = outline[(i + 1) % outline.length];
      if (y0 > y !== y1 > y && x < x0 + ((y - y0) / (y1 - y0)) * (x1 - x0)) isInside = !isInside;
    });
    return isInside;
  });
}

/**
 * Starts listening. onPick gets the area of the box drawn around a tool, onCrop the corners of the one to crop to, onChoose
 * which tool of a set was tapped, and onChange follows any other edit.
 */
export function listenToStage({ onPick, onCrop, onChoose, onChange }) {
  let frame = 0;

  document.addEventListener('click', (event) => {
    if (event.target !== canvas() || state.mode !== 'look' || !isSet() || state.progress || state.isBusy) return;
    const index = toolAt(pointerInPhoto(event).point);
    if (index >= 0 && index !== state.chosen) onChoose(index);
  });

  document.addEventListener('pointerdown', (event) => {
    if (event.target !== canvas() || state.progress || state.isBusy || STILL_MODES.includes(state.mode)) return;
    event.preventDefault();
    event.target.setPointerCapture(event.pointerId);
    startDrag(pointerInPhoto(event));
  });

  document.addEventListener('pointermove', (event) => {
    if (!drag) return;
    continueDrag(pointerInPhoto(event));
    // Moves can come faster than the screen redraws
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (drag?.kind === 'paint' || drag?.kind === 'symmetry') updateOutline({ isQuick: true });
      if (state.photo) draw();
    });
  });

  const endDrag = () => {
    if (!drag) return;
    const { kind, corners } = drag;
    drag = null;
    if (kind === 'box') {
      const box = draggedBox(corners);
      const area = onPhoto(boxAround(box));
      if (!area) draw();
      else if (state.mode === 'crop') onCrop(box);
      else onPick(area);
      return;
    }
    if (kind === 'corner') {
      updateReference();
    } else {
      state.isEdited = true;
      updateOutline();
    }
    onChange();
  };
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);
  window.addEventListener('resize', () => {
    if (state.photo) draw();
  });
}
