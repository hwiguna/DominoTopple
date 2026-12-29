import * as THREE from 'three';
import { DOMINO } from './domino.js';

/*
 * A build is { places, links, path, colours, slow }:
 *   places  [{ x, z, yaw }] in cm; links [[from, to]]; colours, one palette name per domino
 *   route   the dominoes the chase camera follows, in order (default: all of them)
 *   scenes  parts that get a shot of their own after the chase: { shot, first, count, slow, skip }
 *           skip = how many of its first dominoes needn't be in frame
 *   slow    playback rate of the slow-motion shots
 *   blocks  solid steps some of the dominoes stand on: [{ x, z, yaw, width, length, height, base }]
 *           base = height of the underside, for the open spans of a bridge
 */

const RAINBOW = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'lavender'];
const chain = (n) => Array.from({ length: n - 1 }, (_, i) => [i, i + 1]);

/** Stand dominoes along any THREE curve, evenly spaced and facing along it. */
export function placeAlong(curve, spacing) {
  curve.arcLengthDivisions = 2000;
  curve.updateArcLengths();
  const n = Math.floor(curve.getLength() / spacing);
  return Array.from({ length: n + 1 }, (_, i) => {
    const u = i / n, p = curve.getPointAt(u), t = curve.getTangentAt(u);
    return { x: p.x, z: p.z, yaw: Math.atan2(t.x, t.z) };
  });
}

/**
 * A line set down move by move from a starting pose, which is the first domino:
 *   { go: n }               n more dominoes straight on
 *   { turn: angle, radius } round a bend (radians, positive = increasing yaw)
 *   { step: rise, times }   that many steps, each this much higher (or lower), one domino on each
 * Raised dominoes stand on blocks that reach the floor.
 */
export function trace({ x, z, yaw }, moves, spacing) {
  const places = [{ x, z, yaw, y: 0 }];
  let y = 0;
  const put = (turn = 0) => {
    const mid = yaw + turn / 2, reach = turn ? spacing * Math.sin(turn / 2) / (turn / 2) : spacing;
    x += Math.sin(mid) * reach; z += Math.cos(mid) * reach; yaw += turn;
    places.push({ x, z, yaw, y });
  };
  for (const { go, turn, radius, step, times } of moves) {
    if (go) for (let i = 0; i < go; i++) put();
    if (turn) {
      const n = Math.max(1, Math.round(Math.abs(turn) * radius / spacing));
      for (let i = 0; i < n; i++) put(turn / n);
    }
    if (step) for (let i = 0; i < times; i++) { y += step; put(); }
  }
  const blocks = [], BEHIND = 0.6; // a block starts this far behind the middle of its domino
  places.forEach((p, i) => {
    p.y = Math.abs(p.y) < 1e-6 ? 0 : p.y;
    if (p.y > 0) {
      const f = spacing / 2 - BEHIND;
      blocks.push({ x: p.x + Math.sin(p.yaw) * f, z: p.z + Math.cos(p.yaw) * f, yaw: p.yaw, width: 3.2, length: spacing, height: p.y });
    }
    const up = i + 1 < places.length ? places[i + 1].y - p.y : 0;
    if (p.y > 2 && up === 0 && places[i - 1].y === p.y && i % 5) blocks[blocks.length - 1].base = p.y - 0.8; // a span between piers
    if (up > 1e-6) p.flat = Math.atan2(spacing - BEHIND - DOMINO.depth / 2, up); // comes to rest on the next step
  });
  return { places, blocks };
}

