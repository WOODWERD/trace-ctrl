// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The screens, as HTML made from the state. Buttons name what they do in data-act and inputs what they hold in data-in;
// app.js answers both.

import { escapeText, path, pathsOf, size, sizeOfAll, slug } from './core.js';
import {
  ASYMMETRIC_FROM,
  allTools,
  cameraHeight,
  canStretchToWidth,
  currentRecord,
  isAlreadyInRepo,
  isOnPhotoSheet,
  isTooClose,
  isSet,
  isSized,
  isSymmetryOn,
  measured,
  missingSizes,
  savedName,
  scaleForHeight,
  state,
  toolName,
  usableReference,
  widthMismatch,
} from './state.js';
import { toView } from './view.js';

/** Grid Ctrl, on this same site. If it's empty, its links are hidden and the tool file is still there to save. */
export const GRID_CTRL = '../grid-ctrl/';

/** Tool Profiles, the public library, also on this site. */
export const TOOL_PROFILES = '../tool-profiles/';

/** Flat things people have under a tool: a name, and a size in mm where it's known. */
export const REFERENCES = {
  mat: { name: 'Mat squares', w: 0, h: 0 },
  letter: { name: 'Letter paper', w: 215.9, h: 279.4 },
  a4: { name: 'A4 paper', w: 210, h: 297 },
};

/** How far the photo can be straightened, in degrees. Past that, a quarter turn gets there. */
export const MOST_TILT = 45;

const oneDecimal = (value) => Number(value.toFixed(1));
const isPaintMode = () => ['add', 'erase', 'tidy', 'skip'].includes(state.mode);

// ---------- pieces ----------

/** A card with a title. `status` is [text, class], and `above` is HTML to put before the title. */
function card({ number, title, about, status, above = '', body }) {
  const [statusText, statusClass] = status ?? [];
  return `<section class="tier">${above}<div class="tier-h">
    ${number ? `<span class="n">${number}</span>` : ''}<h2>${title}</h2><span class="tier-d">${about}</span>
    ${status ? `<span class="tier-s ${statusClass}">${statusText}</span>` : ''}
  </div><div class="pad">${body}</div></section>`;
}

/** A message in a box. The kind is ok, warn, bad or empty. */
const message = (kind, title, html) =>
  `<div class="health ${kind}"><b>${escapeText(title)}</b><span>${html}</span></div>`;

const textButton = ({ action, value, label, isDisabled = false, kind = '' }) =>
  `<button type="button" class="key ${kind}" data-act="${action}"${value === undefined ? '' : ` data-v="${value}"`}
    ${isDisabled ? 'disabled' : ''}>${label}</button>`;

// 20 by 20, all drawn with one line weight
const ICONS = {
  look: '<path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z"/><circle cx="10" cy="10" r="2.3"/>',
  add: '<circle cx="10" cy="10" r="7.5"/><path d="M10 6.5v7M6.5 10h7"/>',
  erase:
    '<path d="M7 16.5l-4-4a1.4 1.4 0 0 1 0-2l7-7a1.4 1.4 0 0 1 2 0l4.5 4.5a1.4 1.4 0 0 1 0 2L10 16.5zM6.5 7l6.5 6.5M6 16.5h11"/>',
  tidy: '<path d="M2 6.5l2-2 2 3 2-3 2 3 2-3 2 3 2-3 2 2"/><path d="M2 14.5c5-3 11-3 16 0"/>',
  skip: '<path d="M2 7.5h16M2 12.5h16"/><path d="M8 3h4v14H8z" stroke-dasharray="2 1.8"/>',
  pick: '<path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"/><circle cx="10" cy="10" r="2.5"/>',
  more: '<path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"/><path d="M7 10h6M10 7v6"/>',
  remove: '<path d="M4 6h12M8 6V3.5h4V6M5.5 6l1 11h7l1-11M8.5 9v5M11.5 9v5"/>',
  undo: '<path d="M7 4L3 8l4 4"/><path d="M3 8h8.5a4.5 4.5 0 0 1 0 9H8"/>',
  left: '<path d="M8 2.5L4.5 6 8 9.5"/><path d="M4.5 6H11a5.5 5.5 0 0 1 0 11H7"/>',
  right: '<path d="M12 2.5L15.5 6 12 9.5"/><path d="M15.5 6H9a5.5 5.5 0 0 0 0 11h4"/>',
  crop: '<path d="M5.5 2v12.5H18M2 5.5h12.5V18"/>',
  whole: '<path d="M3 3h14v14H3z"/><path d="M7 9V7h2M13 11v2h-2"/>',
  photo: '<path d="M2.5 6.5h3l1.5-2h6l1.5 2h3v9.5h-15z"/><circle cx="10" cy="11" r="3"/>',
  off: '<circle cx="10" cy="10" r="7.5"/><path d="M4.7 4.7l10.6 10.6"/>',
  first:
    '<path d="M10 2v16" stroke-dasharray="2.5 2"/><path class="fill" d="M7.5 4L2 10l5.5 6z"/><path d="M12.5 4L18 10l-5.5 6z"/>',
  both: '<path d="M10 2v16" stroke-dasharray="2.5 2"/><path class="fill" d="M7.5 4L2 10l5.5 6zM12.5 4L18 10l-5.5 6z"/>',
  second:
    '<path d="M10 2v16" stroke-dasharray="2.5 2"/><path d="M7.5 4L2 10l5.5 6z"/><path class="fill" d="M12.5 4L18 10l-5.5 6z"/>',
  reset:
    '<path d="M10 2v16" stroke-dasharray="2.5 2"/><path d="M2 10h4.5M4.5 7.5L7 10l-2.5 2.5M18 10h-4.5M15.5 7.5L13 10l2.5 2.5"/>',
};

/** A button with an icon over its name, and an explanation on hover. */
function toolButton({ action, value, name, tip, icon, isPressed, isDisabled = false, isTurned = false }) {
  const attributes = [
    `data-act="${action}"`,
    value === undefined ? '' : `data-v="${value}"`,
    isPressed === undefined ? '' : `aria-pressed="${isPressed}"`,
    `data-tip="${escapeText(tip)}"`,
    isDisabled ? 'disabled' : '',
  ];
  const turn = isTurned ? ' style="transform:rotate(90deg)"' : '';
  return `<button type="button" class="tool-b" ${attributes.join(' ')}><svg class="ic" viewBox="0 0 20 20" aria-hidden="true"${turn}>${ICONS[icon]}</svg><span>${name}</span></button>`;
}

