// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Trace Ctrl's page: opens photos, runs the tracer, answers every button and field, and saves.
// state.js holds what the page knows, screens.js turns it into HTML and stage.js handles the photo itself.

import { dxf, escapeText, pathsOf, readLength, recordText, repoError, shareable, slug, svg } from './core.js';
import { repoClient, tracesFromTree } from './github.js';
import { focalLength35 } from './lens.js';
import { draw, listenToStage } from './stage.js';
import {
  GRID_CTRL,
  MOST_TILT,
  REFERENCES,
  TOOL_PROFILES,
  connectScreen,
  libraryScreen,
  livePieces,
  photoScreen,
  progressNow,
  shadowInWords,
  sizeInWords,
  stepBar,
  traceScreen,
} from './screens.js';
import {
  addTraces,
  allTools,
  chooseTool,
  currentRecord,
  isSet,
  judgeSymmetry,
  photoSheetReference,
  placeCenterline,
  rememberForUndo,
  savedName,
  settleShape,
  straightenToTool,
  removeTool,
  retrace,
  startNewPhoto,
  state,
  turnPhoto,
  turnSheetUpright,
  undo,
  updateOutline,
  updateCameraHeight,
  updateReference,
  updateShape,
} from './state.js';
import * as store from './store.js';
import { cropArea, photoAsShown } from './view.js';

const byId = (id) => document.getElementById(id);
const inputFor = (field) => document.querySelector(`[data-in="${field}"]`);

// ---------- showing it ----------

function render() {
  const { connection, repoProblem, photo, isConnecting } = state;
  let led = ['on-ok', connection?.repo];
  if (!connection) led = ['', 'Not connected'];
  else if (repoProblem) led = ['on-fault', 'Repo problem'];
  byId('leds').innerHTML = `<span class="led ${led[0]}"><i></i><span>${escapeText(led[1])}</span></span>`;
  document.querySelector('[data-act="disconnect"]').hidden = !connection;

  if (isConnecting) {
    byId('app').innerHTML = connectScreen();
    return;
  }
  byId('app').innerHTML = (photo ? traceScreen() : photoScreen()) + libraryScreen();
  if (photo) draw();
}

/** Brings the page up to date without rebuilding the fields, so typing isn't interrupted. */
function renderAroundFields() {
  const { pieces, statuses } = livePieces();
  for (const [id, html] of Object.entries(pieces)) {
    const element = byId(id);
    if (element) element.innerHTML = html;
  }
  const steps = byId('steps');
  if (steps) steps.outerHTML = stepBar();
  const [, ...badges] = document.querySelectorAll('.tier-s'); // the first is the outline's
  statuses.forEach(([text, kind], i) => {
    if (!badges[i]) return;
    badges[i].textContent = text;
    badges[i].className = `tier-s ${kind}`;
  });
}

// ---------- the tracer ----------

let tracer = null;
let traceNumber = 0; // so an answer about an earlier photo is ignored
let placeOfTraces = 'all';

function askTracer(question) {
  if (!tracer) {
    tracer = new Worker('worker.js', { type: 'module' });
    tracer.onmessage = ({ data }) => hearFromTracer(data);
    tracer.onerror = () => {
      state.progress = null;
      state.traceError = "The tracer couldn't start in this browser. Update it, or try Chrome, Edge or Safari.";
      render();
    };
  }
  state.progress = { step: 'start' };
  state.traceError = null;
  traceNumber++;
  tracer.postMessage({ id: traceNumber, bitmap: state.photo.bitmap, ...question });
  render();
}

/** Looks for the photo sheet, which says which way up the photo goes. */
const lookForSheet = () => askTracer({ find: 'sheet', focalLength: state.photo.focalLength });

/**
 * Traces the whole photo, or the one tool in the area given. `place` is which tools the new ones take the place of:
 * 'all', the 'chosen' one, or 'none' to add to them.
 */
function trace(area = null, place = 'all') {
  placeOfTraces = state.tools.length ? place : 'all';
  Object.assign(state, { mode: 'look', step: 'clean', savedId: null, isTraced: true });
  if (placeOfTraces !== 'none') state.runsPastSheet = false;
  askTracer({ find: 'tools', area, crop: cropArea(), sheet: state.photoSheet });
}

/** The shadow control's next question for the tracer, which gets one at a time, and whether it's busy with the last. */
let nextEdge = null;
let isEdgeAsked = false;
let isSliding = false;