/** A gentle S lying on the floor. */
export const sCurve = () => new THREE.CatmullRomCurve3([
  [-36, 6], [-27, -5], [-14, -10], [-3, -2], [5, 9], [18, 11], [28, 2], [36, -9],
].map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');

function line() {
  const places = placeAlong(sCurve(), 2.2), n = places.length;
  return {
    places, links: chain(n), slow: 0.2,
    colours: places.map((_, i) => RAINBOW[Math.floor(i / n * RAINBOW.length)]),
  };
}

/**
 * A line of dominoes making `rings` turns inwards, then turning in to point at the
 * middle. Built backwards from the inner end. Returns places from the outside in, plus
 * the angle and radius of each for colouring.
 */
function spiral({ rings, spacing, inner, pitch, turn }) {
  const drift = pitch / (2 * Math.PI);
  const at = (a, r) => [r * Math.cos(a), r * Math.sin(a)];
  // Travel is towards decreasing angle. slope = how much the line still heads outwards (+z) at the end.
  const slope = (a) => {
    const dx = inner * Math.sin(a) - drift * Math.cos(a), dz = -inner * Math.cos(a) - drift * Math.sin(a);
    return Math.atan2(dz, dx);
  };
  let end = Math.PI / 2;
  for (let i = 0; i < 30; i++) end = Math.acos(-turn * (1 + Math.sin(slope(end))) / inner);
  const b = slope(end), [ex, ez] = at(end, inner);
  const cx = ex + turn * Math.sin(b), cz = ez - turn * Math.cos(b);

  const pts = []; // from the inner end outwards, finely sampled
  for (let i = 0; i <= 200; i++) { // the turn-in, from heading -z back to the spiral's heading
    const h = -Math.PI / 2 + (b + Math.PI / 2) * i / 200;
    pts.push([cx - turn * Math.sin(h), cz + turn * Math.cos(h), Math.PI / 2, inner]);
  }
  let run = turn * (b + Math.PI / 2);
  for (let a = end + 0.002; a < end + rings * 2 * Math.PI; a += 0.002) {
    const r = inner + drift * (a - end), [x, z] = at(a, r), p = pts[pts.length - 1];
    run += Math.hypot(x - p[0], z - p[1]);
    pts.push([x, z, a, r]);
  }

  const count = Math.floor(run / spacing), places = [], polar = [];
  let k = 0, along = 0;
  for (let i = 0; i < count; i++) {
    const s = i * spacing;
    let len;
    while (along + (len = Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1])) < s) { along += len; k++; }
    const p = pts[k], q = pts[k + 1], f = (s - along) / len;
    places.push({
      x: p[0] + (q[0] - p[0]) * f, z: p[1] + (q[1] - p[1]) * f,
      yaw: i === 0 ? Math.PI : Math.atan2(p[0] - q[0], p[1] - q[1]),
    });
    polar.push([p[2], p[3]]);
  }
  return { places: places.reverse(), polar: polar.reverse() };
}

/**
 * Dominoes as a person would set them: a slow drift that neighbours share, plus a small
 * error on each one. Sizes are the most it can be off by, in cm and radians. The errors
 * are fixed, so every run is the same.
 */
export function handPlaced(places, { drift, along, sideways, twist, sway }) {
  let seed = 20261228;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const error = () => (random() + random() + random()) / 1.5 - 1; // mostly small, never beyond 1
  const wave = (x, z, p) => (Math.sin(x * 0.13 + z * 0.05 + p) + Math.sin(x * 0.07 - z * 0.11 + p * 2.3)) / 2;
  return places.map(({ x, z, yaw, ...rest }) => {
    const f = drift * wave(x, z, 1) + along * error(), s = sideways * error();
    return {
      ...rest,
      x: x + Math.sin(yaw) * f + Math.cos(yaw) * s,
      z: z + Math.cos(yaw) * f - Math.sin(yaw) * s,
      yaw: yaw + sway * wave(x, z, 4) + twist * error(),
    };
  });
}

/**
 * Picture field in brick pattern: every domino strikes the two in front of it, half a
 * step to each side, so a single domino at the tip fans out into the whole picture.
 * paint(u, v) gives the colour at u cm across and v cm in from the tip, or null for floor.
 */
