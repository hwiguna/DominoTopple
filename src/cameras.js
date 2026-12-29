import * as THREE from 'three';
import { DOMINO } from './domino.js';
import { Topple } from './topple.js';

// Wide shots: from = direction to the camera, drift = slow swing in radians.
const WIDE = {
  overview: { fov: 30, from: [0, 0.72, 0.68], drift: 0.07, margin: 0.92 },
  field: { fov: 30, from: [0, 0.8, 0.6], drift: 0.05, margin: 0.92 }, // just the picture
  split: { fov: 36, from: [0.22, 0.5, 0.84], drift: 0.06, margin: 0.86 }, // the strands, with the picture behind
  stairs: { fov: 34, from: [-0.8, 0.34, 0.5], drift: 0.06, margin: 0.92 }, // side on, so the climb shows
  firework: { fov: 32, from: [-0.25, 0.72, 0.65], drift: 0.05, margin: 0.85 },
  heart: { fov: 32, from: [0.2, 0.74, 0.64], drift: 0.05, margin: 0.8 },
};

// Chase shots, in cm relative to the falling front. ahead/side/up place the camera,
// look is how far ahead of the front it aims. Successive chase shots take turns.
// A planted camera stays put beside the line and turns to follow the wave as it sweeps by.
// (Flying ahead of the wave looking back was confusing: the wave hung still while the
// standing dominoes streamed away, against the way they fall.) rate = its own slow motion:
// past half a domino per frame the line seems to run backwards.
const CHASES = [
  { fov: 42, ahead: -12, side: 8, up: 7.5, look: 4 },   // trailing: over the fallen, towards the standing
  { planted: true, side: 15, up: 11, frame: 15, rate: 0.22 }, // frame = cm around the wave kept in view
];
const CLEAR = 7;            // cm; any closer to a standing domino and the chase camera lifts over it
const OVER = 10;            // cm; the height it lifts to
const GLIDE = 0.12;         // seconds of topple time the chase path is smoothed over
const LEAD_IN = 1.8;        // seconds on screen from pressing Topple to the first push
const FIRST_CUT = 0.7;      // ...of which this much is already on the chase camera
const LINGER = 0.9;         // seconds the last action shot holds after everything settles

// Long builds: seconds on screen for each shot, and how fast overviews play.
const LONG = { chase: 4.5, overview: 4.5, overviewRate: 1.8, finale: 3.2, field: 1.6, between: 2.5, hold: 0.3 };

export class Cameras {
  constructor(camera, build) {
    const { places, links, slow, route = [...places.keys()], scenes = [] } = build;
    this.camera = camera;
    this.places = places;
    this.route = route;
    this.scenes = scenes;
    this.slow = slow;
    this.target = new THREE.Vector3();
    this.mode = 'auto'; // auto | overview | chase | free
    this.wall = 0;
    this.cuts = [];

    // The physics is deterministic, so rehearse it once to learn when each domino falls.
    const run = new Topple(places, links);
    run.push();
    while (!run.done && run.time < 600) run.step();
    this.arrival = run.touched;
    this.duration = run.time;
    this.along = route.map((i) => run.touched[i]); // when the front passes each domino of the route
    this.pathEnd = this.along[route.length - 1];
    this.ends = scenes.map(({ first, count }) => Math.max(...run.touched.slice(first, first + count)));

    this.wide = { overview: outline(places) };
    for (const { shot, first, count, skip = 0 } of scenes) this.wide[shot] = outline(places.slice(first + skip, first + count));
  }