/** Has the chosen tool gone over again with its shadow setting. isQuick is for while the slider moves. */
function askForEdge(isQuick) {
  nextEdge = { id: 'edge', find: 'edge', key: state.key, shadow: state.shadow, isQuick };
  sendEdge();
}

function sendEdge() {
  if (isEdgeAsked || !nextEdge) return;
  isEdgeAsked = true;
  tracer.postMessage(nextEdge);
  nextEdge = null;
}

function hearAboutEdge(answer) {
  isEdgeAsked = false;
  sendEdge();
  if (answer.error) {
    console.warn(answer.error); // the outline stays as it was
    return;
  }
  // While the slider moves, the outline follows a little behind. After that only the last answer counts, unless it's undone
  const isCurrent = allTools().some(({ key, shadow }) => key === answer.key && shadow === answer.shadow);
  if (!isCurrent && !isSliding) return;
  retrace(answer);
  if (answer.isQuick || isSliding) {
    draw();
  } else if (document.activeElement?.id === 'shadowBar') {
    render();
    byId('shadowBar')?.focus({ preventScroll: true });
  } else {
    renderInBackground();
    draw();
  }
}

function setShadow(shadow, { isQuick = false } = {}) {
  state.shadow = Math.min(1, Math.max(-1, Number(shadow.toFixed(2))));
  state.isEdited = true;
  askForEdge(isQuick);
}

function hearFromTracer(answer) {
  if (answer.id === 'edge') {
    hearAboutEdge(answer);
    return;
  }
  if (answer.id && answer.id !== traceNumber) return;
  if (answer.step) {
    if (!state.progress) return;
    state.progress = answer;
    const [text, percent] = progressNow();
    if (byId('step')) byId('step').textContent = text;
    if (byId('bar')) byId('bar').style.width = `${percent}%`;
    return;
  }

  state.progress = null;
  state.runsPastSheet ||= Boolean(answer.runsPastSheet);
  if (answer.sheet !== undefined) {
    if (answer.sheet) {
      state.photoSheet = answer.sheet;
      state.reference = photoSheetReference();
      turnSheetUpright();
    }
  } else if (answer.nothingFound) {
    state.traceError = 'No tool stood out. Drag a box around it, or take the photo again on a plain surface.';
    state.mode = placeOfTraces === 'none' ? 'more' : 'pick';
  } else if (answer.error) {
    state.traceError = answer.error;
  } else {
    addTraces(answer.tools, placeOfTraces);
  }
  render();
}

// ---------- the photo ----------

/** Photos are redrawn no larger than this. Redrawing also leaves location and camera details behind. */
const LONGEST_SIDE = 3000;