function fanField({ x, z, across, along, rows, paint }) {
  const places = [], colours = [], links = [];
  let previous = new Map(); // half-steps across -> index
  for (let r = 0; r < rows; r++) {
    const row = new Map();
    for (let c = -r; c <= r; c += 2) {
      const colour = paint(c * across / 2, r * along);
      const strikers = [c - 1, c + 1].filter((k) => previous.has(k));
      if (!colour || (r > 0 && !strikers.length)) continue; // nothing could ever knock it over
      row.set(c, places.length);
      strikers.forEach((k) => links.push([previous.get(k), places.length]));
      places.push({ x: x + c * across / 2, z: z - r * along, yaw: Math.PI });
      colours.push(colour);
    }
    previous = row;
  }
  return { places, colours, links };
}

/**
 * One line that fans out into strands, which bow apart and close again through a second fan
 * into one domino. Starts at x, z and heads towards -z. In the fans every domino sits
 * between two in the next row, half a step to each side. inner = the dominoes along a
 * middle strand, for the camera to follow.
 */
function leaf({ x, z, strands, across, along, spacing, length, width, paint }) {
  const places = [], colours = [], links = [], inner = [];
  const middle = (strands - 1) / 2, bow = (width / 2) / (middle * across) - 1;
  const put = (p, colour) => { places.push(p); colours.push(colour); return places.length - 1; };
  const row = (n, depth) => Array.from({ length: n }, (_, k) =>
    put({ x: x + (k - (n - 1) / 2) * across, z: z - depth, yaw: Math.PI }, 'white'));
  const follow = (r) => inner.push(r[Math.floor((r.length - 1) / 2)]);

  let last = null; // the row most recently set down
  for (let n = 1; n < strands; n++) {
    const next = row(n, (n - 1) * along);
    last?.forEach((i, k) => links.push([i, next[k]], [i, next[k + 1]]));
    follow(last = next);
  }

  const top = (strands - 1) * along, ends = [];
  for (let s = 0; s < strands; s++) {
    const off = (s - middle) * across, points = [];
    for (let i = 0; i <= 120; i++) {
      const u = i / 120;
      points.push(new THREE.Vector3(x + off * (1 + bow * Math.sin(Math.PI * u) ** 2), 0, z - top - u * length));
    }
    const line = placeAlong(new THREE.CatmullRomCurve3(points), spacing).map((p) => put(p, paint(s)));
    if (s > 0) links.push([last[s - 1], line[0]]);
    if (s < strands - 1) links.push([last[s], line[0]]);
    for (let i = 1; i < line.length; i++) links.push([line[i - 1], line[i]]);
    if (s === Math.floor(middle)) inner.push(...line);
    ends.push(line[line.length - 1]);
  }

  last = ends;
  for (let n = strands - 1; n >= 1; n--) {
    const next = row(n, top + length + (strands - n) * along);
    next.forEach((j, k) => links.push([last[k], j], [last[k + 1], j]));
    follow(last = next);
  }
  return { places, colours, links, inner, depth: 2 * top + length };
}

/**
 * A line that fans out into rays, like a firework. Starts from a pose, spread = angle
 * between the outer rays. colours run from the middle outwards.
 */
function burst({ x, z, yaw }, { rays, across, along, spacing, length, spread, colours: shades }) {
  const places = [], colours = [], links = [], middle = (rays - 1) / 2;
  const put = (side, ahead, turn, colour) => {
    places.push({ x: x + Math.sin(yaw) * ahead + Math.cos(yaw) * side, z: z + Math.cos(yaw) * ahead - Math.sin(yaw) * side, yaw: yaw + turn });
    colours.push(colour);
    return places.length - 1;
  };
  let last = null;
  for (let n = 1; n < rays; n++) {
    const next = Array.from({ length: n }, (_, k) => put((k - (n - 1) / 2) * across, (n - 1) * along, 0, shades[0]));
    last?.forEach((i, k) => links.push([i, next[k]], [i, next[k + 1]]));
    last = next;
  }
  for (let r = 0; r < rays; r++) {
    const turn = spread / 2 * (r - middle) / middle, n = Math.floor(length / spacing);
    let side = (r - middle) * across, ahead = (rays - 1) * along, before = -1;
    for (let i = 0; i <= n; i++) {
      const lean = turn * Math.min(1, i / (n * 0.45)); // bends outwards, then flies straight
      const at = put(side, ahead, lean, shades[Math.min(shades.length - 1, Math.floor(i / (n + 1) * shades.length))]);
      if (i) links.push([before, at]);
      else { if (r > 0) links.push([last[r - 1], at]); if (r < rays - 1) links.push([last[r], at]); }
      before = at;
      side += Math.sin(lean) * spacing; ahead += Math.cos(lean) * spacing;
    }
  }
  return { places, colours, links };
}