const TURN_TIP = 'Turn the photo a quarter turn. The outline and its size stay the same.';

const undoAndNewPhoto = () => `<span class="tset side">
  ${toolButton({ action: 'turn', value: 90, name: 'Turn', tip: TURN_TIP, icon: 'right' })}
  ${toolButton({ action: 'undo', name: 'Undo', tip: 'Take back the last change.', icon: 'undo', isDisabled: !state.undoStack.length })}
  ${toolButton({ action: 'new', name: 'New photo', tip: 'Start over with another photo.', icon: 'photo' })}
</span>`;

// ---------- 1. photo ----------

export const photoScreen = () =>
  card({
    number: 1,
    title: 'Photo',
    about: 'Start with the photo sheet',
    body: `
    ${state.traceError ? message('bad', "Can't use that", escapeText(state.traceError)) : ''}
    <div class="sheet-intro">
      <img src="photo-sheet.png" width="680" height="880" alt="The photo sheet: a white page with a square mark in each corner and a screwdriver lying in the middle, its tip on a blue line.">
      <div>
        <h3>The photo sheet gives the best trace</h3>
        <p>Its corner marks square up the photo and set the size, and the white paper makes the edge easy to find.</p>
        <ol class="steps">
          <li><b>Print it at 100%,</b> or Actual size, on Letter or A4 paper. Page 1 is enough for most tools.</li>
          <li><b>Check the print.</b> A bank card's long edge should match the line at the bottom.</li>
          <li><b>Put it on the floor</b> and lay the tool in the white, one end on the blue zero line, with all four corner marks showing. For a set, leave a finger's width between tools.</li>
          <li><b>Shoot from belly height,</b> straight above, with the phone flat. Zoom in until the sheet fills the picture, and keep your own shadow off it.</li>
        </ol>
        <div class="row"><span>Get the photo sheet:</span><a class="key" href="photo-sheet.pdf" target="_blank" rel="noopener">Letter</a><a class="key" href="photo-sheet-a4.pdf" target="_blank" rel="noopener">A4</a></div>
      </div>
    </div>
    <label class="drop big" id="dropZone"><span class="key go">Choose your photo<input type="file" accept="image/*" data-in="photo" hidden></span><span>or drop it here</span></label>
    <p class="small"><b>No sheet?</b> Lay the tool on a plain surface that contrasts with it, or on your cutting mat, and shoot it the same way. You'll measure the length to set the size.</p>`,
  });

// ---------- steps ----------

const STEP_NAMES = { photo: 'Photo', clean: 'Clean up', sym: 'Symmetry', size: 'Size', save: 'Save' };

/** What the step bar says under each step's name, and whether it's done. */
function stepStatus(step) {
  const { outline, visited, shape, savedId } = state;
  switch (step) {
    case 'photo':
      return [state.isTraced ? 'Loaded' : 'Turn it upright', state.isTraced];
    case 'clean':
      if (!outline) return [state.isTraced ? 'Pick the tool' : 'Not traced yet', false];
      return visited.clean ? ['Checked', true] : ['Check the edge', false];
    case 'sym':
      if (isSymmetryOn()) return [`On, ${keptSide()}`, true];
      if (state.looksAsymmetric) return ['Off, asymmetric', true];
      return visited.sym ? ['Off', true] : ['Optional', false];
    case 'size':
      if (isSet()) return isSized() ? [`${state.tools.length} tools`, true] : ['Needs a length', false];
      if (!shape) return ['Needs a length', false];
      if (widthMismatch()) return ['Check the width', false];
      if (missingSizes()) return [`Add ${missingSizes()}`, false];
      return [`${shape.length} × ${shape.width} × ${oneDecimal(measured('thickness'))}`, true];
    default:
      if (savedId) return ['Saved', true];
      if (!isSized()) return ['Last step', false];
      return [slug(savedName()) ? 'Ready' : 'Needs a name', false];
  }
}

export function stepBar() {
  const items = Object.entries(STEP_NAMES).map(([step, name], i) => {
    const [status, isDone] = stepStatus(step);
    const isCurrent = step === state.step;
    const isDisabled = !state.outline && !['photo', 'clean'].includes(step);
    return `<li class="${isDone ? 'done' : ''} ${isCurrent ? 'at' : ''}"><button type="button" data-act="go" data-v="${step}"
      ${isCurrent ? 'aria-current="step"' : ''} ${isDisabled ? 'disabled' : ''}><i>${isDone ? '✓' : i + 1}</i><span><b>${name}</b><small>${status}</small></span></button></li>`;
  });
  return `<ol class="flow" id="steps">${items.join('')}</ol>`;
}

// ---------- 2 and 3. the outline: clean up and symmetry ----------

/** The tracer's progress, as [text, percent]. */
export function progressNow() {
  switch (state.progress.step) {
    case 'sheet':
      return ['Looking for the photo sheet', 5];
    case 'find':
      return ['Finding the tool', 20];
    case 'edge': {
      const { tool, count } = state.progress;
      return [
        count > 1 ? `Following the edge of tool ${tool} of ${count}` : 'Following its edge',
        35 + (60 * tool) / count - 25 / count,
      ];
    }
    default:
      return ['Starting', 5];
  }
}

function progressBar() {
  const [text, percent] = progressNow();
  return `<div class="prog"><i id="bar" style="width:${percent}%"></i></div><p class="small" id="step" aria-live="polite">${text}</p>`;
}

