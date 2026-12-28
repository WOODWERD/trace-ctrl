// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Everything the page knows, and what follows from it. The screens and the drawing read from here and nowhere else.

import {
  GRID,
  bridge,
  canFit,
  findAxis,
  finish,
  flatten,
  mirror,
  outline,
  readLength,
  record,
  setRecord,
  size,
  slug,
  smooth,
  tidy,
  warp,
} from './core.js';
import * as store from './store.js';

/** How far, in mm, the path may stray from the traced edge. The further, the fewer points it needs. */
export const DETAILS = { fine: 0.15, balanced: 0.3, simple: 0.6 };

/** What a new photo starts with. */
const NEW_PHOTO = {
  photo: null, // { canvas, bitmap, focalLength }
  tools: [], // one or more: what NEW_TOOL holds, for each. The chosen one's is out of date, as it's kept in the state
  chosen: 0, // which of them the screens and the drawing are about
  setName: '',
  home: '',
  reference: null, // the flat rectangle under the tool: { kind, corners, w, h, widthText, heightText }
  photoSheet: null, // the printed sheet, if it was found in the photo
  cameraHeight: '', // as typed, for photos that don't say which lens they were taken with
  runsPastSheet: false,
  turn: 0, // how far the photo is turned on screen, clockwise: 0, 90, 180 or 270
  tilt: 0, // and how far past that, in degrees, to straighten it
  isTiltSet: false, // whether that was set by hand. If not, it follows the tool
  crop: null, // the part of the photo to keep, as its four corners in photo pixels, or null for all of it
  isTraced: false, // whether the photo has been traced since it was opened or cropped
  progress: null, // the tracer's current step, or null when it's idle
  traceError: null,
  mode: 'photo', // what a drag on the photo does: photo and look do nothing, and crop, add, erase, tidy, skip, pick, more,
  // sym and corners do what their buttons say
  step: 'photo', // the step the person is on: photo, clean, sym, size or save
  savedId: null,
};

/** What each tool starts with, and keeps if it's traced again. */
const NEW_LABELS = {
  name: '',
  length: '', // the three sizes are kept as typed, such as "7 1/4 in"
  width: '',
  thickness: '',
  stretchToWidth: false,
  detail: 'balanced', // how closely the path follows the traced edge, one of DETAILS
};

/** What each new trace of a tool starts with. */
const NEW_TRACE = {
  mask: null, // how sure the tracer is that each cell is tool, 0 to 1, over maskArea
  maskArea: null, // the part of the photo the mask covers, in photo pixels
  key: null, // what the tracer knows this tool by
  traced: null, // the mask as the tracer left it, before any painting
  painted: null, // 1 in each cell painted with Add, and -1 with Erase, to keep when the tracer goes over it again
  shadow: 0, // where the tracer draws the line, from -1, where shadows count as tool, to 1. At 0 it's its own choice
  isAllShadow: false, // whether that leaves nothing of the tool, so the last outline stays
  smoothing: null, // how far the edge may move in each cell, painted with Simplify
  ignored: null, // 1 in each cell with something over the tool, painted with Ignore
  symmetry: null, // { a, b, from, to, keep, isHandPlaced }; keep is null while symmetry is off
  outline: null, // the traced edge, in photo pixels
  unfoldedOutline: null, // the same before symmetry
  looksAsymmetric: null, // whether its two sides are too different to fold, or null if nobody has looked yet
  sideGap: 0, // how far apart the two sides are, in the units of the photo or the reference
  sideGapPercent: 0, // the same as a share of the tool's length
  shape: null, // the finished outline in mm, from finish(), once there's a size to go by
  preview: null, // the same, or at a likely size until then
  drawn: null, // the fitted path as the photo shows it, { points, nodes }, or null while something is being dragged
  undoStack: [],
  isEdited: false,
  visited: {}, // the steps they've been through
};

const NEW_TOOL = { ...NEW_LABELS, ...NEW_TRACE };

export const state = {
  ...NEW_PHOTO,
  ...NEW_TOOL,
  brushSize: 24,

  connection: store.getConnection(), // { repo, token }
  client: null, // talks to that repo
  repoProblem: null,
  isConnecting: false,
  connectMessage: null,
  isBusy: false, // connecting or saving
  traces: [], // the tools in the repo: { id, files, record }
  isReadingRepo: false,
  showOnlyHomeless: false,
};