/** Heart, point first, in nested bands. Sizes in cm. */
function heart(lobe, point) {
  return (u, v) => {
    const w = Math.abs(u), edge = v < point
      ? 2 * lobe * v / point + 0.2 - w                               // sides running up from the point
      : lobe - Math.hypot(w - lobe, v - point);                       // two round lobes
    if (edge < 0) return null;
    const depth = v < point ? edge * 0.83 : edge;
    return depth < 3.6 ? 'red' : depth < 6.4 ? 'white' : depth < 10 ? 'magenta' : 'red';
  };
}

/**
 * Let a branch leave a line just after domino i, towards increasing yaw. The next domino
 * steps aside so that i strikes both it and the branch's first domino, then the line eases
 * back to where it was. Changes places; returns the pose of the branch's first domino.
 */
function fork(places, i) {
  const OUT = 0.75, IN = 0.6, EASE = 14;
  const shift = (p, s) => ({ ...p, x: p.x + Math.cos(p.yaw) * s, z: p.z - Math.sin(p.yaw) * s });
  const start = shift(places[i + 1], IN + (OUT + IN));
  for (let k = 0; k < EASE; k++) {
    const amount = THREE.MathUtils.smoothstep(1 - k / EASE, 0, 1);
    places[i - k] = shift(places[i - k], IN * amount);
    places[i + 1 + k] = shift(places[i + 1 + k], -OUT * amount);
  }
  return start;
}

/** Hot-air balloon, basket first. Sizes in cm. */
function balloon(length) {
  const R = 40, middle = length - R, basketTop = 12, mouth = 25;
  const half = (v) => {
    const round = Math.sqrt(Math.max(0, R * R - (v - middle) ** 2));
    const taper = 9 + 0.66 * (v - mouth);
    return v < middle - 20 ? taper : Math.min(round, taper);
  };
  return (u, v) => {
    const w = Math.abs(u);
    if (v < basketTop) return w < 0.7 * v + 0.2 && w < 6.6 ? (v > basketTop - 2.5 ? 'black' : 'wood') : null;
    if (v < mouth) { // ropes either side of the burner flame
      const rope = 5.2 + (v - basketTop) * 0.25;
      if (Math.abs(w - rope) <= 1.3) return 'black';
      return w <= 1.31 ? (v < 17 ? 'red' : v < 21 ? 'orange' : 'yellow') : null;
    }
    const edge = half(v);
    if (w > edge) return null;
    const side = THREE.MathUtils.clamp(u / Math.max(edge, 1), -1, 1);
    const lon = 0.5 + 0.45 * Math.asin(side) / Math.PI + 0.275 * side; // 0..1 round the envelope, outer panels widened
    const zigzag = Math.abs(((lon * 7) % 1) - 0.5) * 2;
    if (Math.abs(v - (middle - 3 + zigzag * 8)) < 3.6) return 'white';
    return RAINBOW[Math.min(6, Math.floor(lon * 7))];
  };
}

// How far off the hand-set dominoes are. Picture rows sit only 2 mm apart, so their
// individual twist has to stay small; lines have room for more.
export const HANDS = {
  field: { drift: 0.15, along: 0.12, sideways: 0.03, twist: 0.008, sway: 0.045 },
  line: { drift: 0, along: 0.1, sideways: 0.1, twist: 0.05, sway: 0 },
  none: null, // steps are set with a ruler
};

