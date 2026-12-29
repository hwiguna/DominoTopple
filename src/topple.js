import { DOMINO } from './domino.js';

const G = 981; // cm/s^2
const STEP = 1 / 480;
const ITERATIONS = 10;
const FLAT = Math.PI / 2;
const SLEEP_STEPS = 60;     // a fallen domino this long without moving is left out of the maths
const NEAR = 2;             // cm; contacts further apart than this can't matter within a step

/**
 * Chain-reaction physics for any branching arrangement of dominoes.
 * Each domino has a single degree of freedom: its tilt about its front bottom edge.
 * It can touch each domino it is linked to in these places (see measure()): its leading top
 * edge against that domino's back face; its front face against that domino's bottom back
 * edge, which rises off the floor as the domino goes over; or, when that domino stands
 * lower, its front face against that domino's top back edge.
 *
 * places: [{ x, z, yaw, y, flat }] centre of each base; a domino falls towards (sin yaw,
 *         cos yaw). y = height it stands at (default 0); flat = the tilt at which it comes
 *         to rest on whatever is in front of it (default: level floor).
 * links:  [[from, to]] who can strike whom, with from < to. Default: one line.
 */
export class Topple {
  constructor(places, links = places.slice(1).map((_, i) => [i, i + 1])) {
    const { width, height, depth } = DOMINO, n = places.length;
    this.count = n;
    this.tilt = new Float64Array(n);
    this.sin = new Float64Array(n);       // of the tilt, kept in step with it by lean()
    this.cos = new Float64Array(n);
    this.spin = new Float64Array(n);
    this.touched = new Float64Array(n);   // when each domino first moved
    this.quiet = new Uint8Array(n);       // steps without moving; SLEEP_STEPS = asleep
    this.listed = new Uint8Array(n);
    this.struck = new Uint8Array(n);
    this.flat = Float64Array.from(places, (p) => p.flat ?? FLAT);
    this.inertia = (height ** 2 + depth ** 2) / 3; // per unit mass, about the pivot edge

    links = [...links].sort((a, b) => a[0] - b[0]);
    const m = links.length;
    this.to = Int32Array.from(links, (l) => l[1]);
    this.from = Int32Array.from(links, (l) => l[0]);
    this.first = new Int32Array(n + 1);   // links of domino i are first[i] .. first[i + 1]
    for (const [a] of links) this.first[a + 1]++;
    for (let i = 0; i < n; i++) this.first[i + 1] += this.first[i];

    // Per link: usable gap along the struck domino's heading and along the striker's own
    // heading, and cos of the turn between them.
    this.gap = new Float64Array(m);
    this.ownGap = new Float64Array(m);
    this.turn = new Float64Array(m);
    this.rise = new Float64Array(m);      // how much higher the struck domino stands
    links.forEach(([i, j], l) => {
      const a = places[i], b = places[j], h = depth / 2;
      const dx = b.x + Math.sin(b.yaw) * h - a.x - Math.sin(a.yaw) * h;
      const dz = b.z + Math.cos(b.yaw) * h - a.z - Math.cos(a.yaw) * h;
      this.rise[l] = (b.y ?? 0) - (a.y ?? 0);
      const inner = width / 2 * Math.abs(Math.sin(b.yaw - a.yaw)); // on a bend the inner corner arrives first
      this.turn[l] = Math.cos(b.yaw - a.yaw);
      this.gap[l] = dx * Math.sin(b.yaw) + dz * Math.cos(b.yaw) - inner;
      this.ownGap[l] = dx * Math.sin(a.yaw) + dz * Math.cos(a.yaw) - inner;
    });

    // Which chain each domino belongs to: it carries on through one of the dominoes it
    // strikes, and every other branch starts a new chain.
    this.chain = new Int32Array(n).fill(-1);
    let chains = 0;
    for (let i = 0; i < n; i++) {
      if (this.chain[i] < 0) this.chain[i] = chains++;
      let carried = false;
      for (let l = this.first[i]; l < this.first[i + 1]; l++) {
        const j = this.to[l];
        if (this.chain[j] >= 0) continue;
        this.chain[j] = carried ? chains++ : this.chain[i];
        carried = true;
      }
    }

    // Contacts found this step.
    this.cLink = new Int32Array(m * 3);
    this.cGap = new Float64Array(m * 3);
    this.cA = new Float64Array(m * 3);
    this.cB = new Float64Array(m * 3);
    this.reset();
  }

  reset() {
    this.tilt.fill(0); this.sin.fill(0); this.cos.fill(1); this.spin.fill(0); this.quiet.fill(0); this.listed.fill(0); this.struck.fill(0);
    this.touched.fill(Infinity);
    this.fallen = 0;         // how many have been touched
    this.active = [];        // awake dominoes and those they could strike next, ascending
    this.toppling = 0;       // how many are in motion right now
    this.hits = [];          // { i, time, speed (cm/s), floor, toppling } since the caller last cleared this
    this.moved = [];         // dominoes whose tilt changed since the caller last cleared this
    this.time = this.debt = this.still = 0;
    this.running = this.done = false;
  }

  push(spin = 4) { this.list(0); this.spin[0] = spin; this.running = true; }

  lean(i, tilt) {
    this.tilt[i] = tilt; this.sin[i] = Math.sin(tilt); this.cos[i] = Math.cos(tilt);
  }

  list(i) {
    if (this.listed[i]) return;
    this.listed[i] = 1;
    this.active.push(i);
    this.unsorted = true;
  }