async function openPhoto(file) {
  if (!file || state.progress || state.isBusy) return;
  let original;
  try {
    original = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const isHeic = /hei[cf]/i.test(file.name + file.type);
    state.traceError = isHeic
      ? "This browser can't open HEIC photos. Use Safari, or save the photo as JPEG first."
      : "That file couldn't be opened as a photo.";
    render();
    return;
  }

  const scale = Math.min(1, LONGEST_SIDE / Math.max(original.width, original.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(original.width * scale);
  canvas.height = Math.round(original.height * scale);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(original, 0, 0, canvas.width, canvas.height);
  original.close();
  startNewPhoto({ canvas, bitmap: await createImageBitmap(canvas), focalLength: await focalLength35(file) });
  lookForSheet();
}

// ---------- the repo ----------

async function connect(form) {
  const repo = String(form.get('repo') || '').trim();
  const token = String(form.get('token') || '').trim();
  const refuse = (title, text) => {
    state.connectMessage = { repo, title, text };
    state.isBusy = false;
    render();
  };

  const nameProblem = repoError(repo);
  if (nameProblem) {
    refuse('Check the repo name', nameProblem);
    return;
  }
  state.isBusy = true;
  state.connectMessage = { repo };
  render();

  const found = await repoClient(repo, token).check();
  if (found.error) {
    refuse("Can't connect", found.error.text);
  } else if (!found.isPrivate) {
    refuse(
      'This repo is public',
      `Anyone could see your tools. Make ${repo} private on GitHub (Settings, General, Danger Zone), then connect again.`,
    );
  } else if (!found.canWrite) {
    refuse("The token can't save", `Give the token Contents read and write for ${repo}.`);
  } else {
    state.connection = { repo: found.name, token };
    state.client = repoClient(found.name, token);
    store.setConnection(state.connection);
    Object.assign(state, { isBusy: false, isConnecting: false, connectMessage: null, repoProblem: null });
    await readLibrary();
  }
}

/** Lists the tools in the repo, fetching only the ones that are new or changed. */
async function readLibrary() {
  const { client } = state;
  if (!client) return;
  state.isReadingRepo = true;
  render();
  const { tree, error } = await client.tree();
  if (client !== state.client) return; // disconnected meanwhile
  state.repoProblem = error ?? null;
  if (!error) {
    const known = new Map(state.traces.map((trace) => [trace.id, trace]));
    const isUnchanged = (trace) => known.get(trace.id)?.files['trace.json'] === trace.files['trace.json'];
    const traces = tracesFromTree(tree).map((trace) => (isUnchanged(trace) ? known.get(trace.id) : trace));
    const unread = traces.filter((trace) => !trace.record);
    await Promise.all(
      unread.map(async (trace) => {
        const { json } = await client.json(`traces/${trace.id}/trace.json`);
        if (Array.isArray(json?.outline) || Array.isArray(json?.tools)) trace.record = json;
      }),
    );
    if (client !== state.client) return;
    state.traces = traces;
  }
  state.isReadingRepo = false;
  if (!state.isBusy) renderInBackground();
}

/** Shows a change that nobody clicked for, without taking a field away from someone typing in it. */
function renderInBackground() {
  const isTyping = document.activeElement?.matches('input');
  if (state.photo && isTyping) renderAroundFields();
  else render();
}

/** Starts using a connection, or none. */
function useConnection(connection) {
  Object.assign(state, {
    connection,
    client: connection && repoClient(connection.repo, connection.token),
    traces: [],
    isReadingRepo: false,
    repoProblem: null,
    savedId: null,
  });
}

async function save() {
  const record = currentRecord();
  const isReplacing = state.traces.some(({ id }) => id === record.id);
  state.isBusy = true;
  state.repoProblem = null;
  renderAroundFields();

  const toBytes = (text) => new TextEncoder().encode(text);
  const photo = await new Promise((resolve) => {
    photoAsShown().toBlob(resolve, 'image/jpeg', 0.85);
  });
  const files = {
    'trace.json': toBytes(recordText(record)),
    'outline.svg': toBytes(svg(pathsOf(record), record.name, sizeInWords())),
    'outline.dxf': toBytes(dxf(pathsOf(record))),
    'photo.jpg': new Uint8Array(await photo.arrayBuffer()),
  };
  const { error } = await state.client.save(
    record.id,
    files,
    `${isReplacing ? 'Replace' : 'Add'} trace: ${record.name}`,
  );
  state.isBusy = false;
  state.repoProblem = error ?? null;
  state.savedId = error ? null : record.id;
  render();
  if (!error) await readLibrary();
}

function download(name, content, type) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

// ---------- buttons ----------

function goToStep(step) {
  if (step !== 'photo' && !state.isTraced) {
    trace();
    return;
  }
  // Everything before it counts as looked at, except symmetry, which has to have been opened
  const order = ['photo', 'clean', 'sym', 'size', 'save'];
  for (const earlier of order.slice(0, order.indexOf(step))) {
    if (earlier !== 'sym' || state.step === 'sym') state.visited[earlier] = true;
  }
  state.step = step;
  state.mode = { photo: 'photo', sym: 'sym' }[step] ?? 'look';
  if (step === 'sym') judgeSymmetry();
  updateOutline();
  straightenToTool();
  render();

  const target = { size: ['length', 'sizeStep'], save: [isSet() ? 'setName' : 'name', 'saveStep'] }[step];
  if (target) {
    const [field, section] = target;
    inputFor(field).focus({ preventScroll: true });
    byId(section).scrollIntoView({ block: 'center' });
  } else {
    byId('steps').scrollIntoView({ block: 'nearest' });
  }
}

function setSymmetry(keep) {
  rememberForUndo();
  state.symmetry = { ...state.symmetry, keep };
  state.isEdited = true;
  updateOutline();
  render();
}

/** Starts marking a flat rectangle, from the last corners marked or from a middle-sized one. */
function markReference(kind) {
  const { w, h } = REFERENCES[kind];
  const { width, height } = state.photo.canvas;
  const isLandscape = kind !== 'mat' && width > height;
  const hasMarkedCorners = state.reference && state.reference.kind !== 'sheet';
  const inset = 0.2;
  const middle = [
    [width * inset, height * inset],
    [width * (1 - inset), height * inset],
    [width * (1 - inset), height * (1 - inset)],
    [width * inset, height * (1 - inset)],
  ];
  state.reference = {
    kind,
    widthText: '',
    heightText: '',
    w: isLandscape ? h : w,
    h: isLandscape ? w : h,
    corners: hasMarkedCorners ? state.reference.corners : middle,
  };
  state.mode = 'corners';
  state.step = 'size';
  updateReference();
  render();
  byId('view').scrollIntoView({ block: 'center' });
}

function changeReference(reference) {
  state.reference = reference;
  if (state.mode === 'corners') state.mode = 'look';
  updateReference();
  render();
}

/** Keeps only part of the photo, or all of it again. What was traced may not be in it, so it has to be traced again. */
function cropPhoto(corners) {
  Object.assign(state, { crop: corners, mode: 'photo', isTraced: false });
  render();
}

const fileName = (extension) => `${slug(savedName()) || 'outline'}.${extension}`;
const saveToolFile = () => download(fileName('trace.json'), recordText(currentRecord()), 'application/json');

/** What each button does, by its data-act. Each one gets the button's data-v. */
const actions = {
  mode(mode) {
    state.mode = mode;
    state.step = 'clean';
    render();
  },
  go: goToStep,
  turn(degrees) {
    turnPhoto({ turn: state.turn + Number(degrees) });
    render();
  },
  tilt(degrees) {
    state.isTiltSet = true;
    turnPhoto({ tilt: Math.min(MOST_TILT, Math.max(-MOST_TILT, state.tilt + Number(degrees))) });
    render();
  },
  shadow(step) {
    rememberForUndo();
    setShadow(state.shadow + Number(step));
    render();
  },
  autoShadow() {
    rememberForUndo();
    setShadow(0);
    render();
  },
  autoTilt() {
    Object.assign(state, { isTiltSet: false, tilt: 0 });
    turnPhoto({}); // sizes the tool along itself again, which says how far it leans
    straightenToTool();
    render();
  },
  crop() {
    state.mode = state.mode === 'crop' ? 'photo' : 'crop';
    render();
  },
  uncrop: () => cropPhoto(null),
  tool(index) {
    chooseTool(Number(index));
    if (state.mode === 'sym') judgeSymmetry();
    updateOutline();
    render();
  },
  remove() {
    removeTool();
    render();
  },
  undo() {
    undo();
    if (state.mode === 'sym') judgeSymmetry();
    updateOutline();
    render();
  },
  new() {
    startNewPhoto(null);
    state.repoProblem = null;
    traceNumber++; // stop listening for the last photo
    render();
    window.scrollTo(0, 0);
  },

  keep: (side) => setSymmetry(side === 'off' ? null : Number(side)),
  symOff: () => setSymmetry(null),
  axis() {
    rememberForUndo();
    placeCenterline();
    updateOutline();
    render();
  },

  detail(detail) {
    state.detail = detail;
    updateShape();
    render();
  },
  fit() {
    state.stretchToWidth = !state.stretchToWidth;
    updateShape();
    renderAroundFields();
  },
  flat: markReference,
  flatOff: () => changeReference(null),
  useSheet: () => changeReference(photoSheetReference()),

  save,
  bin() {
    if (store.sendToGridCtrl(recordText(currentRecord()))) window.open(`${GRID_CTRL}#inbox`, '_blank', 'noopener');
    else saveToolFile();
  },
  share() {
    const text = recordText(shareable(currentRecord()));
    if (store.sendToToolProfiles(text)) window.open(`${TOOL_PROFILES}#inbox`, '_blank', 'noopener');
    else download(fileName('trace.json'), text, 'application/json');
  },
  json: saveToolFile,
  svg: () => download(fileName('svg'), svg(pathsOf(currentRecord()), savedName(), sizeInWords()), 'image/svg+xml'),
  dxf: () => download(fileName('dxf'), dxf(pathsOf(currentRecord())), 'application/dxf'),

  connect() {
    state.isConnecting = true;
    render();
  },
  connectCancel() {
    state.isConnecting = false;
    state.connectMessage = null;
    render();
  },
  disconnect() {
    store.forgetConnection();
    useConnection(null);
    render();
  },
  filter(which) {
    state.showOnlyHomeless = which === 'none';
    render();
  },
};

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-act]');
  if (button && !button.disabled) actions[button.dataset.act]?.(button.dataset.v);
});