function masterpiece(hands = HANDS) {
  const inner = 106, spacing = 2.2, along = 1.9;
  const s = spiral({ rings: 2, spacing, inner, pitch: 4.2, turn: 10 });
  const last = s.places[s.places.length - 1];
  const strands = ['red', 'orange', 'yellow', 'green', 'blue', 'lavender'];
  const l = leaf({
    x: last.x, z: last.z - spacing, strands: strands.length, across: 3.2, along, spacing,
    length: 48, width: 44, paint: (k) => strands[k],
  });
  const z = last.z - spacing - l.depth - along;
  const length = z + inner - DOMINO.height - 4; // leave room for the top row to fall
  const f = fanField({ x: last.x, z, across: 2.6, along, rows: Math.floor(length / along) + 1, paint: balloon(length) });

  // Branches off the innermost ring. Angles are where on the ring they leave it.
  const leave = (angle) => s.polar.findLastIndex(([a, r]) => r > inner && a >= angle);
  const toStairs = leave(2 * Math.PI + 1), toHeart = leave(2.95);
  const next = (pose, by) => ({ x: pose.x + Math.sin(pose.yaw) * by, z: pose.z + Math.cos(pose.yaw) * by, yaw: pose.yaw });
  const rainbow = (list) => list.map((_, i) => RAINBOW[Math.floor(i / list.length * RAINBOW.length)]);

  // Right: up a staircase, over a bridge, down again and into a firework.
  let pose = fork(s.places, toStairs);
  const steps = trace(pose, [
    { turn: Math.PI - pose.yaw, radius: 23 }, { go: 2 }, { step: 0.9, times: 10 }, { go: 8 }, { step: -0.9, times: 10 }, { go: 2 },
  ], spacing);
  const spark = burst(next(steps.places.at(-1), spacing), {
    rays: 7, across: 2.7, along, spacing, length: 28, spread: 1.6, colours: ['white', 'yellow', 'orange', 'red', 'magenta'],
  });

  // Left: a U-turn into a heart.
  pose = fork(s.places, toHeart);
  const bend = trace(pose, [{ turn: Math.PI - pose.yaw, radius: 17 }, { go: 2 }], spacing);
  const tip = next(bend.places.at(-1), spacing), lobe = 11.5, point = 34;
  const h = fanField({ x: tip.x, z: tip.z, across: 2.6, along, rows: Math.floor((point + lobe) / along) + 1, paint: heart(lobe, point) });

  // Each part in turn: its dominoes, and what sets it off (a domino of the part before, by default).
  const parts = [
    { ...s, links: chain(s.places.length), hands: hands.line },
    { ...steps, links: chain(steps.places.length), colours: rainbow(steps.places), hands: hands.none, by: toStairs },
    { ...spark, hands: hands.field },
    { ...bend, links: chain(bend.places.length), colours: bend.places.map(() => 'red'), hands: hands.line, by: toHeart },
    { ...h, hands: hands.field },
    { ...l, hands: hands.field, by: s.places.length - 1 },
    { ...f, hands: hands.field },
  ];
  parts[0].colours = s.polar.map(([a, r]) => { // pinwheel arms that lean as they go out
    const arm = a / (2 * Math.PI) * 14 + (r - inner) / 9;
    return RAINBOW[((Math.floor(arm) % 7) + 7) % 7];
  });
  const places = [], links = [], colours = [];
  for (const p of parts) {
    p.first = places.length;
    for (const [a, b] of p.links) links.push([a + p.first, b + p.first]);
    if (p.first) links.push([p.by ?? p.first - 1, p.first]);
    for (const q of p.hands ? handPlaced(p.places, p.hands) : p.places) places.push(q);
    colours.push(...p.colours);
  }
  const [, stairs, sparks, , love, split, picture] = parts;
  const scene = (shot, part, slow, skip = 0) => ({ shot, first: part.first, count: part.places.length, slow, skip });
  return {
    places, links, colours, blocks: steps.blocks, slow: 0.35,
    route: [...s.places.keys(), ...l.inner.map((i) => i + split.first)],
    scenes: [ // in the order they happen
      scene('stairs', stairs, 0.3, 12), scene('firework', sparks, 0.25), scene('heart', love, 0.3), scene('split', split, 0.25), scene('field', picture),
    ],
  };
}

export const BUILDS = { masterpiece, line };