function outlineScreen() {
  const { progress, outline, mode, traceError, runsPastSheet, isTraced } = state;
  const isPhotoStep = mode === 'photo' || mode === 'crop';
  let about = outline ? 'Check the edge' : 'Pick the tool';
  if (mode === 'sym') about = isSymmetryOn() ? 'Set the centerline' : 'Off, both sides as traced';
  let status = outline ? [isSet() ? `${state.tools.length} tools` : 'Traced', 'ok'] : ['Nothing traced', 'idle'];
  let controls = mode === 'sym' ? symmetryControls : cleanUpControls;
  if (isPhotoStep) {
    about = 'Turn it the way you like to work';
    status = [state.photoSheet ? 'Photo sheet found' : 'Loaded', 'ok'];
    controls = photoControls;
  }
  if (progress) {
    about = isPhotoStep ? 'Opening it on this device' : 'Tracing on this device';
    status = [isPhotoStep ? 'Opening' : 'Tracing', 'warn'];
    controls = progressBar;
  }
  return card({
    title: isPhotoStep ? 'Photo' : 'Outline',
    about,
    status,
    above: progress ? '' : stepBar(),
    body: `
    ${traceError ? message('warn', 'Needs a hand', escapeText(traceError)) : ''}
    ${runsPastSheet && isTraced ? message('warn', 'The tool runs past the sheet', 'Part of it may be missing. Choose Pick another and drag a box around the whole tool, or lay sheet B against the right edge of sheet A and the tool sideways across both.') : ''}
    <div id="toolTabs">${toolTabs()}</div>
    <div class="stage">${symmetryBadge()}<canvas id="view" data-mode="${mode}" aria-label="Your photo with the traced outline"></canvas></div>
    ${controls()}`,
  });
}

/** Turns the photo by a little. The outline comes out standing the way it's seen here. */
function straighten() {
  const { tilt, isTiltSet } = state;
  const nudge = (degrees, label, sign) =>
    `<button type="button" class="key nudge" data-act="tilt" data-v="${degrees}" aria-label="${label}">${sign}</button>`;
  return `<div class="slide"><label for="tiltBar">Straighten</label><span class="track">${nudge(-0.5, 'Half a degree left', '−')}<input type="range" id="tiltBar" min="${-MOST_TILT}" max="${MOST_TILT}" step="0.1" value="${tilt}" data-in="tilt">${nudge(0.5, 'Half a degree right', '+')}</span><span class="mono" id="tilt">${tilt}°</span>${isTiltSet && state.outline && !isSet() ? textButton({ action: 'autoTilt', label: 'Auto' }) : ''}</div>`;
}

/** Moves the line between shadow and tool, for when the tracer took one for the other. */
function shadowControl() {
  const { shadow, isAllShadow } = state;
  const percent = Math.round(shadow * 100);
  const nudge = (step, label, sign) =>
    `<button type="button" class="key nudge" data-act="shadow" data-v="${step}" aria-label="${label}">${sign}</button>`;
  const note = isAllShadow
    ? 'That leaves nothing of the tool, so the outline stayed as it was. Move it back a little.'
    : 'Right leaves more shadow out. Left keeps more of the tool. What you painted stays.';
  return `<div class="slide"><label for="shadowBar">Shadow</label><span class="track">${nudge(-0.05, 'Count more as tool', '−')}<input type="range" id="shadowBar" min="-1" max="1" step="0.01" value="${shadow}" data-in="shadow" aria-describedby="shadowNote">${nudge(0.05, 'Count more as shadow', '+')}</span><span class="mono" id="shadow">${shadowInWords(percent)}</span>${percent ? textButton({ action: 'autoShadow', label: 'Auto' }) : ''}</div>
    <p class="small" id="shadowNote">${note}</p>`;
}

export const shadowInWords = (percent) => (percent ? `${percent > 0 ? '+' : '−'}${Math.abs(percent)}` : 'Auto');

/** The photo step: which way up it goes, and what to leave out. */
function photoControls() {
  const { mode, crop, isTraced, isEdited } = state;
  const sizeNote = 'The size stays true, whatever you do here.';
  let hint = `Turn the photo so the tool stands the way you like to look at it. ${sizeNote}`;
  if (state.photoSheet) {
    hint = `The photo sheet's top is up. Turn the photo if you'd rather have the tool another way. ${sizeNote}`;
  }
  if (mode === 'crop') hint = 'Drag a box around what to keep. Only tools in it are traced.';
  if (!isTraced && isEdited) hint = 'The photo is traced again, so your changes to the outline will be gone.';
  const uncrop = toolButton({ action: 'uncrop', name: 'Whole photo', tip: 'Undo the crop.', icon: 'whole' });
  return `<div class="row tools-row">
      <span class="tset" role="group" aria-label="Turn and crop the photo">
        ${toolButton({ action: 'turn', value: -90, name: 'Turn left', tip: TURN_TIP, icon: 'left' })}
        ${toolButton({ action: 'turn', value: 90, name: 'Turn right', tip: TURN_TIP, icon: 'right' })}
        ${toolButton({ action: 'crop', name: 'Crop', tip: 'Drag a box around what to keep.', icon: 'crop', isPressed: mode === 'crop' })}
        ${crop ? uncrop : ''}
      </span>
      <span class="tset side">${toolButton({ action: 'new', name: 'New photo', tip: 'Start over with another photo.', icon: 'photo' })}</span>
    </div>
    ${straighten()}
    <p class="small">${hint}</p>
    <div class="row">${textButton({ action: 'go', value: 'clean', label: isTraced ? 'Next: Clean up' : 'Next: Trace it', kind: isTraced ? 'next' : 'go' })}</div>`;
}

/** The tools of a set, to choose the one to work on. */
function toolTabs() {
  if (!isSet()) return '';
  const tabs = allTools().map(
    (tool, i) =>
      `<button type="button" data-act="tool" data-v="${i}" aria-pressed="${i === state.chosen}"><span class="mono">${i + 1}</span> ${escapeText(toolName(tool, i))}</button>`,
  );
  return `<div class="tabs" role="group" aria-label="Tools in this photo">${tabs.join('')}</div>`;
}

const CLEAN_UP_TOOLS = {
  look: { name: 'View', tip: 'Look at the outline without changing it.' },
  add: { name: 'Add', tip: 'Paint over a part of the tool the outline missed.' },
  erase: { name: 'Erase', tip: "Paint over a shadow, or anything else that isn't the tool." },
  tidy: { name: 'Simplify', tip: 'Paint along a wiggly edge to smooth it. A bigger brush smooths more.' },
  skip: {
    name: 'Ignore',
    tip: 'Rubber band or tag in the way? Paint over it, a little past both edges of the tool, and the outline runs on underneath.',
  },
  pick: { name: 'Pick another', tip: 'Wrong thing traced? Drag a box around the right one.' },
  more: { name: 'Add a tool', tip: 'Is another tool in the photo? Drag a box around it to add it to a set.' },
};

