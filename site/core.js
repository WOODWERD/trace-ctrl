// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Trace Ctrl's rules, in one place to import from. Nothing in these modules touches the page, the network or storage,
// so they can be tested on their own (npm test).

export { readLength, repoError, slug } from './text.js';
export { GRID, dab, outline } from './mask.js';
export { area, box, hull, simplify, smooth, squareUp, warp } from './geometry.js';
export { bridge } from './bridge.js';
export { tidy } from './tidy.js';
export { findAxis, mirror } from './symmetry.js';
export { flatten } from './arcs.js';
export { PATH_TOLERANCE, fitPath } from './fit.js';
export { canFit, finish, size, sizeOfAll } from './shape.js';
export {
  FORMAT,
  VERSION,
  dxf,
  escapeText,
  path,
  pathsOf,
  record,
  recordText,
  setRecord,
  shareable,
  svg,
} from './files.js';