const newTrace = () => ({ ...NEW_TRACE, undoStack: [], visited: {} });

export const startNewPhoto = (photo) => Object.assign(state, NEW_PHOTO, { photo, tools: [] }, NEW_TOOL, newTrace());

// ---------- several tools ----------

export const isSet = () => state.tools.length > 1;

/** A copy of the chosen tool, out of the state. */
const chosenTool = () => Object.fromEntries(Object.keys(NEW_TOOL).map((key) => [key, state[key]]));

/** Every tool as it is now. */
export const allTools = () => state.tools.map((tool, i) => (i === state.chosen ? chosenTool() : tool));

export function chooseTool(index) {
  if (index === state.chosen) return;
  settleShape();
  state.tools = allTools();
  Object.assign(state, state.tools[index], { chosen: index });
}

/** Does something with each tool chosen in turn. */
function withEachTool(change) {
  const { chosen, savedId } = state;
  state.tools.forEach((_, i) => {
    chooseTool(i);
    change();
  });
  chooseTool(chosen);
  state.savedId = savedId;
}

/** Takes in what the tracer found, each { key, mask, area }. `place` says which tools they replace: 'all', 'chosen' or 'none'. */
export function addTraces(traces, place) {
  const traced = ({ key, mask, area }) => ({ ...newTrace(), key, mask, traced: mask, maskArea: area });
  if (place === 'chosen') {
    Object.assign(state, traced(traces[0]));
  } else {
    const kept = place === 'all' ? [] : allTools();
    state.tools = [...kept, ...traces.map((trace) => ({ ...NEW_LABELS, ...traced(trace) }))];
    state.chosen = kept.length;
    Object.assign(state, state.tools[state.chosen]);
  }
  if (place === 'all') withEachTool(updateOutline);
  else updateOutline();
  updateSetScale();
  straightenToTool();
  if (!isSet()) judgeSymmetry(); // it takes a moment, so in a set each one waits for its Symmetry step
}

/** The tracer's mask with what was painted on top. */
const withPainting = (traced, painted) =>
  painted ? traced.map((value, i) => (painted[i] ? Number(painted[i] > 0) : value)) : traced;

/** Takes in a tool that the tracer went over again, for the shadow control. Painting on it stays. */
export function retrace({ key, mask, isQuick }) {
  const index = allTools().findIndex((tool) => tool.key === key);
  if (index < 0) return; // it was taken out meanwhile
  const { chosen } = state;
  chooseTool(index);
  state.isAllShadow = !mask;
  if (mask) Object.assign(state, { traced: mask, mask: withPainting(mask, state.painted) });
  updateOutline({ isQuick });
  if (!isQuick) {
    straightenToTool();
    if (!isSet()) judgeSymmetry();
  }
  chooseTool(chosen);
}

/** Takes the chosen tool out of the set. */
export function removeTool() {
  const tools = allTools().filter((_, i) => i !== state.chosen);
  const chosen = Math.min(state.chosen, tools.length - 1);
  Object.assign(state, { tools, chosen, savedId: null }, tools[chosen]);
  updateSetScale();
}

/** What a tool in a set goes by until it's named. */
export const toolName = (tool, index) => tool.name.trim() || `Tool ${index + 1}`;

const averageScale = (tools) => tools.reduce((sum, { shape }) => sum + shape.scale, 0) / tools.length;

/** How far the photo is turned on screen, clockwise, in radians. */
export const viewAngle = () => ((state.turn + state.tilt) * Math.PI) / 180;

/** Turns the photo on screen. The outlines stay where they are on it, but which end is up follows what's on screen. */
export function turnPhoto({ turn = state.turn, tilt = state.tilt }) {
  Object.assign(state, { turn: (turn + 360) % 360, tilt });
  const { savedId } = state;
  if (state.outline) withEachTool(updateShape);
  state.savedId = savedId;
}