  /** Decide the cuts and playback speeds for a run. Returns the (negative) start time. */
  plan(slowMotion) {
    const slow = slowMotion ? this.slow : 1, cuts = this.cuts = [];
    if (this.mode !== 'auto') return 0;
    const add = (t, shot, rate, take = 0) => cuts.push({ t, shot, rate, take });

    if (this.scenes.length) {
      // Chases in slow motion, overviews sped up, then each scene in slow motion.
      const over = slowMotion ? LONG.overviewRate : 1, start = -FIRST_CUT * slow;
      let finale = this.arrival[this.scenes[0].first] - LONG.finale * slow;
      const pace = (i) => (slowMotion && CHASES[i % CHASES.length].rate) || slow;
      const n = Math.max(1, Math.round(finale / (LONG.chase * slow + LONG.overview * over)));
      finale += LONG.finale * (slow - pace(n)); // the last chase takes its turn too
      for (let i = 0; i < n; i++) {
        add(i ? finale * i / n : start, 'chase', pace(i), i);
        add(finale * i / n + LONG.chase * pace(i), 'overview', over);
      }
      add(finale, 'chase', pace(n), n);
      this.scenes.forEach(({ shot, first, slow: own = this.slow }, i) => {
        const begins = this.arrival[first], free = i ? this.ends[i - 1] + LONG.hold : 0; // let the last scene finish
        if (i && begins - free > 1) { // time to spare: step back and show the whole build
          add(free, 'overview', slowMotion ? THREE.MathUtils.clamp((begins - free) / LONG.between, slow, over) : 1);
        }
        add(Math.max(begins - 0.04, Math.min(free, begins + 0.2)), shot, slowMotion ? own : 1);
      });
      add(this.duration + (LINGER + LONG.field) * slow, 'overview', slow);
    } else {
      const screen = this.duration / slow;
      let n = Math.max(1, Math.round(screen / THREE.MathUtils.clamp(screen / 3, 1.5, 5)));
      if (n % 2 === 0) n--; // begin and end on the chase
      const unit = this.duration / (Math.ceil(n / 2) + Math.floor(n / 2) * 0.8); // overviews a bit shorter
      add(-FIRST_CUT * slow, 'chase', slow, 0);
      for (let i = 1, t = 0; i < n; i++) {
        t += unit * (i % 2 ? 1 : 0.8);
        add(t, i % 2 ? 'overview' : 'chase', slow, i >> 1);
      }
      add(this.duration + LINGER * slow, 'overview', slow);
    }
    cuts.forEach((c, i) => {
      if (c.shot !== 'chase') return;
      c.middle = (c.t + cuts[i + 1].t) / 2;
      c.side = this.clearSide(c.take, c.t, cuts[i + 1].t, c.middle);
    });
    return -LEAD_IN * slow;
  }

  /** Playback speed at topple time t. */
  rate(t, slowMotion) {
    if (!slowMotion) return 1;
    return (this.mode === 'auto' && this.shotAt(t).rate) || this.slow;
  }

  /** Which shot is live at topple time t (null before a run). */
  shotAt(t) {
    if (this.mode === 'chase') return { shot: 'chase', take: 0, side: this.wholeSide ??= this.clearSide(0, 0, this.pathEnd) };
    let live = { shot: 'overview' };
    if (this.mode === 'auto' && t !== null) for (const c of this.cuts) if (t >= c.t) live = c;
    return live;
  }