function cleanUpHint() {
  const { mode, symmetry } = state;
  if (mode === 'corners') return 'Drag the four corners onto the reference.';
  if (mode === 'look') {
    const choose = isSet() ? 'Tap a tool to work on it. ' : '';
    return `${choose}Does the orange line follow the tool? If a shadow was traced, move Shadow to the right, or erase it. If an edge was missed, add it. If an edge wiggles, simplify it.`;
  }
  const { tip } = CLEAN_UP_TOOLS[mode];
  if (!isPaintMode() || !isSymmetryOn()) return tip;
  const effect = symmetry.keep ? 'only changes on the side you kept show.' : 'changes show on both sides.';
  return `${tip} Symmetry is on, so ${effect}`;
}

function cleanUpControls() {
  const { mode, outline, looksAsymmetric } = state;
  const next = looksAsymmetric && !isSymmetryOn() ? ['size', 'Next: Size'] : ['sym', 'Next: Symmetry'];
  const buttons = Object.entries(CLEAN_UP_TOOLS).map(([mode, { name, tip }]) =>
    toolButton({
      action: 'mode',
      value: mode,
      name,
      tip,
      icon: mode,
      isPressed: state.mode === mode,
      isDisabled: !state.outline && !['look', 'pick'].includes(mode),
    }),
  );
  if (isSet()) {
    const tip = 'Take the orange tool out of the set.';
    buttons.push(toolButton({ action: 'remove', name: 'Remove', tip, icon: 'remove' }));
  }
  return `<div class="row tools-row">
      <span class="tset many" role="group" aria-label="What a drag on the photo does">${buttons.join('')}</span>
      ${undoAndNewPhoto()}
    </div>
    ${['look', 'add', 'erase'].includes(mode) && outline ? shadowControl() : ''}
    ${mode === 'look' && outline && !isSet() && !isSymmetryOn() ? straighten() : ''}
    ${isPaintMode() ? `<label class="brush">Brush size <input type="range" min="4" max="80" value="${state.brushSize}" data-in="brush"></label>` : ''}
    <p class="small">${cleanUpHint()}</p>
    ${state.drawn ? pathDetail() : ''}
    ${outline ? `<div class="row">${textButton({ action: 'go', value: next[0], label: next[1], kind: 'next' })}</div>` : ''}`;
}

const DETAIL_NAMES = { fine: 'Detailed', balanced: 'Balanced', simple: 'Simple' };

/** How many points the path takes, and the choice between fewer of them and a closer fit. */
function pathDetail() {
  const { path: nodes, strays } = state.preview;
  const choices = Object.entries(DETAIL_NAMES).map(
    ([detail, name]) =>
      `<button type="button" data-act="detail" data-v="${detail}" aria-pressed="${state.detail === detail}">${name}</button>`,
  );
  const closeness = state.shape ? `, within ${strays.toFixed(2)} mm of the traced edge` : '';
  return `<div class="row"><span class="segc" role="group" aria-label="How closely the path follows the edge">${choices.join('')}</span>
    <span class="small" id="points">Lines and arcs through ${nodes.length} points${closeness}.</span></div>`;
}

/** The two sides of the centerline as the person sees them. `value` is what `keep` is set to for the first one. */
function sidesOfLine() {
  const [a, b] = [state.symmetry.a, state.symmetry.b].map((end) => toView(end));
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (Math.abs(dy) >= Math.abs(dx)) return { isUpright: true, first: 'left', second: 'right', value: dy > 0 ? 1 : -1 };
  return { isUpright: false, first: 'top', second: 'bottom', value: dx > 0 ? -1 : 1 };
}

function keptSide() {
  const { keep } = state.symmetry;
  if (keep === 0) return 'average';
  const { first, second, value } = sidesOfLine();
  return `${keep === value ? first : second} side`;
}

/** Stays on the photo in every step, so it's clear that symmetry is still on. */
const symmetryBadge = () =>
  isSymmetryOn()
    ? `<span class="badge"><b>Symmetry on</b><span>${keptSide()}</span><button type="button" data-act="symOff" aria-label="Turn symmetry off" title="Turn symmetry off">×</button></span>`
    : '';

const LINE_HELP =
  '<p class="small">The outline stands on the white line. Drag the line to move it, or a round end to turn it. Drag the square handles to mirror only part of the tool. The dashed line is the edge as traced.</p>';

function symmetryControls() {
  const { isUpright, first, second, value } = sidesOfLine();
  const isTurned = !isUpright;
  const choices = [
    {
      keep: null,
      name: state.looksAsymmetric ? 'Asymmetric' : 'Off',
      tip: 'No symmetry. Keep both sides as they were traced.',
      icon: 'off',
    },
    { keep: value, name: `Use ${first}`, tip: `Copy the ${first} side onto the ${second}.`, icon: 'first', isTurned },
    { keep: 0, name: 'Average', tip: 'Meet in the middle of both sides.', icon: 'both', isTurned },
    {
      keep: -value,
      name: `Use ${second}`,
      tip: `Copy the ${second} side onto the ${first}.`,
      icon: 'second',
      isTurned,
    },
  ];
  const buttons = choices.map(({ keep, ...choice }) =>
    toolButton({ ...choice, action: 'keep', value: keep ?? 'off', isPressed: state.symmetry.keep === keep }),
  );
  const reset = toolButton({
    action: 'axis',
    name: 'Reset centerline',
    tip: 'Put the centerline back where the two sides match best.',
    icon: 'reset',
    isTurned,
    isDisabled: !isSymmetryOn(),
  });
  return `<div class="row tools-row">
      <span class="tset" role="group" aria-label="Symmetry">${buttons.join('')}</span>
      <span class="tset">${reset}</span>
      ${undoAndNewPhoto()}
    </div>
    <p class="say${isSymmetryOn() ? ' on' : ''}" id="gap">${symmetrySummary()}</p>
    ${isSymmetryOn() ? LINE_HELP : ''}
    ${isSymmetryOn() || isSet() ? '' : straighten()}
    <div class="row">${textButton({ action: 'go', value: 'clean', label: 'Back', kind: 'next' })}${textButton({ action: 'go', value: 'size', label: 'Next: Size', kind: 'next' })}</div>`;
}