// ---------- fields ----------

let settling = 0;

/** Fits the path to a new size once the typing stops. */
function settleSoon() {
  clearTimeout(settling);
  settling = setTimeout(() => {
    if (!state.outline) return;
    settleShape();
    renderAroundFields();
    draw();
  }, 300);
}

/** index is which tool in a set the field is about, if it's one of theirs. */
function typed(field, value, index) {
  if (index !== undefined && Number(index) !== state.chosen) {
    chooseTool(Number(index));
    draw();
  }
  switch (field) {
    case 'brush':
      state.brushSize = Number(value);
      return;
    case 'tilt':
      Object.assign(state, { tilt: Number(value), isTiltSet: true });
      byId('tilt').textContent = `${value}°`;
      draw({ hasGrid: true });
      return;
    case 'shadow':
      if (!isSliding) rememberForUndo();
      isSliding = true;
      setShadow(Number(value), { isQuick: true });
      byId('shadow').textContent = shadowInWords(Math.round(state.shadow * 100));
      return;
    case 'name':
    case 'setName':
    case 'home':
      state[field] = value;
      state.savedId = null;
      state.step = index === undefined ? 'save' : 'size';
      break;
    case 'length':
    case 'width':
    case 'thickness':
      state[field] = value;
      if (field === 'width') state.stretchToWidth = false;
      state.step = 'size';
      updateShape({ isQuick: true });
      settleSoon();
      break;
    case 'cameraHeight':
      state.cameraHeight = value;
      updateCameraHeight();
      break;
    case 'matWidth':
      Object.assign(state.reference, { widthText: value, w: readLength(value) ?? 0 });
      updateReference();
      break;
    case 'matHeight':
      Object.assign(state.reference, { heightText: value, h: readLength(value) ?? 0 });
      updateReference();
      break;
    default:
      return;
  }
  renderAroundFields();
}