  /** Position of the falling front as a fractional domino index, smoothed in time. */
  front(t) {
    const a = this.along, last = a.length - 1, SAMPLES = 16;
    let sum = 0;
    for (let s = 0; s <= SAMPLES; s++) {
      const at = t + (s / SAMPLES * 2 - 1) * GLIDE;
      if (at <= 0) continue;
      if (at >= a[last]) { sum += last; continue; }
      let lo = 0, hi = last;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (a[mid] <= at) lo = mid; else hi = mid; }
      sum += lo + (at - a[lo]) / (a[hi] - a[lo]);
    }
    return sum / (SAMPLES + 1);
  }

  /** Point and heading on the line, averaged over neighbours so bends become sweeps. */
  track(f) {
    const p = this.places, on = this.route, last = on.length - 1, WIDTH = 5;
    let x = 0, z = 0, hx = 0, hz = 0, total = 0;
    for (let k = Math.floor(f) - 12; k <= Math.floor(f) + 13; k++) {
      const w = Math.exp(-(((k - f) / WIDTH) ** 2)), i = THREE.MathUtils.clamp(k, 0, last), q = p[on[i]];
      const step = Math.hypot(p[1].x - p[0].x, p[1].z - p[0].z) * (k - i); // run straight on past the ends
      x += w * (q.x + Math.sin(q.yaw) * step); z += w * (q.z + Math.cos(q.yaw) * step);
      hx += w * Math.sin(q.yaw); hz += w * Math.cos(q.yaw); total += w;
    }
    const h = Math.hypot(hx, hz);
    return { x: x / total, z: z / total, hx: hx / h, hz: hz / h };
  }

  chasePoint(t, take, side, middle) {
    const c = CHASES[take % CHASES.length], q = this.track(this.front(t));
    const from = c.planted ? this.track(this.front(middle)) : q, ahead = c.ahead ?? 0;
    const x = from.x + from.hx * ahead - from.hz * c.side * side, z = from.z + from.hz * ahead + from.hx * c.side * side;
    let near = 0; // smooth stand-in for "how far inside CLEAR is the closest standing domino"
    this.places.forEach((d, i) => {
      if (Math.abs(x - d.x) > CLEAR || Math.abs(z - d.z) > CLEAR) return;
      const up = 1 - THREE.MathUtils.smoothstep(t, this.arrival[i], this.arrival[i] + 0.3); // the fallen don't count
      near += up * Math.max(0, 1 - Math.hypot(x - d.x, z - d.z) / CLEAR) ** 4;
    });
    return { c, q, x, z, near: near ** 0.25 };
  }

  /** The side of the line that keeps the camera furthest from dominoes between two times. */
  clearSide(take, from, to, middle) {
    const worst = (side) => {
      let w = 0;
      for (let i = 0; i <= 40; i++) w = Math.max(w, this.chasePoint(from + (to - from) * i / 40, take, side, middle).near);
      return w;
    };
    return worst(1) <= worst(-1) ? 1 : -1;
  }

  chase(t, take, side, middle) {
    const { c, q, x, z, near } = this.chasePoint(t ?? 0, take, side, middle);
    if (c.planted) {
      this.camera.position.set(x, c.up, z);
      this.target.set(q.x, DOMINO.height * 0.4, q.z);
      const away = this.camera.position.distanceTo(this.target); // zoom in as the wave gets further off
      this.lens(THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(c.frame / away)), 24, 55));
      return;
    }
    const lift = THREE.MathUtils.smoothstep(near, 0, 0.6);
    this.camera.position.set(x, THREE.MathUtils.lerp(c.up, Math.max(c.up, OVER), lift), z);
    this.target.set(q.x + q.hx * c.look, DOMINO.height * 0.45, q.z + q.hz * c.look);
    this.lens(c.fov);
  }

  wideShot(name) {
    const w = this.wide[name];
    this.lens(WIDE[name].fov);
    if (w.fitted !== this.camera.aspect) { w.fitted = this.camera.aspect; w.distance = this.fit(name); }
    this.aim(name, w.distance, Math.sin(this.wall * 0.25) * WIDE[name].drift);
  }

  aim(name, distance, turn) {
    const { centre } = this.wide[name];
    this.target.copy(centre);
    this.camera.position.set(...WIDE[name].from).normalize().multiplyScalar(distance)
      .applyAxisAngle(THREE.Object3D.DEFAULT_UP, turn).add(centre);
    this.camera.lookAt(this.target);
  }

  /** Nearest distance at which everything stays in frame throughout the drift. */
  fit(name) {
    const v = new THREE.Vector3(), { drift, margin } = WIDE[name], { points } = this.wide[name];
    const inFrame = (d) => [-1, 0, 1].every((s) => {
      this.aim(name, d, s * drift);
      this.camera.updateMatrixWorld();
      return points.every((b) => {
        v.copy(b).project(this.camera);
        return Math.abs(v.x) < margin && Math.abs(v.y) < margin && v.z < 1;
      });
    });
    let lo = 1, hi = 2500;
    for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (inFrame(mid)) hi = mid; else lo = mid; }
    return hi;
  }

  lens(fov) {
    if (this.camera.fov !== fov) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
  }

  /** t is topple time in seconds, or null while the line is standing untouched. */
  update(t, dt) {
    this.wall += dt;
    if (this.mode === 'free') return;
    const { shot, take, side, middle } = this.shotAt(t);
    if (shot === 'chase') this.chase(t, take, side, middle); else this.wideShot(shot);
    this.shot = shot;
    this.camera.lookAt(this.target);
  }
}

/** The outermost dominoes of a group: enough to frame it without testing them all. */
function outline(places) {
  const points = [];
  for (let k = 0; k < 48 && places.length; k++) {
    const c = Math.cos(k / 48 * 2 * Math.PI), s = Math.sin(k / 48 * 2 * Math.PI);
    const { x, z, y = 0 } = places.reduce((a, b) => (b.x * c + b.z * s > a.x * c + a.z * s ? b : a));
    points.push(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, y + DOMINO.height, z));
  }
  return { points, centre: new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3()) };
}