function symmetrySummary() {
  const { sideGap, sideGapPercent, shape, looksAsymmetric } = state;
  if (looksAsymmetric && !isSymmetryOn()) {
    return '<b>Symmetry is off.</b> This tool looks asymmetric, so both sides stay as they were traced. If they should match, choose a side or the average.';
  }
  let match = 'The two sides are quite different';
  if (sideGapPercent < 0.6) match = 'The two sides already match closely';
  else if (sideGapPercent < ASYMMETRIC_FROM) match = 'The two sides differ a little';
  if (shape) match += `, within about ${(sideGap * shape.scale).toFixed(1)} mm`;
  const advice = sideGapPercent < ASYMMETRIC_FROM ? '' : ' Check that the line runs down the middle.';
  return isSymmetryOn()
    ? `<b>Symmetry is on.</b> It stays on in every step and is in the file you save. ${match}.${advice}`
    : `<b>Symmetry is off.</b> ${match}.${advice} Choose a side or the average to turn it on.`;
}

// ---------- 4. size ----------

const SIZE_FIELDS = {
  length: { label: 'Max length', example: '185 mm' },
  width: { label: 'Max width', example: '56 mm' },
  thickness: { label: 'Thickness', example: '11 mm' },
};

function sizeStatus() {
  if (isSet()) return isSized() ? ['Done', 'ok'] : ['Needs a length', 'warn'];
  if (!state.shape) return ['Needs a length', 'warn'];
  if (widthMismatch()) return ['Check the width', 'warn'];
  if (missingSizes()) return [`Add ${missingSizes()}`, 'warn'];
  return ['Done', 'ok'];
}

function sizeHelp(field) {
  if (state[field].trim() && !measured(field)) return 'Type a size such as 185 mm or 7 1/4 in.';
  if (field === 'width') return 'At the widest point, with the tool open as far as it was in the photo.';
  if (field === 'thickness') {
    return 'At the thickest point, lying as in the photo. It sets the pocket depth, and on the photo sheet it corrects the size.';
  }
  return isOnPhotoSheet()
    ? 'Optional with the photo sheet. End to end, with a ruler or calipers, to correct the size.'
    : 'End to end, with a ruler or calipers. This sets the scale. Millimeters unless you type in.';
}

/** One row for each tool of a set. A length sizes the whole photo, so one is plenty. */
function setSizes() {
  const input = (field, i, value, example) =>
    `<input class="in${field === 'name' ? '' : ' mono'}" data-in="${field}" data-i="${i}" value="${escapeText(value)}" placeholder="${example}" maxlength="80" autocomplete="off" aria-label="${field === 'name' ? 'Name' : SIZE_FIELDS[field].label} of tool ${i + 1}">`;
  const rows = allTools().map(
    (tool, i) =>
      `<div class="set-row"><span class="mono">${i + 1}</span>${input('name', i, tool.name, `Tool ${i + 1}`)}${input('length', i, tool.length, 'Length')}${input('thickness', i, tool.thickness, 'Thickness')}<span class="small mono" id="traced${i}">${tracedSize(tool)}</span></div>`,
  );
  const help = isOnPhotoSheet()
    ? 'The sheet sets the sizes, and a length you measure corrects that tool. Thickness is how high the tool stands off the paper at its highest. It sets the pocket depth, and corrects the size too.'
    : 'Measure at least one tool end to end. That sizes the rest. Thickness, at the thickest point, is for the pocket depth.';
  return `<div class="set-sizes" id="sizeStep"><p class="small">${help}</p>${rows.join('')}</div>`;
}

const tracedSize = ({ shape }) => (shape ? `${shape.length} × ${shape.width} mm` : 'Needs a length');

function sizeScreen() {
  if (isSet()) {
    return card({
      title: 'Size',
      about: 'Name and measure each tool',
      status: sizeStatus(),
      body: `${setSizes()}
    <div id="sheetNote">${photoSheetNote()}</div>
    ${cameraHeightField()}
    ${referenceControls()}
    <div class="row">${textButton({ action: 'go', value: 'save', label: 'Next: Save', kind: 'next' })}</div>`,
    });
  }
  const fields = Object.entries(SIZE_FIELDS).map(
    ([field, { label, example }]) =>
      `<label class="field"><span class="lbl">${label}</span><input class="in mono" data-in="${field}" value="${escapeText(state[field])}" placeholder="${example}" inputmode="text" autocomplete="off"><span class="help" id="${field}Help">${sizeHelp(field)}</span></label>`,
  );
  return card({
    title: 'Size',
    about: 'Three measurements',
    status: sizeStatus(),
    body: `
    <div class="fields">
      <div class="measure" id="sizeStep"><div id="sketch">${measuringSketch()}</div><div class="three">${fields.join('')}</div></div>
      <div class="field"><span class="lbl">Outline</span><span class="readout mono" id="readout">${sizeReadout()}</span></div>
    </div>
    <div id="widthCheck" aria-live="polite">${widthCheck()}</div>
    <div id="sheetNote">${photoSheetNote()}</div>
    ${cameraHeightField()}
    ${referenceControls()}
    <div class="row">${textButton({ action: 'go', value: 'save', label: 'Next: Save', kind: 'next' })}</div>`,
  });
}

function referenceControls() {
  const { reference, photoSheet } = state;
  const isOpen = reference && !isOnPhotoSheet();
  const choice = (attributes, name, isPressed) =>
    `<button type="button" ${attributes} aria-pressed="${isPressed}">${name}</button>`;
  const choices = Object.entries(REFERENCES).map(([kind, { name }]) =>
    choice(`data-act="flat" data-v="${kind}"`, name, reference?.kind === kind),
  );
  if (photoSheet) choices.unshift(choice('data-act="useSheet"', 'Photo sheet', isOnPhotoSheet()));
  const matSize =
    reference?.kind === 'mat'
      ? `<div class="row">
        <label class="brush">Across <input class="mini mono" data-in="matWidth" value="${escapeText(reference.widthText)}" placeholder="5 in"></label>
        <label class="brush">Down <input class="mini mono" data-in="matHeight" value="${escapeText(reference.heightText)}" placeholder="8 in"></label>
      </div>`
      : '';
  return `<details class="more" ${isOpen ? 'open' : ''}><summary>${photoSheet ? 'Use another reference' : 'Photo taken at an angle?'}</summary><div class="pad2">
      <p class="small">Mark a flat rectangle under the tool, and the photo is squared up to it.</p>
      <div class="row"><span class="segc" role="group" aria-label="Reference">${choices.join('')}</span>${reference ? textButton({ action: 'flatOff', label: 'Remove' }) : ''}</div>
      ${matSize}
    </div></details>`;
}

