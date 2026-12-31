// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The files a trace is saved as: trace.json, outline.svg and outline.dxf.

import { circleOf, flatten } from './arcs.js';
import { sizeOfAll } from './shape.js';
import { slug } from './text.js';

export const VERSION = 'x0.0.10';

/** The version of trace.json's layout. Grid Ctrl reads these files, so a change here needs one there. */
export const FORMAT = 1;

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeText = (text) => String(text).replace(/[&<>"]/g, (character) => ESCAPES[character]);

/** An outline as an SVG path. Each node is [x, y] or [x, y, bulge], see arcs.js. */
export function path(nodes) {
  const steps = nodes.map((node, i) => {
    const next = nodes[(i + 1) % nodes.length];
    const circle = circleOf(node, next, node[2]);
    if (circle) {
      const radius = Number(circle.radius.toFixed(3));
      return `A${radius} ${radius} 0 0 ${circle.sweep > 0 ? 1 : 0} ${next[0]} ${next[1]}`;
    }
    return i < nodes.length - 1 ? `L${next[0]} ${next[1]}` : ''; // the Z draws the last line
  });
  return `M${nodes[0][0]} ${nodes[0][1]}${steps.join('')}Z`;
}

/** A true-size SVG, in mm, of one outline or more. */
export function svg(paths, name = '', note = '') {
  const { width, height } = sizeOfAll(paths);
  const description = note ? `<desc>${escapeText(note)}</desc>` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">` +
    `<title>${escapeText(name)}</title>${description}` +
    paths.map((nodes) => `<path d="${path(nodes)}" fill="none" stroke="#000" stroke-width="0.1"/>`).join('') +
    '</svg>\n'
  );
}

/** A DXF (R12, which everything reads) with a closed polyline for each outline, arcs and all. DXF is pairs of lines: a code, then its value. */
export function dxf(paths) {
  const { height } = sizeOfAll(paths);
  const pairs = [
    [0, 'SECTION'],
    [2, 'HEADER'],
    [9, '$ACADVER'],
    [1, 'AC1009'],
    [9, '$INSUNITS'],
    [70, 4], // millimeters
    [0, 'ENDSEC'],
    [0, 'SECTION'],
    [2, 'ENTITIES'],
  ];
  for (const nodes of paths) {
    pairs.push([0, 'POLYLINE'], [8, 'OUTLINE']); // the layer
    pairs.push([66, 1], [70, 1], [10, 0], [20, 0], [30, 0]); // vertices follow, and it's closed
    for (const [x, y, bulge = 0] of nodes) {
      const yUp = Number((height - y).toFixed(3));
      pairs.push([0, 'VERTEX'], [8, 'OUTLINE'], [10, x], [20, yUp], [30, 0]);
      if (bulge) pairs.push([42, -bulge]); // the other way round, as y is
    }
    pairs.push([0, 'SEQEND'], [8, 'OUTLINE']);
  }
  pairs.push([0, 'ENDSEC'], [0, 'EOF']);
  return `${pairs.flat().join('\n')}\n`;
}

/**
 * What trace.json holds. All sizes are in mm, and the outline is the tool itself with no clearance added.
 * path is the outline as drawn, in lines and arcs, and outline is the same as plain points, for anything simpler.
 */
export function record({ name, home = '', shape, thickness = null, scale, squared, edited, date = new Date() }) {
  return {
    format: FORMAT,
    id: slug(name),
    name: name.trim(),
    home: home.trim(),
    units: 'mm',
    length: shape.length,
    width: shape.width,
    thickness,
    scale,
    stretched: Boolean(shape.fitted),
    squared: Boolean(squared),
    edited: Boolean(edited),
    clearance: 0,
    traced: date.toISOString(),
    madeBy: `Trace Ctrl ${VERSION}`,
    path: shape.path,
    outline: shape.points,
  };
}

const round = (value, digits) => Number(value.toFixed(digits));

/**
 * What trace.json holds for a set: several tools from one photo, each where it lay. In place of one outline there's a
 * list of tools, whose outlines share one origin. tools is a list of { name, thickness, shape }, and setScale is the
 * scale of the spaces between them.
 */
export function setRecord({ name, home = '', tools, setScale, scale, squared, edited, date = new Date() }) {
  const laid = tools.map(({ shape }) => shape.asItLay(setScale));
  const { left, top, width, height } = sizeOfAll(laid);
  return {
    format: FORMAT,
    id: slug(name),
    name: name.trim(),
    home: home.trim(),
    units: 'mm',
    length: round(Math.max(width, height), 1),
    width: round(Math.min(width, height), 1),
    scale,
    stretched: false,
    squared: Boolean(squared),
    edited: Boolean(edited),
    clearance: 0,
    traced: date.toISOString(),
    madeBy: `Trace Ctrl ${VERSION}`,
    tools: tools.map(({ name: toolName, thickness, shape }, i) => {
      const placed = laid[i].map(([x, y, bulge]) => [round(x - left, 3), round(y - top, 3), bulge]);
      return {
        name: toolName.trim(),
        length: shape.length,
        width: shape.width,
        thickness,
        path: placed,
        outline: flatten(placed).map((point) => point.map((value) => round(value, 2))),
      };
    }),
  };
}

/** The record to share with other people: everything but where the tool is kept. */
export const shareable = ({ home, ...rest }) => rest;

/** The outlines in a record, one for a tool or several for a set, with arcs if it has them. */
export const pathsOf = (trace) =>
  (Array.isArray(trace.tools) ? trace.tools : [trace]).map(({ path: nodes, outline }) =>
    Array.isArray(nodes) ? nodes : outline,
  );

/** The record as text, with each point on one line so changes are easy to read on GitHub. */
export function recordText(trace) {
  const json = JSON.stringify(trace, null, 1);
  const onePerLine = json.replace(/\[\s+(-?[\d.e-]+(?:,\s+-?[\d.e-]+){1,2})\s+\]/g, (_, numbers) => {
    return `[${numbers.replace(/\s+/g, '')}]`;
  });
  return `${onePerLine}\n`;
}
