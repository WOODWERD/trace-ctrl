// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Redraws a traced outline the way a person would in CAD: straight lines, smooth arcs and only the points they need.
//
// 1. Find the real corners and the straight stretches. Both are kept.
// 2. Cover what's left with as few pairs of arcs as will stay within the tolerance, each running smoothly into the next.
// 3. Nudge every node to sit as close to the traced edge as it can, and drop any the path can do without.

import { bulgeFrom, distanceTo } from './arcs.js';
import { area } from './geometry.js';

/** How far, in mm, the path may stray from the traced edge. */
export const PATH_TOLERANCE = 0.3;

/** Distance between the samples taken along the traced edge, in mm. Longer outlines get wider ones, to stay quick. */
const SAMPLE_SPACING = 0.25;
const MOST_SAMPLES = 3600;

/** A corner turns at least this far, in radians, within this many mm either side. Anything gentler is a curve. */
const CORNER_TURN = 0.7;
const CORNER_REACH = 1.1;

/** Photos round corners off, so this close to one, in mm, the traced edge doesn't count. */
const CORNER_BLUR = 0.7;

/** How far, in mm, a corner may move out to where its two sides meet. */
const CORNER_SHIFT = 0.6;

/** The shortest stretch worth calling straight, in mm, how far a sample may be off it, and how far it may bow. */
const SHORTEST_LINE = 10;
const LINE_WOBBLE = 0.12;
const LINE_BOW = 0.012;

/** A curve this short, in mm, between a line and its neighbor isn't worth a node. */
const LONGEST_STUB = 4;

/** How far, in mm, and in radians, two arcs may be off one circle and still be drawn as one. */
const JOIN_TOLERANCE = 0.03;
const JOIN_TURN = 0.02;

/** Dropping one node can make another one spare, but not for long. */
const MOST_DROP_ROUNDS = 4;

/** Samples between the places a node can start out, and the most of those a pair of arcs can span. */
const NODE_STEP = 3;
const LONGEST_SPAN = 160;

/** The end of a line can slide along to where the curve really starts, but stays this many samples from its neighbors. */
const LEAST_APART = 6;

const wrapAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const headingOf = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const lengthBetween = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Evenly spaced samples along the ring. */
function sampleRing(ring) {
  const lengths = ring.map((point, i) => lengthBetween(point, ring[(i + 1) % ring.length]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const count = Math.max(24, Math.min(MOST_SAMPLES, Math.round(total / SAMPLE_SPACING)));
  const spacing = total / count;
  const samples = [];
  let edge = 0;
  let edgeStart = 0;
  for (let i = 0; i < count; i++) {
    while (edge < ring.length - 1 && edgeStart + lengths[edge] < i * spacing) edgeStart += lengths[edge++];
    const share = lengths[edge] ? (i * spacing - edgeStart) / lengths[edge] : 0;
    const [ax, ay] = ring[edge];
    const [bx, by] = ring[(edge + 1) % ring.length];
    samples.push([ax + (bx - ax) * share, ay + (by - ay) * share]);
  }
  return { samples, spacing };
}

/** The line that best fits samples from start to end: its middle, its heading and the furthest any sample is off it. */
function bestLine(at, start, end) {
  const count = end - start + 1;
  let middleX = 0;
  let middleY = 0;
  for (let i = start; i <= end; i++) {
    middleX += at(i)[0] / count;
    middleY += at(i)[1] / count;
  }
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (let i = start; i <= end; i++) {
    const dx = at(i)[0] - middleX;
    const dy = at(i)[1] - middleY;
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
  }
  let heading = Math.atan2(2 * xy, xx - yy) / 2;
  if (Math.abs(wrapAngle(heading - headingOf(at(start), at(end)))) > Math.PI / 2) heading += Math.PI;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  let worst = 0;
  for (let i = start; i <= end; i++) {
    worst = Math.max(worst, Math.abs((at(i)[1] - middleY) * cos - (at(i)[0] - middleX) * sin));
  }
  const onLine = ([x, y]) => {
    const along = (x - middleX) * cos + (y - middleY) * sin;
    return [middleX + along * cos, middleY + along * sin];
  };
  return { x: middleX, y: middleY, heading, worst, onLine };
}

/** Where two lines cross, or null if they're nearly parallel. */
function crossing(a, b) {
  const across = Math.sin(b.heading - a.heading);
  if (Math.abs(across) < 0.2) return null;
  const along = ((b.x - a.x) * Math.sin(b.heading) - (b.y - a.y) * Math.cos(b.heading)) / across;
  return [a.x + along * Math.cos(a.heading), a.y + along * Math.sin(a.heading)];
}

/** Which samples are corners. */
function findCorners(at, count, spacing) {
  const reach = Math.max(3, Math.round(CORNER_REACH / spacing));
  const turns = [];
  for (let i = 0; i < count; i++) {
    turns.push(Math.abs(wrapAngle(headingOf(at(i), at(i + reach)) - headingOf(at(i - reach), at(i)))));
  }
  const corners = [];
  for (let i = 0; i < count; i++) {
    if (turns[i] < CORNER_TURN) continue;
    let isSharpest = true;
    for (let j = 1; j <= reach && isSharpest; j++) {
      isSharpest = turns[i] >= turns[(i + j) % count] && turns[i] > turns[(i - j + count) % count];
    }
    if (isSharpest) corners.push(i);
  }
  return corners;
}

/** The longest straight stretches between start and end, as { start, end } samples, none overlapping. */
function findLines(at, start, end, spacing) {
  const shortest = Math.ceil(SHORTEST_LINE / spacing);
  const step = Math.max(1, Math.round(1 / spacing));
  const lines = [];
  const search = (from, to) => {
    let best = null;
    for (let first = from; first + shortest <= to; first += step) {
      let last = Math.max(first + shortest, best ? first + best.end - best.start + step : 0);
      while (last <= to && isStraight(at, first, last)) {
        best = { start: first, end: last };
        last += step;
      }
    }
    if (!best) return;
    search(from, best.start);
    lines.push(best);
    search(best.end, to);
  };
  search(start, end);
  return lines;
}

/** Straight, and not the shallow start of a curve: a curve strays to one side in the middle and the other at the ends. */
function isStraight(at, start, end) {
  const line = bestLine(at, start, end);
  if (line.worst > LINE_WOBBLE) return false;
  const cos = Math.cos(line.heading);
  const sin = Math.sin(line.heading);
  const quarter = (end - start) / 4;
  let bow = 0;
  for (let i = start; i <= end; i++) {
    const off = (at(i)[1] - line.y) * cos - (at(i)[0] - line.x) * sin;
    const isMiddle = i > start + quarter && i < end - quarter;
    bow += (isMiddle ? off : -off) / (end - start + 1);
  }
  return Math.abs(bow) < LINE_BOW;
}

// ---------- pairs of arcs ----------

/**
 * Two arcs that leave a along headingA, arrive at b along headingB, and run smoothly into each other in between.
 * Returns { joint, first, second }, the point where they meet and the bulge of each, or null if they'd have to loop.
 */
export function arcPair(a, headingA, b, headingB) {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const ax = Math.cos(headingA);
  const ay = Math.sin(headingA);
  const bx = Math.cos(headingB);
  const by = Math.sin(headingB);
  const along = vx * (ax + bx) + vy * (ay + by);
  const distanceSquared = vx * vx + vy * vy;
  const bend = 2 * (1 - (ax * bx + ay * by));
  let reach;
  if (bend > 1e-9) reach = (Math.sqrt(along * along + bend * distanceSquared) - along) / bend;
  else if (along > 0) reach = distanceSquared / (2 * along);
  else return null;
  const joint = [(a[0] + b[0] + reach * (ax - bx)) / 2, (a[1] + b[1] + reach * (ay - by)) / 2];
  const first = bulgeFrom(a, headingA, joint);
  const second = -bulgeFrom(b, headingB + Math.PI, joint);
  return Math.abs(first) < 1 && Math.abs(second) < 1 ? { joint, first, second } : null;
}

/** The most a sample from start to end is off the span, and the sum of the squares. */
function missOf(at, start, end, span) {
  const toFirst = distanceTo(span.a, span.joint ?? span.b, span.first);
  const toSecond = span.joint ? distanceTo(span.joint, span.b, span.second) : null;
  let worst = 0;
  let squares = 0;
  for (let i = start; i <= end; i++) {
    const point = at(i);
    const distance = toSecond ? Math.min(toFirst(point), toSecond(point)) : toFirst(point);
    worst = Math.max(worst, distance);
    squares += distance * distance;
  }
  return { worst, squares };
}

/** The samples to place nodes on, so that the fewest pairs of arcs run from start to end within the tolerance. */
function fewestSpans(at, start, end, headingAt, tolerance) {
  const places = [];
  for (let i = start; i < end - NODE_STEP / 2; i += NODE_STEP) places.push(i);
  places.push(end);
  const cost = places.map(() => Infinity);
  const from = places.map(() => -1);
  cost[0] = 0;
  for (let i = 0; i < places.length - 1; i++) {
    if (cost[i] === Infinity) continue;
    let misses = 0;
    for (let j = i + 1; j < places.length && j <= i + LONGEST_SPAN && misses < 6; j++) {
      const a = at(places[i]);
      const b = at(places[j]);
      const pair = arcPair(a, headingAt(places[i], 1), b, headingAt(places[j], -1));
      const miss = pair && missOf(at, places[i], places[j], { a, b, ...pair });
      const isClose = miss && miss.worst <= tolerance;
      if (!isClose) misses++;
      if (!isClose && j > i + 1) continue; // a single step always counts, so there's always a way through
      const total = cost[i] + 1 + (miss ? miss.squares / (places[j] - places[i] + 1) / tolerance ** 2 : 1);
      if (total < cost[j]) {
        cost[j] = total;
        from[j] = i;
      }
    }
  }
  const nodes = [];
  for (let i = from[places.length - 1]; i > 0; i = from[i]) nodes.unshift(places[i]);
  return nodes;
}

// ---------- the nodes ----------

/**
 * A node: where it is, which sample it belongs to, and the heading the path arrives and leaves with. The two are equal
 * except at a corner. isLine says the path goes straight to the next node, which then settles the headings at both ends.
 */
const makeNode = (sample, point, heading, isCorner = false) => ({
  sample,
  x: point[0],
  y: point[1],
  arrive: heading,
  leave: heading,
  isCorner,
  isLine: false,
});

class Fitter {
  constructor(at, count, tolerance, isClosed) {
    Object.assign(this, { at, count, tolerance, isClosed, nodes: [] });
  }

  before(i) {
    if (i > 0) return this.nodes[i - 1];
    return this.isClosed ? this.nodes[this.nodes.length - 1] : null;
  }

  after(i) {
    if (i < this.nodes.length - 1) return this.nodes[i + 1];
    return this.isClosed ? this.nodes[0] : null;
  }

  leaving(i) {
    const node = this.nodes[i];
    if (node.isLine) return headingOf([node.x, node.y], [this.after(i).x, this.after(i).y]);
    const before = this.before(i);
    if (!node.isCorner && before?.isLine) return headingOf([before.x, before.y], [node.x, node.y]);
    return node.leave;
  }

  arriving(i) {
    const node = this.nodes[i];
    const before = this.before(i);
    if (before?.isLine) return headingOf([before.x, before.y], [node.x, node.y]);
    if (!node.isCorner && node.isLine) return headingOf([node.x, node.y], [this.after(i).x, this.after(i).y]);
    return node.isCorner ? node.arrive : node.leave;
  }

  /** What joins node i to the next one, or null if nothing smooth can. */
  span(i) {
    const node = this.nodes[i];
    const next = this.after(i);
    const a = [node.x, node.y];
    const b = [next.x, next.y];
    if (node.isLine) return { a, b, joint: null, first: 0, second: 0 };
    const pair = arcPair(a, this.leaving(i), b, this.arriving((i + 1) % this.nodes.length));
    return pair && { a, b, ...pair };
  }

  /** How badly the span after node i misses the traced edge. Straying past the tolerance costs far more. */
  spanMiss(i) {
    const node = this.nodes[i];
    const next = this.after(i);
    const span = this.span(i);
    if (!span) return { worst: Infinity, cost: 1e9 };
    let start = node.sample;
    let end = next.sample;
    if (end <= start && this.isClosed) end += this.count;
    if (node.isCorner) start += this.cornerBlur;
    if (next.isCorner) end -= this.cornerBlur;
    if (end < start) return { worst: 0, cost: 0 };
    const { worst, squares } = missOf(this.at, start, end, span);
    const over = Math.max(0, worst - this.tolerance);
    return { worst, cost: squares + over * over * 400 + over * 4 };
  }

  spanCount() {
    return this.isClosed ? this.nodes.length : this.nodes.length - 1;
  }

  /** The spans that change when node i does. A line passes its heading on, so they can reach one further each way. */
  spansNear(i) {
    const count = this.spanCount();
    const near = new Set();
    const reach = [i - 1, i];
    if (this.nodes[i].isLine) reach.push(i + 1);
    if (this.before(i)?.isLine) reach.push(i - 2);
    for (const j of reach) {
      if (this.isClosed) near.add((j + 2 * count) % count);
      else if (j >= 0 && j < count) near.add(j);
    }
    return [...near];
  }

  missNear(i) {
    let cost = 0;
    let worst = 0;
    for (const j of this.spansNear(i)) {
      const miss = this.spanMiss(j);
      cost += miss.cost;
      worst = Math.max(worst, miss.worst);
    }
    return { cost, worst };
  }

  /** How many samples from node i to the next. */
  samplesAfter(i) {
    const apart = this.after(i).sample - this.nodes[i].sample;
    return apart > 0 ? apart : apart + this.count;
  }

  /** Slides the end of a line along it by this many samples, unless that runs into the next node. */
  slideAlong(i, samples, heading) {
    const node = this.nodes[i];
    if (this.samplesAfter(i) - samples < LEAST_APART) return;
    if (this.samplesAfter(this.nodes.indexOf(this.before(i))) + samples < LEAST_APART) return;
    node.sample = (node.sample + samples + this.count) % this.count;
    node.x += samples * this.spacing * Math.cos(heading);
    node.y += samples * this.spacing * Math.sin(heading);
  }

  /** Tries small moves of one node, and keeps those that bring the path closer. */
  nudge(i, step) {
    const node = this.nodes[i];
    const heading = this.leaving(i);
    const moves = [];
    const slide = (dx, dy) => (size) => {
      node.x += dx * size;
      node.y += dy * size;
    };
    const turn = (name) => (size) => {
      node[name] += size * 0.25;
    };
    if (node.isOnAxis) {
      moves.push(slide(0, 1));
    } else {
      moves.push(slide(-Math.sin(heading), Math.cos(heading)));
      if (node.isCorner) moves.push(slide(Math.cos(heading), Math.sin(heading)));
    }
    if (!node.isOnAxis || node.isCorner) moves.push(turn('leave'));
    if (node.isCorner) moves.push(turn('arrive'));
    if (!node.isCorner && !node.isOnAxis && this.before(i) && node.isLine !== this.before(i).isLine) {
      moves.push((size) => this.slideAlong(i, Math.sign(size) * Math.ceil(Math.abs(size) / 0.04), heading));
    }

    let best = this.missNear(i).cost;
    let isBetter = false;
    for (const move of moves) {
      for (const size of [step, -step]) {
        const { x, y, leave, arrive, sample } = node;
        move(size);
        const isTooFar = node.isCorner && lengthBetween([node.x, node.y], this.at(node.sample)) > CORNER_SHIFT;
        const cost = isTooFar ? Infinity : this.missNear(i).cost;
        if (cost < best - 1e-9) {
          best = cost;
          isBetter = true;
          break;
        }
        Object.assign(node, { x, y, leave, arrive, sample });
      }
    }
    return isBetter;
  }

  /** Settles the nodes given, or all of them, from bigger steps down to tiny ones. */
  settle(indexes = this.nodes.map((_, i) => i), rounds = 6) {
    for (let step = 0.16; step > 0.004; step /= 2) {
      for (let round = 0; round < rounds; round++) {
        let isBetter = false;
        for (const i of indexes) isBetter = this.nudge(i, step) || isBetter;
        if (!isBetter) break;
      }
    }
  }

  worst() {
    let worst = 0;
    for (let i = 0; i < this.spanCount(); i++) worst = Math.max(worst, this.spanMiss(i).worst);
    return worst;
  }

  /** Drops every node the path can do without, until there are none. */
  dropSpares() {
    for (let round = 0; round < MOST_DROP_ROUNDS; round++) {
      const before = this.nodes.length;
      for (let i = this.nodes.length - 1; i >= 0 && this.nodes.length > 3; i--) this.dropIfSpare(i);
      if (this.nodes.length === before) return;
    }
  }

  dropIfSpare(i) {
    const node = this.nodes[i];
    if (!this.isClosed && (i === 0 || i === this.nodes.length - 1)) return;
    const before = this.before(i);
    const after = this.after(i);
    const isLineEnd = node.isLine || before.isLine;
    if (isLineEnd) {
      // The end of a line stays, unless all it does is start a stub of a curve
      const stub = node.isLine ? before : after;
      if (lengthBetween([node.x, node.y], [stub.x, stub.y]) > LONGEST_STUB) return;
    }
    const saved = this.nodes;
    this.nodes = saved
      .filter((other) => other !== node)
      .map((other) => ({ ...other, isLine: other.isLine && !(isLineEnd && other === before) }));
    const count = this.nodes.length;
    const neighbors = [i - 2, i - 1, i, i + 1]
      .map((j) => (this.isClosed ? (j + count) % count : j))
      .filter((j) => j >= 0 && j < count);
    this.settle([...new Set(neighbors)], 4);
    if (!neighbors.every((j) => this.missNear(j).worst <= this.tolerance)) this.nodes = saved;
  }

  /** The finished nodes as [x, y, bulge]. An open path gives its last node too, with no bulge. */
  path() {
    const path = [];
    for (let i = 0; i < this.spanCount(); i++) {
      const span = this.span(i);
      const { x, y } = this.nodes[i];
      if (!span) {
        path.push([x, y, 0]);
        continue;
      }
      path.push([x, y, span.first]);
      if (span.joint) path.push([...span.joint, span.second]);
    }
    if (!this.isClosed) {
      const { x, y } = this.nodes[this.nodes.length - 1];
      path.push([x, y, 0]);
    }
    return joinArcs(path, this.isClosed);
  }
}

/** Two arcs in a row on nearly the same circle become one, and so do two lines. A barely bent arc becomes a line. */
function joinArcs(path, isClosed) {
  const joined = path.map((node) => node.slice());
  const straighten = () => {
    joined.forEach((node, i) => {
      const next = joined[(i + 1) % joined.length];
      const bow = (Math.abs(node[2]) * lengthBetween(node, next)) / 2;
      if (bow < JOIN_TOLERANCE && Math.abs(node[2]) < JOIN_TURN / 2) node[2] = 0;
    });
  };
  straighten();
  const last = isClosed ? joined.length - 1 : joined.length - 2;
  for (let i = last; i > 0; i--) {
    const before = joined[i - 1];
    const node = joined[i];
    const next = joined[(i + 1) % joined.length];
    const areLines = before[2] === 0 && node[2] === 0;
    if (!areLines && before[2] * node[2] <= 0) continue;
    const bulge = areLines ? 0 : Math.tan(Math.atan(before[2]) + Math.atan(node[2]));
    if (Math.abs(bulge) > 0.9 || distanceTo(before, next, bulge)(node) > JOIN_TOLERANCE) continue;
    const headingOff = 2 * Math.atan(before[2]) - 2 * Math.atan(bulge) + turnBetween(before, node, next);
    if (Math.abs(headingOff) > JOIN_TURN) continue;
    before[2] = bulge;
    joined.splice(i, 1);
  }
  return joined;
}

/** How far the way from a to c turns from the way from a to b. */
const turnBetween = (a, b, c) => wrapAngle(headingOf(a, c) - headingOf(a, b));

// ---------- putting it together ----------

/** Lays out the first nodes of a stretch between two corners, or all the way round if there are none. */
function layOut(fitter, start, end, spacing, headingAt) {
  const { at, tolerance } = fitter;
  const isWholeRing = fitter.isClosed && end - start === fitter.count;
  const blur = fitter.cornerBlur;
  const first = fitter.isCornerAt(start) ? start + blur : start;
  const last = fitter.isCornerAt(end) ? end - blur : end;
  const lines = findLines(at, first, last, spacing);
  const nodes = [];

  // A line that runs into a corner takes the corner as its end
  const marks = [];
  for (const line of lines) {
    const fitted = bestLine(at, line.start, line.end);
    const near = 2 * blur;
    if (fitter.isCornerAt(start) && line.start - first <= near) line.start = start;
    if (fitter.isCornerAt(end) && last - line.end <= near) line.end = end;
    marks.push({ ...line, fitted });
  }

  const smoothStretch = (from, to) => {
    if (to <= from) return;
    for (const sample of fewestSpans(at, from, to, headingAt, tolerance)) {
      nodes.push(makeNode(sample, at(sample), headingAt(sample, 1)));
    }
  };

  let position = start;
  for (const { start: lineStart, end: lineEnd, fitted } of marks) {
    if (lineStart > position) {
      smoothStretch(position, lineStart);
      nodes.push(makeNode(lineStart, fitted.onLine(at(lineStart)), fitted.heading));
    }
    const opening = nodes[nodes.length - 1];
    if (opening) opening.isLine = true;
    else fitter.opensWithLine = true;
    if (lineEnd < end) nodes.push(makeNode(lineEnd, fitted.onLine(at(lineEnd)), fitted.heading));
    position = lineEnd;
  }
  if (position < end) smoothStretch(position, end);
  return { nodes, marks, isWholeRing };
}

/** Fits a run of samples. For an open run the first and last samples are its ends, and both sit on the axis. */
function fitSamples(samples, spacing, tolerance, isClosed, axisX = null) {
  const count = samples.length;
  const at = isClosed
    ? (i) => samples[((i % count) + count) % count]
    : (i) => {
        // Past either end, the other half of the tool carries on as a mirror image
        if (i >= 0 && i < count) return samples[i];
        const [x, y] = samples[i < 0 ? -i : 2 * (count - 1) - i];
        return [2 * axisX - x, y];
      };
  const fitter = new Fitter(at, count, tolerance, isClosed);
  fitter.spacing = spacing;
  fitter.cornerBlur = Math.max(1, Math.round(CORNER_BLUR / spacing));
  const corners = findCorners(at, count, spacing);
  const cornerSet = new Set(corners);
  fitter.isCornerAt = (i) => cornerSet.has(isClosed ? i % count : i);

  const reach = Math.max(2, Math.round(1.5 / spacing));
  const headingAt = (i, side) => {
    // Next to a corner, look only along this side of it
    for (let j = 0; j <= reach; j++) {
      if (fitter.isCornerAt(i + j + (isClosed ? count : 0)) && (j > 0 || side < 0)) {
        return headingOf(at(i + j - reach - fitter.cornerBlur), at(i + j - fitter.cornerBlur));
      }
      if (fitter.isCornerAt(i - j + (isClosed ? count : 0)) && (j > 0 || side > 0)) {
        return headingOf(at(i - j + fitter.cornerBlur), at(i - j + fitter.cornerBlur + reach));
      }
    }
    return headingOf(at(i - reach), at(i + reach));
  };

  let stops;
  if (isClosed) {
    if (corners.length) stops = [...corners, corners[0] + count];
    else {
      const flattest = flattestSample(at, count, spacing);
      stops = [flattest, flattest + count];
    }
  } else {
    stops = [...new Set([0, ...corners, count - 1])].sort((a, b) => a - b);
  }

  const makeStop = (sample) => {
    const node = makeNode(sample, at(sample), headingAt(sample, 1), fitter.isCornerAt(sample));
    if (node.isCorner) node.arrive = headingAt(sample, -1);
    if (!isClosed && (sample === 0 || sample === count - 1)) {
      node.x = axisX;
      node.isOnAxis = true;
      // Smooth across the axis means square to it
      if (!node.isCorner) node.arrive = node.leave = Math.cos(node.leave) >= 0 ? 0 : Math.PI;
    }
    return node;
  };

  let lineBefore = null;
  for (let i = 0; i < stops.length - 1; i++) {
    const stop = makeStop(stops[i]);
    fitter.nodes.push(stop);
    fitter.opensWithLine = false;
    const { nodes, marks } = layOut(fitter, stops[i], stops[i + 1], spacing, headingAt);
    stop.isLine = fitter.opensWithLine;
    fitter.nodes.push(...nodes);
    // Where two straight sides meet at a corner, that's where the corner is
    const opening = marks[0]?.start === stops[i] ? marks[0].fitted : null;
    if (stop.isCorner && !stop.isOnAxis && opening && lineBefore) {
      const meeting = crossing(lineBefore, opening);
      if (meeting && lengthBetween(meeting, at(stop.sample)) < CORNER_SHIFT) [stop.x, stop.y] = meeting;
    }
    const closing = marks[marks.length - 1];
    lineBefore = closing?.end === stops[i + 1] ? closing.fitted : null;
  }
  if (!isClosed) fitter.nodes.push(makeStop(stops[stops.length - 1]));

  fitter.settle();
  fitter.dropSpares();
  fitter.settle();
  return fitter;
}

/** The middle of the straightest 4 mm, a good place to start when there are no corners. */
function flattestSample(at, count, spacing) {
  const reach = Math.max(2, Math.round(2 / spacing));
  let flattest = 0;
  let least = Infinity;
  for (let i = 0; i < count; i++) {
    const turn = Math.abs(wrapAngle(headingOf(at(i), at(i + reach)) - headingOf(at(i - reach), at(i))));
    if (turn < least) {
      least = turn;
      flattest = i;
    }
  }
  return flattest;
}

/**
 * Redraws a closed ring of points, in mm, as a path of lines and arcs: [x, y, bulge] nodes, see arcs.js.
 * axisX: where the tool's upright centerline is, if both sides are the same. One side is drawn and the other mirrored.
 * Returns { path, worst }, where worst is the furthest the traced edge is from the path, corners apart.
 */
export function fitPath(ring, { tolerance = PATH_TOLERANCE, axisX = null } = {}) {
  const forward = area(ring) < 0 ? ring.slice().reverse() : ring;
  if (axisX !== null) {
    const half = halfOf(forward, axisX);
    if (half && isMirrored(forward, half.samples, axisX)) {
      const fitter = fitSamples(half.samples, half.spacing, tolerance, false, axisX);
      return { path: withMirrorImage(fitter.path(), axisX), worst: fitter.worst() };
    }
  }
  const { samples, spacing } = sampleRing(forward);
  const fitter = fitSamples(samples, spacing, tolerance, true);
  return { path: fitter.path(), worst: fitter.worst() };
}

/** The samples on one side of the axis, from where the ring crosses it to where it crosses back. Null if it's not two. */
function halfOf(ring, axisX) {
  const crossings = [];
  ring.forEach(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length];
    if (ax < axisX !== bx < axisX) {
      crossings.push({ i, isGoingRight: ax < bx, point: [axisX, ay + ((by - ay) * (axisX - ax)) / (bx - ax)] });
    }
  });
  if (crossings.length !== 2) return null;
  const out = crossings.find((crossing) => crossing.isGoingRight);
  const back = crossings.find((crossing) => !crossing.isGoingRight);
  const side = [out.point];
  for (let i = out.i + 1; ; i++) {
    side.push(ring[i % ring.length]);
    if (i % ring.length === back.i) break;
  }
  side.push(back.point);

  const lengths = side.slice(1).map((point, i) => lengthBetween(side[i], point));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const steps = Math.max(12, Math.min(MOST_SAMPLES / 2, Math.round(total / SAMPLE_SPACING)));
  const spacing = total / steps;
  const samples = [];
  let edge = 0;
  let edgeStart = 0;
  for (let i = 0; i <= steps; i++) {
    while (edge < lengths.length - 1 && edgeStart + lengths[edge] < i * spacing) edgeStart += lengths[edge++];
    const share = lengths[edge] ? Math.min(1, (i * spacing - edgeStart) / lengths[edge]) : 0;
    const [ax, ay] = side[edge];
    const [bx, by] = side[edge + 1];
    samples.push([ax + (bx - ax) * share, ay + (by - ay) * share]);
  }
  return { samples, spacing };
}

/** How far apart, in mm, the two sides may be and still count as the same. */
const SAME_SIDE = 0.15;

/** Whether the other side of the ring is the mirror image of these samples. */
function isMirrored(ring, samples, axisX) {
  return samples.every((sample, i) => {
    if (i % 4) return true;
    const image = [2 * axisX - sample[0], sample[1]];
    return ring.some((point, j) => distanceTo(point, ring[(j + 1) % ring.length], 0)(image) < SAME_SIDE);
  });
}

/** Closes an open path from axis to axis with its own mirror image. */
function withMirrorImage(half, axisX) {
  const path = half.map((node) => node.slice());
  const last = half.length - 1;
  path[last][2] = half[last - 1][2]; // the way back starts with the last span, mirrored and reversed
  for (let i = last - 1; i > 0; i--) path.push([2 * axisX - half[i][0], half[i][1], half[i - 1][2]]);
  return path;
}