/** Says the photo sheet was used, and how far to trust it. */
function photoSheetNote() {
  if (!state.photoSheet) {
    return '<p class="small">No photo sheet was found in this photo, so the length you type sets the size. If you used one, check that all four corner marks are sharp and in the picture.</p>';
  }
  if (!isOnPhotoSheet()) return '';
  const { tilt, partial, error } = state.photoSheet;
  let problem = '';
  if (error > 0.5) problem = "Its marks don't line up well, so the paper may be curled. ";
  else if (partial) problem = 'One mark was hidden, so check the length with a ruler. ';
  const tilted = tilt >= 1 ? `, with the camera tilted about ${tilt.toFixed(0)}°` : '';
  const html = `${problem}Squared up and sized from its marks${tilted}. ${heightNote()}`;
  return message(problem || isTooClose() ? 'warn' : 'ok', 'Photo sheet found', html);
}

/** A tool's edge is nearer the camera than the paper is, so it looks too big. Says what was done about that. */
function heightNote() {
  if (measured('length')) return 'The length you measured sets the size.';
  const height = cameraHeight();
  if (!height) {
    return 'A thick tool looks a little too big, more so from close up. To correct that, type its length, or its thickness and how high you held the camera.';
  }
  const close = isTooClose()
    ? `The camera was about ${Math.round(height / 10)} cm up, which is too close for a true size. From belly height, with the sheet on the floor, it comes out much better. `
    : '';
  const scale = scaleForHeight();
  if (!scale) return `${close}Add the thickness, and the size is corrected for it. A measured length sets it exactly.`;
  const which = isSet()
    ? `${escapeText(toolName(allTools()[state.chosen], state.chosen))} was made`
    : 'The outline was made';
  return `${close}${which} ${((1 - scale) * 100).toFixed(1)}% smaller, because a thick tool sits nearer the camera and looks too big. That's an estimate, so check the length with a ruler if the fit has to be close.`;
}

/** Only for a photo that doesn't name its lens. Otherwise the height is worked out from the sheet. */
function cameraHeightField() {
  if (!isOnPhotoSheet() || state.photoSheet.isLensKnown) return '';
  return `<label class="brush">How high was the camera? <input class="mini mono" data-in="cameraHeight" value="${escapeText(state.cameraHeight)}" placeholder="3 ft" autocomplete="off"></label>`;
}

/** The width is a second opinion on the length: do the two agree? */
function widthCheck() {
  const { shape } = state;
  const width = measured('width');
  if (!shape || !width) return '';
  if (shape.fitted) {
    const undoStretch = '<button type="button" class="lnk" data-act="fit">Undo the stretch</button>';
    return message('ok', 'Matches both sizes', `The outline was stretched across to your width. ${undoStretch}`);
  }
  if (!measured('length') && !usableReference()) {
    return message('', 'Scaled by the width', 'Add the length too. It sets the scale more exactly.');
  }
  const typed = `${oneDecimal(width)} mm`;
  if (!widthMismatch()) {
    return message('ok', 'Length and width agree', `The outline is ${shape.width} mm wide, and you measured ${typed}.`);
  }
  const advice = canStretchToWidth()
    ? "If they're right, the photo was probably taken at an angle. Mark a flat rectangle below, or stretch the outline to fit both."
    : "That's too far apart to be the camera.";
  const warning = message(
    'warn',
    "Length and width don't agree",
    `At this length the outline is ${shape.width} mm wide, but you measured ${typed}. Check both numbers, and that the tool was open as far as in the photo. ${advice}`,
  );
  if (!canStretchToWidth()) return warning;
  return `${warning}<div class="row spaced">${textButton({ action: 'fit', label: 'Stretch to match both' })}</div>`;
}

function sizeReadout() {
  if (!state.shape) return 'Waiting for a length';
  const { length, width, flat, fitted } = state.shape;
  const thickness = measured('thickness');
  const sizes = [length, width];
  if (thickness) sizes.push(oneDecimal(thickness));
  const lines = [`${sizes.join(' × ')} mm`];
  const addNote = (text) => lines.push(`<span class="small">${text}</span>`);
  if (fitted) addNote('Stretched across to match your width.');

  // With both a reference and a length, say how far off the photo was
  const typedLength = measured('length');
  const enlarged = flat && typedLength ? (flat / typedLength - 1) * 100 : 0;
  if (Math.abs(enlarged) >= 1) {
    const difference = `${Math.abs(enlarged).toFixed(0)}% ${enlarged > 0 ? 'bigger' : 'smaller'}`;
    if (Math.abs(enlarged) > 25) addNote(`Check the four corners. It looked ${difference} in the photo.`);
    else addNote(`It looked ${difference} in the photo, now corrected.`);
  }
  return lines.join('<br>');
}