/** Turns the photo the little that stands the tool straight, unless that was set by hand. A set stays as it lies. */
export function straightenToTool() {
  if (state.isTiltSet || isSet() || !state.preview) return;
  const { toPhoto, path } = state.preview;
  const [across, down] = size(path);
  const [topX, topY] = toPhoto([across / 2, 0]);
  const [bottomX, bottomY] = toPhoto([across / 2, down]);
  const lean = (Math.atan2(topX - bottomX, bottomY - topY) * 180) / Math.PI + state.turn;
  state.tilt = Number((Math.round(lean / 90) * 90 - lean).toFixed(1));
}

/** Turns the photo by quarters until the top of the photo sheet is up. */
export function turnSheetUpright() {
  const [topLeft, , , bottomLeft] = state.photoSheet.corners;
  const up = Math.atan2(topLeft[1] - bottomLeft[1], topLeft[0] - bottomLeft[0]);
  turnPhoto({ turn: Math.round((-90 - (up * 180) / Math.PI) / 90) * 90 });
}

/** The scale that the typed lengths in a set give, or null if there are none. */
function typedScale() {
  const typed = allTools().filter((tool) => tool.shape && readLength(tool.length));
  return isSet() && typed.length ? averageScale(typed) : null;
}

let lastTypedScale = null;

/** Off the photo sheet, a length typed for one tool sizes the others in the photo too, except those with their own. */
function updateSetScale() {
  const scale = typedScale();
  if (scale === lastTypedScale) return;
  lastTypedScale = scale;
  withEachTool(updateShape);
}

/** Whether there's something to save: every tool has its size. */
export const isSized = () => allTools().every(({ shape }) => shape !== null);

// ---------- what follows from it ----------

/** A centerline can be on screen, as a suggestion, with symmetry still off. */
export const isSymmetryOn = () => state.symmetry !== null && state.symmetry.keep !== null;

/** The reference rectangle, once its size is known. */
export function usableReference() {
  const { reference } = state;
  return reference && reference.w > 0 && reference.h > 0 ? reference : null;
}

export const isOnPhotoSheet = () => state.reference?.kind === 'sheet';

/** The sheet as a reference. Its corners are copied, so dragging them later leaves the sheet's own alone. */
export function photoSheetReference() {
  const { corners, w, h } = state.photoSheet;
  return { kind: 'sheet', widthText: '', heightText: '', w, h, corners: corners.map((corner) => [...corner]) };
}

/** The typed sizes in mm, or null where one is missing or can't be read. */
export const measured = (field) => readLength(state[field]);

/** Under 1 mm or 2% is measuring, not a mistake. Returns the width's error as a fraction, or 0 if it's fine. */
export function widthMismatch() {
  const width = measured('width');
  if (!state.shape || state.shape.fitted || !width) return 0;
  const { off } = state.shape;
  return Math.abs(off) * width > Math.max(1, width * 0.02) ? off : 0;
}

/** Nearer than this, in mm, a thick tool looks a good deal too big. */
const TOO_CLOSE = 600;

/**
 * How high over the photo sheet the camera was, in mm, or null if there's no telling. A photo that doesn't name its lens
 * may have been zoomed or cropped, so its height isn't guessed at: a wrong one would do more harm than good.
 */
export function cameraHeight() {
  if (!state.photoSheet) return null;
  const { height, isLensKnown } = state.photoSheet;
  return readLength(state.cameraHeight) ?? (isLensKnown ? height : null);
}

export const isTooClose = () => (cameraHeight() ?? Infinity) < TOO_CLOSE;

/** Sizes every tool again, once the camera's height has changed. */
export const updateCameraHeight = () => withEachTool(updateShape);

/**
 * How high over the paper a tool's outline lies, as a share of its thickness. Nearer the camera, it looks too big. A
 * rule of thumb, from pliers 11 to 25 mm thick. Shot from 75 cm up, two of them came within 0.1 and 3 mm of a ruler.
 */
const OUTLINE_HEIGHT = 0.75;

/**
 * The same for a round tool, such as a screwdriver. A handle is widest halfway up, and the shaft slopes down to its tip,
 * so its two ends lie lower. A tool nearly as thick as it's wide is taken for round.
 */
const ROUND_OUTLINE_HEIGHT = 0.4;
const ROUND_FROM = 0.7;