  /**
   * Contact across link l. Sets this.c, the clearance in cm (negative = overlap), and
   * this.ja / this.jb, how fast it changes with the striker's and the struck domino's tilt.
   */
  measure(l, kind) {
    const { height: h, depth: d } = DOMINO, turn = this.turn[l], rise = this.rise[l];
    const a = this.from[l], b = this.to[l];
    const ct = this.cos[a], st = this.sin[a], cp = this.cos[b], sp = this.sin[b];
    if (kind === 0) { // leading top edge, against the back face
      const reach = this.gap[l] - h * turn * st, up = h * ct - rise;
      this.c = cp * reach + up * sp - d;
      this.ja = -h * (turn * cp * ct + st * sp);
      this.jb = up * cp - sp * reach; // also how far up the back face it touches
      if (rise !== 0 && (this.jb > h || this.jb < 0)) this.c = Infinity; // passes over or under it
    } else if (kind === 1) { // front face, against the bottom back edge
      const reach = this.ownGap[l] - d * turn * cp;
      this.c = reach * ct - (d * sp + rise) * st;
      this.ja = -reach * st - (d * sp + rise) * ct;
      this.jb = d * (turn * sp * ct - cp * st);
      if (rise !== 0 && (this.ja > 0 || this.ja < -h)) this.c = Infinity; // beyond the end of the front face
    } else { // front face, against the top back edge of a domino standing lower
      const reach = this.ownGap[l] + turn * (h * sp - d * cp), up = rise + h * cp + d * sp;
      this.c = reach * ct - up * st;
      this.ja = -reach * st - up * ct;
      this.jb = turn * (h * cp + d * sp) * ct - (d * cp - h * sp) * st;
      if (this.ja > 0 || this.ja < -h) this.c = Infinity;
    }
  }

  /** Advance by dt seconds of simulated time. */
  advance(dt) {
    if (!this.running) return;
    this.debt += dt;
    while (this.debt >= STEP && this.running) { this.step(); this.debt -= STEP; }
  }

  step() {
    const { height: h, depth: d } = DOMINO;
    const { tilt, spin, quiet, first, from, to, active, inertia, flat, rise, cLink, cGap, cA, cB } = this;
    if (this.unsorted) { active.sort((a, b) => a - b); this.unsorted = false; }

    const floor = (i) => {
      if (tilt[i] <= 0 && spin[i] < 0) spin[i] = 0;
      if (tilt[i] >= flat[i] && spin[i] > 0) spin[i] = 0;
    };
    for (const i of active) {
      spin[i] += STEP * G / 2 * (h * this.sin[i] - d * this.cos[i]) / inertia;
      floor(i);
    }

    let n = 0;
    for (let k = active.length - 1; k >= 0; k--) {
      const i = active[k];
      for (let l = first[i]; l < first[i + 1]; l++) for (let kind = 0; kind < (rise[l] < 0 ? 3 : 2); kind++) {
        this.measure(l, kind);
        if (this.c > NEAR) continue;
        cLink[n] = l; cGap[n] = -Math.max(this.c, 0) / STEP; // look one step ahead, so a fast hit can't be missed
        cA[n] = this.ja; cB[n] = this.jb; n++;
      }
    }
    for (let k = 0; k < ITERATIONS; k++) for (let c = 0; c < n; c++) {
      const i = from[cLink[c]], j = to[cLink[c]], ja = cA[c], jb = cB[c];
      const closing = ja * spin[i] + jb * spin[j];
      if (closing >= cGap[c]) continue;
      if (!this.struck[j]) {
        this.struck[j] = 1;
        this.hits.push({ i: j, time: this.time, speed: -closing, floor: false, toppling: this.toppling });
      }
      const free = quiet[j] < SLEEP_STEPS ? 1 : 0; // a sleeping domino acts as solid ground
      const push = (cGap[c] - closing) / (ja * ja + jb * jb * free + 1e-9); // plastic on plastic: no bounce
      spin[i] += ja * push; floor(i);
      if (free) { spin[j] += jb * push; floor(j); }
    }

    let fastest = 0, asleep = false, toppling = 0;
    for (let k = active.length - 1; k >= 0; k--) {
      const i = active[k], before = tilt[i];
      this.lean(i, Math.min(flat[i], Math.max(0, before + spin[i] * STEP)));
      for (let pass = 0; pass < 3; pass++) for (let l = first[i]; l < first[i + 1]; l++)
        for (let kind = 0; kind < (rise[l] < 0 ? 3 : 2); kind++) { // remove leftover overlap
          this.measure(l, kind);
          if (this.c < 0) this.lean(i, Math.max(0, tilt[i] - this.c / this.ja));
        }
      const change = Math.abs(tilt[i] - before);
      if (tilt[i] === flat[i] && before < flat[i]) this.hits.push({ i, time: this.time, speed: spin[i] * h, floor: true, toppling: this.toppling });
      if (change > 0) this.moved.push(i);
      if (tilt[i] > 1e-4 && this.touched[i] === Infinity) {
        this.touched[i] = this.time; this.fallen++;
        for (let l = first[i]; l < first[i + 1]; l++) this.list(to[l]);
      }
      fastest = Math.max(fastest, change / STEP);
      if (change / STEP > 0.5) toppling++;
      quiet[i] = change < 1e-5 && tilt[i] > 0.9 ? quiet[i] + 1 : 0;
      if (quiet[i] >= SLEEP_STEPS) { spin[i] = 0; asleep = true; }
    }
    if (asleep) this.active = this.active.filter((i) => quiet[i] < SLEEP_STEPS);

    this.toppling = toppling;
    this.time += STEP;
    this.still = fastest < 0.05 ? this.still + 1 : 0;
    if (this.still > 40) { this.running = false; this.done = true; }
  }
}