/** The tool's own outline, showing where each of the three sizes is measured. */
function measuringSketch() {
  const shape = state.preview;
  if (!shape) return '';
  const height = 190;
  const scale = height / shape.length;
  const width = size(shape.points)[0] * scale;
  const points = shape.points.map(([x, y]) => [x * scale, y * scale]);
  const furthest = (measure) => points.reduce((best, point) => (measure(point) > measure(best) ? point : best));
  const left = furthest(([x]) => -x);
  const right = furthest(([x]) => x);
  const top = furthest(([, y]) => -y);
  const bottom = furthest(([, y]) => y);

  // What was typed, or else what the photo gives, with a question mark if nothing backs it up
  const label = (field, name, traced) => {
    if (measured(field)) return `${oneDecimal(measured(field))} mm`;
    return traced ? `${traced} mm${usableReference() ? '' : '?'}` : name;
  };
  const lengthLabel = label('length', 'Length', usableReference() && state.shape && shape.length);
  const widthLabel = label('width', 'Width', state.shape && shape.width);

  const upArrows = (x, y1, y2) =>
    `<path d="M${x} ${y1}V${y2}M${x - 4} ${y1 + 5}L${x} ${y1}l4 5M${x - 4} ${y2 - 5}L${x} ${y2}l4-5"/>`;
  const acrossArrows = (x1, x2, y) =>
    `<path d="M${x1} ${y}H${x2}M${x1 + 5} ${y - 4}L${x1} ${y}l5 4M${x2 - 5} ${y - 4}L${x2} ${y}l-5 4"/>`;
  const lengthX = -18;
  const widthY = height + 18;
  const sideX = width + 46;
  const sideHeight = 34;
  const viewWidth = (width + 160).toFixed(0);
  const viewHeight = height + 52;
  const sideView =
    `M${sideX} ${height}c0-14 6-${sideHeight * 0.75} 22-${sideHeight * 0.75}c4 0 5-${sideHeight * 0.25} 11-${sideHeight * 0.25}` +
    `s7 ${sideHeight * 0.25} 11 ${sideHeight * 0.25}c12 0 16 10 16 ${sideHeight * 0.75}z`;
  return `<svg class="sketch" viewBox="-44 -10 ${viewWidth} ${viewHeight}" style="aspect-ratio:${viewWidth}/${viewHeight}" role="img" aria-label="Where to measure the length, width and thickness">
    <path class="tool-line" d="${path(points.map((point) => point.map((value) => value.toFixed(1))))}"/>
    <g class="dim d-length">
      <path class="ext" d="M${top[0]} ${top[1]}H${lengthX - 5}M${bottom[0]} ${bottom[1]}H${lengthX - 5}"/>${upArrows(lengthX, 0, height)}
      <text transform="translate(${lengthX - 8} ${height / 2}) rotate(-90)">${lengthLabel}</text>
    </g>
    <g class="dim d-width">
      <path class="ext" d="M${left[0]} ${left[1]}V${widthY + 5}M${right[0]} ${right[1]}V${widthY + 5}"/>${acrossArrows(0, width, widthY)}
      <text x="${width / 2}" y="${widthY + 16}">${widthLabel}</text>
    </g>
    <g class="dim d-thickness">
      <path class="tool-line" d="${sideView}"/><path class="ext" d="M${sideX - 8} ${height}h76M${sideX + 33} ${height - sideHeight}v-4"/>${upArrows(sideX + 33, height - sideHeight, height)}
      <text x="${sideX + 30}" y="${height - sideHeight - 24}"><tspan>${label('thickness', 'Thickness')}</tspan><tspan x="${sideX + 30}" dy="13" class="side">from the side</tspan></text>
    </g></svg>`;
}

// ---------- 5. save and export ----------

function saveStatus() {
  if (state.savedId) return ['Saved', 'ok'];
  if (!isSized()) return ['Needs a length', 'idle'];
  return slug(savedName()) ? ['Ready', 'ok'] : ['Needs a name', 'warn'];
}

const nameField = () =>
  isSet()
    ? `<label class="field"><span class="lbl">Set name</span><input class="in" data-in="setName" value="${escapeText(state.setName)}" placeholder="Wera screwdrivers" maxlength="80" autocomplete="off"><span class="help">This names the files. All ${state.tools.length} tools go in one, each where it lay.</span></label>`
    : `<label class="field"><span class="lbl">Tool name</span><input class="in" data-in="name" value="${escapeText(state.name)}" placeholder="Knipex 08 22 185" maxlength="80" autocomplete="off"><span class="help">Brand and part number. This names the files.</span></label>`;

const saveScreen = () =>
  card({
    title: 'Save and export',
    about: 'Name it, then choose what to do with it',
    status: saveStatus(),
    body: `
    <div class="fields" id="saveStep">
      ${nameField()}
      <label class="field"><span class="lbl">Home</span><input class="in" data-in="home" value="${escapeText(state.home)}" placeholder="Drawer 2, bin 4" maxlength="80" autocomplete="off"><span class="help">Where it lives. Leave it empty if it has no place yet.</span></label>
    </div>
    <div id="saveBox">${saveChoices()}</div>`,
  });

/** One thing to do with the outline. */
const saveChoice = (title, about, buttons) =>
  `<div class="way"><div><b>${title}</b><span class="small">${about}</span></div><div class="row">${buttons}</div></div>`;

function repoMessage(isReady) {
  const { repoProblem, savedId, connection } = state;
  const problem = repoProblem ? message('bad', 'Not saved', escapeText(repoProblem.text)) : '';
  if (savedId) {
    const url = `https://github.com/${escapeText(connection.repo)}/tree/HEAD/traces/${savedId}`;
    const link = `<a href="${url}" target="_blank" rel="noopener">traces/${savedId}</a>`;
    return problem + message('ok', 'Saved to your repo', link);
  }
  if (isReady && isAlreadyInRepo()) {
    const text = 'Saving replaces its outline. GitHub keeps the earlier one.';
    return problem + message('warn', 'You already have this tool', text);
  }
  return problem;
}

function repoButton(isReady) {
  if (!state.connection) return textButton({ action: 'connect', label: 'Connect my repo' });
  if (state.savedId) return textButton({ action: 'new', label: 'Trace another' });
  let label = isReady && isAlreadyInRepo() ? 'Replace' : 'Save';
  if (state.isBusy) label = 'Saving';
  return textButton({ action: 'save', label, kind: 'pri', isDisabled: !isReady || state.isBusy });
}

function saveChoices() {
  const hasName = slug(savedName()) !== '';
  const isReady = isSized() && hasName;
  const button = (action, label) => textButton({ action, label, isDisabled: !isReady });
  const binAbout = GRID_CTRL
    ? `Opens ${isSet() ? 'these tools' : 'this tool'} in Grid Ctrl. Choose the box there, and it gives you the file to print. The tool file is a copy to keep.`
    : 'This file is made for the bin maker. It carries the outline, name, sizes and thickness.';
  const shareAbout = isSized()
    ? `Opens ${isSet() ? 'the set in Tool Profiles, where you choose one tool' : 'this tool in Tool Profiles'}. What you share there is public, under CC BY-SA 4.0, and needs a free GitHub account. Your photo and where you keep it aren't sent.`
    : 'Set the size first. The public library only takes tools at their true size.';
  return `${repoMessage(isReady)}
    <div class="ways">
    ${saveChoice('Keep it in my repo', 'Your own private library of tools.', repoButton(isReady))}
    ${saveChoice('Make a Gridfinity bin', binAbout, (GRID_CTRL ? textButton({ action: 'bin', label: 'Make a bin', kind: 'pri', isDisabled: !isReady }) : '') + button('json', 'Save tool file'))}
    ${saveChoice('Use it in other software', 'A true-size outline for CAD, a laser or a cutter.', button('svg', 'SVG') + button('dxf', 'DXF'))}
    ${saveChoice('Share with the community', shareAbout, button('share', 'Share'))}
    </div>${isSized() && !hasName ? `<p class="small">Name the ${isSet() ? 'set' : 'tool'} to turn these on.</p>` : ''}`;
}