/** What to scale a tool on the photo sheet by, for lying above the paper, or null if there's nothing to go by. */
export function scaleForHeight() {
  const height = cameraHeight();
  const thickness = measured('thickness');
  if (!isOnPhotoSheet() || !thickness || !height) return null;
  const { width } = finish(state.outline, { ref: usableReference(), isQuick: true });
  const share = thickness > ROUND_FROM * width ? ROUND_OUTLINE_HEIGHT : OUTLINE_HEIGHT;
  const scale = 1 - (share * thickness) / height;
  return scale > 0.8 ? scale : null; // more than that is a typing mistake
}

export const canStretchToWidth = () => canFit(state.shape.off);

export function missingSizes() {
  const missing = [];
  if (!measured('width') && !usableReference()) missing.push('width');
  if (!measured('thickness')) missing.push('thickness');
  return missing.join(' and ');
}

const thicknessOf = (tool) => Number((readLength(tool.thickness) ?? 0).toFixed(1)) || null;

function currentSet() {
  const tools = allTools();
  return setRecord({
    name: state.setName,
    home: state.home,
    tools: tools.map((tool, i) => ({ name: toolName(tool, i), thickness: thicknessOf(tool), shape: tool.shape })),
    setScale: averageScale(tools),
    scale: tools.some((tool) => readLength(tool.length)) ? 'typed length' : 'reference',
    squared: usableReference() !== null,
    edited: tools.some((tool) => tool.isEdited),
  });
}

/** What's saved in trace.json: the trace, or the set. */
export function currentRecord() {
  settleShape();
  if (isSet()) return currentSet();
  let scale = 'reference';
  if (measured('length')) scale = 'typed length';
  else if (measured('width') && !usableReference()) scale = 'typed width';
  return record({
    name: state.name,
    home: state.home,
    shape: state.shape,
    thickness: thicknessOf(state),
    scale,
    squared: usableReference() !== null,
    edited: state.isEdited,
  });
}

/** The name it's saved under: the tool's, or the set's. */
export const savedName = () => (isSet() ? state.setName : state.name);

export const isAlreadyInRepo = () => state.traces.some(({ id }) => id === slug(savedName()));

// ---------- working it out again after a change ----------

const FOLD_GRID = 900;
const QUICK_FOLD_GRID = 320; // coarser, to keep up while something is being dragged

/** Follows the mask's edge and evens it out, in photo pixels. */
function traceMask() {
  const ring = outline(state.mask);
  if (!ring) return null;
  const { x: left, y: top, w, h } = state.maskArea;
  const cellWidth = w / GRID;
  const cellHeight = h / GRID;
  const inPhoto = ring.map(([x, y]) => [left + (x + 0.5) * cellWidth, top + (y + 0.5) * cellHeight]);
  const toCell = (offset, cellSize) => Math.min(GRID - 1, Math.max(0, Math.round(offset / cellSize - 0.5)));
  const valueAt = (layer, [x, y]) => layer[toCell(y - top, cellHeight) * GRID + toCell(x - left, cellWidth)];
  const { smoothing, ignored } = state;

  const evened = smooth(inPhoto, Math.max(cellWidth, cellHeight), 1.5);
  const bridged = ignored ? bridge(evened, (point) => valueAt(ignored, point) > 0) : evened;
  return smoothing ? tidy(bridged, (point) => valueAt(smoothing, point)) : bridged;
}

/** Folds the outline over the centerline. With a reference it folds flat, not as the tilted camera saw it. */
function foldOutline(size) {
  const { a, b, from, to, keep } = state.symmetry;
  const reference = usableReference();
  let flatten = null;
  let unflatten = null;
  if (reference) {
    const { corners, w, h } = reference;
    const rectangle = [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ];
    flatten = warp(corners, rectangle);
    unflatten = warp(rectangle, corners);
  }
  const isFlat = flatten !== null && unflatten !== null;
  const toFlat = isFlat ? flatten : (point) => point;
  const flatA = toFlat(a);
  const flatB = toFlat(b);
  const folded = mirror(state.outline.map(toFlat), { a: flatA, b: flatB, from, to, keep: keep ?? 0 }, size);
  if (!folded) return;

  if (isSymmetryOn()) state.outline = isFlat ? folded.points.map(unflatten) : folded.points;
  state.sideGap = folded.gap;
  const toolLength = Math.hypot(flatB[0] - flatA[0], flatB[1] - flatA[1]) / 1.08; // the line overhangs both ends by 4%
  state.sideGapPercent = (100 * folded.gap) / toolLength;
}