document.addEventListener('input', (event) =>
  typed(event.target.dataset.in, event.target.value, event.target.dataset.i),
);
document.addEventListener('change', (event) => {
  if (event.target.dataset.in === 'photo') openPhoto(event.target.files[0]);
  if (event.target.dataset.in === 'shadow') {
    isSliding = false;
    setShadow(Number(event.target.value));
  }
  if (event.target.dataset.in === 'tilt') {
    turnPhoto({}); // once it's let go
    render();
    byId('tiltBar').focus({ preventScroll: true });
  }
});
// While someone is looking for a photo, the page may be drawn again with a new button. The old one still gets the photo
document.addEventListener('click', ({ target }) => {
  if (target.dataset?.in !== 'photo') return;
  target.addEventListener('change', () => {
    if (!target.isConnected) openPhoto(target.files[0]);
  });
});
document.addEventListener('submit', (event) => {
  if (event.target.id !== 'connectForm') return;
  event.preventDefault();
  connect(new FormData(event.target));
});

// ---------- dropping and pasting a photo ----------

document.addEventListener('dragover', (event) => {
  event.preventDefault();
  byId('dropZone')?.classList.add('over');
});
document.addEventListener('dragleave', () => byId('dropZone')?.classList.remove('over'));
document.addEventListener('drop', (event) => {
  event.preventDefault();
  openPhoto(event.dataTransfer.files[0]);
});
document.addEventListener('paste', (event) => openPhoto(event.clipboardData.files[0]));

// Connecting or disconnecting in another tab, or in Grid Ctrl, counts here too
store.onConnectionChange((connection) => {
  useConnection(connection);
  if (connection) Object.assign(state, { isConnecting: false, connectMessage: null });
  renderInBackground();
  readLibrary();
});

// ---------- start ----------

listenToStage({
  onPick: (area) => trace(area, state.mode === 'more' ? 'none' : 'chosen'),
  onCrop: cropPhoto,
  onChoose: actions.tool,
  onChange: render,
});
if (state.connection) state.client = repoClient(state.connection.repo, state.connection.token);
render();
readLibrary();