/** The size as a line of text, for the SVG's description. */
export function sizeInWords() {
  const { length, width, thickness, tools } = currentRecord();
  if (tools) return `${tools.length} tools, ${length} x ${width} mm together. No clearance added.`;
  return `${length} x ${width} mm${thickness ? `, ${thickness} mm thick` : ''}. No clearance added.`;
}

export const traceScreen = () => outlineScreen() + (state.outline ? sizeScreen() + saveScreen() : '');

/** The parts that follow from what's typed: element id to HTML. Redrawing only these leaves the fields and focus alone. */
export function livePieces() {
  if (isSet()) {
    const sizes = allTools().map((tool, i) => [`traced${i}`, tracedSize(tool)]);
    const pieces = {
      ...Object.fromEntries(sizes),
      toolTabs: toolTabs(),
      sheetNote: photoSheetNote(),
      saveBox: saveChoices(),
    };
    return { pieces, statuses: [sizeStatus(), saveStatus()] };
  }
  const pieces = {
    toolTabs: '',
    lengthHelp: sizeHelp('length'),
    widthHelp: sizeHelp('width'),
    thicknessHelp: sizeHelp('thickness'),
    sketch: measuringSketch(),
    widthCheck: widthCheck(),
    sheetNote: photoSheetNote(),
    readout: sizeReadout(),
    saveBox: saveChoices(),
  };
  if (state.mode === 'sym' && state.symmetry) pieces.gap = symmetrySummary();
  return { pieces, statuses: [sizeStatus(), saveStatus()] };
}

// ---------- the repo ----------

export function connectScreen() {
  const { connectMessage, isBusy, photo } = state;
  return card({
    number: 1,
    title: 'Connect',
    about: 'Your private repo',
    status: ['Not connected', 'idle'],
    body: `
    <form class="fields" id="connectForm" autocomplete="off">
      <label class="field"><span class="lbl">Repo</span><input class="in mono" name="repo" placeholder="you/tool-record" value="${escapeText(connectMessage?.repo ?? '')}" required><span class="help">As owner/name. The one you use with Tool Ctrl works: traces get their own folder.</span></label>
      <label class="field"><span class="lbl">Token</span><input class="in" name="token" type="password" required><span class="help">A fine-grained token for that repo, with Contents read and write.</span></label>
    </form>
    ${connectMessage?.title ? message('bad', connectMessage.title, escapeText(connectMessage.text)) : ''}
    <div class="row"><button type="submit" form="connectForm" class="key go" ${isBusy ? 'disabled' : ''}>${isBusy ? 'Checking' : 'Connect'}</button>${textButton({ action: 'connectCancel', label: 'Cancel' })}<span class="sp"></span><a class="guidelink" href="https://woodwerd.github.io/github.html">Making the repo and token</a></div>
    <p class="small">The token stays on this device. Disconnect deletes it.${photo ? ' Your trace is still here when you come back.' : ''}</p>`,
  });
}

export function libraryScreen() {
  const { connection, traces, isReadingRepo, showOnlyHomeless, repoProblem, photo } = state;
  const number = photo ? null : 2;
  if (!connection) {
    if (photo) return '';
    return card({
      number,
      title: 'Your traces',
      about: 'Kept in your own GitHub repo',
      status: ['Not connected', 'idle'],
      body: `<div class="row">${textButton({ action: 'connect', label: 'Connect my repo' })}<span class="small">You can trace and download without one.</span></div>`,
    });
  }

  const homeless = traces.filter(({ record }) => record && !record.home);
  const shown = showOnlyHomeless ? homeless : traces;
  const filter = `<div class="row"><span class="segc" role="group" aria-label="Show">
      <button type="button" data-act="filter" data-v="all" aria-pressed="${!showOnlyHomeless}">All</button>
      <button type="button" data-act="filter" data-v="none" aria-pressed="${showOnlyHomeless}">No home yet <span class="mono">${homeless.length}</span></button>
    </span></div>`;
  let empty = traces.length ? 'Every tool has a home.' : 'No traces yet. The first one you save shows here.';
  if (isReadingRepo) empty = 'Reading your repo';
  const count = `${traces.length} ${traces.length === 1 ? 'tool' : 'tools'}`;
  return card({
    number,
    title: 'Your traces',
    about: `<span class="mono">${escapeText(connection.repo)}</span>`,
    status: [isReadingRepo ? 'Reading' : count, 'idle'],
    body: `
    ${repoProblem && !photo ? message('bad', "Can't read your repo", escapeText(repoProblem.text)) : ''}
    ${traces.length ? filter : ''}
    ${shown.length ? `<div class="tools">${shown.map(toolCard).join('')}</div>` : `<div class="empty">${empty}</div>`}`,
  });
}

function toolCard({ id, record }) {
  const link = `href="https://github.com/${escapeText(state.connection.repo)}/tree/HEAD/traces/${id}" target="_blank" rel="noopener"`;
  if (!record) return `<a class="tool" ${link}><b>${id}</b></a>`;
  // The file could have been edited by hand, so its values are read as numbers or escaped
  const paths = pathsOf(record);
  const { left, top, width, height } = sizeOfAll(paths);
  const sizes = [record.length, record.width, record.thickness].map(Number).filter(Boolean);
  const about = record.tools ? `${paths.length} tools` : `${sizes.join(' × ')} mm`;
  const binLink = `<a class="small" href="${GRID_CTRL}#${id}" target="_blank" rel="noopener">Make a bin</a>`;
  return `<div class="tool"><a ${link}><svg viewBox="${left - 1} ${top - 1} ${width + 2} ${height + 2}" aria-hidden="true"><path d="${escapeText(paths.map(path).join(''))}"/></svg><b>${escapeText(record.name)}</b><span class="small mono">${about}</span><span class="small">${record.home ? escapeText(record.home) : 'No home yet'}</span></a>${GRID_CTRL ? binLink : ''}</div>`;
}