/** After a change to the mask or the symmetry. */
export function updateOutline({ isQuick = false } = {}) {
  state.outline = state.mask ? traceMask() : null;
  state.unfoldedOutline = state.outline;
  // With symmetry off, the Symmetry step still says how far apart the sides are
  const needsFold = state.symmetry && (isSymmetryOn() || state.mode === 'sym');
  if (state.outline && needsFold) foldOutline(isQuick ? QUICK_FOLD_GRID : FOLD_GRID);
  if (isQuick) state.drawn = null;
  updateShape({ isQuick });
}

/** Most hand tools are about this long, in mm. It's only for drawing one before its size is known. */
const LIKELY_LENGTH = 180;

let isShapeRough = false;

/** After a change to the sizes. isQuick leaves the path to settleShape, to keep up with typing and dragging. */
export function updateShape({ isQuick = false } = {}) {
  isShapeRough = isQuick;
  state.savedId = null;
  if (!state.outline) {
    Object.assign(state, { shape: null, preview: null, drawn: null });
    return;
  }
  const options = {
    axis: isSymmetryOn() ? [state.symmetry.a, state.symmetry.b] : null,
    tolerance: DETAILS[state.detail],
    viewAngle: viewAngle(),
    isStraightened: state.isTiltSet && !isSet(),
    isQuick,
  };
  state.shape = finish(state.outline, {
    ...options,
    length: measured('length'),
    width: measured('width'),
    fit: state.stretchToWidth,
    ref: usableReference(),
    // On the sheet every tool has a scale already, and its own thickness to correct it for
    givenScale: isOnPhotoSheet() ? scaleForHeight() : lastTypedScale,
  });
  state.preview = state.shape ?? finish(state.outline, { ...options, length: LIKELY_LENGTH });
  if (isQuick) return;
  const { path, toPhoto } = state.preview;
  state.drawn = { points: flatten(path).map(toPhoto), nodes: path.map(toPhoto) };
}

/** Fits the path, if that was put off. */
export function settleShape() {
  if (!isShapeRough) return;
  const { savedId } = state;
  updateShape();
  updateSetScale();
  state.savedId = savedId;
}

/** After a change to the reference. The fold is made flat on it, so symmetry has to fold again. */
export function updateReference() {
  const update = () => (state.symmetry ? updateOutline() : updateShape());
  withEachTool(update);
  updateSetScale();
}

// ---------- symmetry ----------

/** The line runs a little past both ends of the tool; these are where the tool itself starts and stops. */
const WHOLE_TOOL = { from: 0.035, to: 0.965 };

/** Puts the centerline where the two sides match best. */
export function placeCenterline() {
  const keep = state.symmetry?.keep ?? null;
  state.symmetry = { keep, ...WHOLE_TOOL, ...findAxis(state.unfoldedOutline), isHandPlaced: false };
}

/** Suggests a centerline, unless there's already one that's in use or was moved by hand. */
function suggestCenterline() {
  if (!state.symmetry || (!isSymmetryOn() && !state.symmetry.isHandPlaced)) placeCenterline();
}

/** Sides further apart than this, as a percentage of the tool's length, aren't meant to match. */
export const ASYMMETRIC_FROM = 2.5;

/** Looks whether the tool has two matching sides. It only decides what the Symmetry step suggests. */
export function judgeSymmetry() {
  if (!state.outline || isSymmetryOn()) return;
  suggestCenterline();
  foldOutline(QUICK_FOLD_GRID); // with symmetry off, this only measures
  state.looksAsymmetric = state.sideGapPercent >= ASYMMETRIC_FROM;
}

// ---------- undo ----------

const MOST_UNDO_STEPS = 10;

export function rememberForUndo() {
  const { mask, traced, painted, shadow, isAllShadow, smoothing, ignored, symmetry } = state;
  state.undoStack.push({ mask, traced, painted, shadow, isAllShadow, smoothing, ignored, symmetry });
  if (state.undoStack.length > MOST_UNDO_STEPS) state.undoStack.shift();
}

export function undo() {
  Object.assign(state, state.undoStack.pop());
  state.isEdited = state.undoStack.length > 0;
}
