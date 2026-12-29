import * as THREE from 'three';

const TYPICAL = 90;        // cm/s; impact speed that plays at full level
const CLOSE = 15;          // cm; at or inside this distance a hit is at full level
const FALLOFF = 0.62;      // gentler than real life, so overviews stay audible
const ROOM_FALLOFF = 0.42; // the room's echo fades less with distance than the hit itself
const MAX_PER_FRAME = 48;

/*
 * The crowd rule: how rich and how loud the sound is follows how many dominoes are toppling.
 * One chain keeps about 9 in motion, so crowd = toppling / 9 is how many chains' worth there
 * are. At 1 nothing below applies. As it grows, each chain drifts out of step with the
 * others, takes on its own timbre and level, and everything swells.
 */
const ONE_CHAIN = 9;
const FULL_VARIETY = 6;    // chains at which timing and timbre are as varied as they get
const LOOSE = 0.02;        // seconds chains can drift apart: about one domino's worth
const SWELL = 0.25;        // loudness grows with crowd ** this, on top of there being more clicks
// A crowd also dies away instead of stopping dead: the room rings on, and the pile shuffles
// as it settles.
const HALL = 0.65;         // how loud the ringing is
const HALL_FADE = 0.4;     // seconds for it to fall to about a third
const SETTLE = 0.3;        // share of strikes followed by a late, quiet settling click...
const SETTLE_TIME = 0.45;  // ...this many seconds later on average, few of them much later
const SETTLE_MOST = 4;     // settling clicks started per frame at most
const VOICES = 8;          // different timbres; voice 0 is the plain tone

/*
 * Real toppling is noise, not notes: broadband ticks a few milliseconds long, with a narrow
 * plastic "clack" near 5 kHz, and several small contacts per domino rather than one.
 * These are levels in dB per third-octave band, measured from recordings of plain in-line
 * toppling (no walls, towers or fields). The clicks are synthesized from them.
 */
const BANDS = [200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500];
const PLACES = {
  spiral: [-24, -20, -19, -18, -20, -17, -15, -12, -11, -8, -9, -9, -11, -12, -9, -15, -15, -19, -21],
  labyrinth: [-44, -39, -33, -31, -25, -22, -17, -13, -12, -15, -17, -16, -15, -14, -5, -7, -11, -11, -11],
  zigzag: [-34, -35, -31, -32, -28, -22, -22, -21, -19, -16, -15, -15, -14, -15, -3, -10, -16, -9, -10],
};

// Zigzag is the default.
// pitch: multiplies every frequency. tone: dB per octave, + brighter, - darker.
// length: multiplies how long each tick lasts. chatter: how much the small extra contacts add.
export const TONES = {
  Spiral: { place: 'spiral', pitch: 1, tone: 0, length: 1, chatter: 1, echo: 0.06 },
  Labyrinth: { place: 'labyrinth', pitch: 1, tone: 0, length: 1, chatter: 1, echo: 0.06 },
  Zigzag: { place: 'zigzag', pitch: 1, tone: 0, length: 1, chatter: 1, echo: 0.06 },
};
const KEY = 'domino-tone-2';
export function loadTone() {
  try { return { ...TONES.Zigzag, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { ...TONES.Zigzag }; }
}
export const saveTone = (tone) => localStorage.setItem(KEY, JSON.stringify(tone));

const CONTACTS = 7;        // small contacts after each strike...
const SPREAD = 0.02;       // ...over about the time the wave takes to pass one domino, in seconds

/** One tick: a cloud of short-lived partials that together have the measured spectrum. */
function tick(sr, { place, pitch, tone, length }) {
  const n = Math.floor(sr * 0.06 * Math.max(0.5, length)), d = new Float32Array(n);
  BANDS.forEach((band, b) => {
    const decay = (0.0046 + 0.0063 * Math.min(1, 800 / band)) * length; // low bands linger a little longer
    const level = 10 ** ((PLACES[place][b] + tone * Math.log2(band / 2500)) / 20) / Math.sqrt(decay);
    for (let k = 0; k < 7; k++) {
      const f = band * pitch * 2 ** ((Math.random() - 0.5) / 3);
      if (f > sr * 0.45) continue;
      const w = 2 * Math.PI * f / sr, c = 2 * Math.cos(w), fade = Math.exp(-1 / (decay * sr));
      let phase = Math.random() * 2 * Math.PI, y1 = Math.sin(phase - w), y2 = Math.sin(phase - 2 * w), a = level;
      for (let i = 0; i < n; i++) { const y = c * y1 - y2; y2 = y1; y1 = y; d[i] += a * y; a *= fade; }
    }
  });
  let energy = 0;
  for (let i = 0; i < n; i++) { d[i] *= Math.min(1, i / (sr * 0.00015)) * Math.min(1, (n - i) / (sr * 0.004)); energy += d[i] ** 2; }
  const scale = Math.sqrt(sr * 0.004 / energy) * 0.35;
  return d.map((v) => v * scale);
}

/** Everything one domino does: the strike, then the small contacts as it slides down the next. */
function dominoBuffer(ctx, ticks, { chatter }, stretch) {
  const sr = ctx.sampleRate, spread = SPREAD * stretch, n = Math.floor(sr * (spread + 0.035)) + ticks[0].length;
  const buffer = ctx.createBuffer(1, n, sr), d = buffer.getChannelData(0);
  const add = (at, gain) => {
    const t = ticks[Math.floor(Math.random() * ticks.length)], o = Math.floor(at * sr);
    for (let i = 0; i < t.length && o + i < n; i++) d[o + i] += t[i] * gain;
  };
  add(0, 1);
  for (let k = 0; k < CONTACTS; k++) {
    const u = Math.random();
    add(0.002 + u * spread, chatter * (0.28 + 0.95 * Math.random() ** 2) * (1 - 0.4 * u) * (Math.random() < 0.5 ? -1 : 1));
  }
  return buffer;
}

/** Echo of a room: noise that dies away, taking fade seconds to fall to about a third. */
function roomEcho(ctx, fade, brightness) {
  const sr = ctx.sampleRate, n = Math.floor(sr * fade * 5.5), b = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let low = 0;
    for (let i = 0; i < n; i++) {
      const age = i / sr / fade;
      low += brightness / (1 + age * 0.4) * (Math.random() * 2 - 1 - low); // soft furnishings eat the highs, more as it fades
      d[i] = i < sr * 0.006 ? 0 : low * Math.exp(-age) * (1 - i / n);
    }
  }
  return b;
}

export class Sound {
  /** ctx: an AudioContext, created from a click so the browser allows it to play. */
  constructor(ctx, tone = loadTone()) {
    this.ctx = ctx;
    this.tone = tone;
    const pick = (a, b) => a + Math.random() * (b - a);
    this.voices = Array.from({ length: VOICES }, (_, v) => {
      const even = v ? (v - 1) / (VOICES - 2) * 2 - 1 : 0, shuffled = v ? ((v * 3) % 7) / 3 - 1 : 0; // -1..1
      const own = {
        ...tone, pitch: tone.pitch * 2 ** (even * 0.4), tone: tone.tone + shuffled * 2.5,
        length: tone.length * 2 ** (-shuffled * 0.5),
      };
      return Array.from({ length: v ? 10 : 24 }, () => tick(ctx.sampleRate, own));
    });
    const low = { ...tone, pitch: tone.pitch * 0.6, length: tone.length * 2 };
    const lowTicks = Array.from({ length: 6 }, () => tick(ctx.sampleRate, low));
    this.slaps = Array.from({ length: 4 }, () => dominoBuffer(ctx, lowTicks, tone, 1));
    this.banks = new Map();

    this.master = ctx.createGain();
    this.master.gain.value = 0.5;
    const limiter = ctx.createDynamicsCompressor(); // only catches pile-ups
    limiter.threshold.value = -8; limiter.ratio.value = 12; limiter.attack.value = 0.002; limiter.release.value = 0.12;
    this.master.connect(limiter).connect(ctx.destination);
    this.air = ctx.createBiquadFilter(); // distance dulls the highs
    this.air.type = 'lowpass';
    this.air.connect(this.master);
    this.room = ctx.createConvolver();
    this.room.buffer = roomEcho(ctx, 0.13, 0.35);
    this.room.connect(this.master);
    this.hall = ctx.createConvolver(); // the bigger ring a crowd sets off
    this.hall.buffer = roomEcho(ctx, HALL_FADE, 0.6);
    this.hallLevel = ctx.createGain();
    this.hallLevel.gain.value = HALL;
    this.hall.connect(this.hallLevel).connect(this.master);

    // Settling clicks share three places from left to right.
    this.settleRing = ctx.createGain();
    this.settleRing.connect(this.hall);
    this.settlers = [-0.5, 0, 0.5].map((side) => {
      const pan = ctx.createStereoPanner();
      pan.pan.value = side;
      pan.connect(this.air);
      return pan;
    });

    // Where each frame's clicks are added together: left, right, and what goes to the echoes.
    this.mix = [0, 1, 2].map(() => new Float32Array(ctx.sampleRate));
  }

  /** Clicks for a playback speed: in slow motion the small contacts spread out too. */
  bank(rate, voice = 0) {
    const stretch = Math.min(3, Math.max(1, Math.round(2 / rate) / 2)), key = voice + VOICES * stretch * 2;
    if (!this.banks.has(key))
      this.banks.set(key, Array.from({ length: voice ? 12 : 32 }, () => dominoBuffer(this.ctx, this.voices[voice], this.tone, stretch)));
    return this.banks.get(key);
  }

  set muted(on) { this.master.gain.setTargetAtTime(on ? 0 : 0.5, this.ctx.currentTime, 0.02); }

  /**
   * Play the hits of one frame. since = topple time at the start of the frame, rate = playback
   * speed: together they spread the clicks across the frame at the moments they happened.
   *
   * The clicks are added up here and handed over as one sound. Giving the browser a voice per
   * click takes longer than real time when a picture falls, which is heard as gaps.
   */
  play(hits, { since, rate, camera, places, chain, at = this.ctx.currentTime + 0.01 }) {
    if (!hits.length) return;
    let boost = 1;
    if (hits.length > MAX_PER_FRAME) { // too many to tell apart: keep the total loudness, not every voice
      boost = Math.min(2, Math.sqrt(hits.length / MAX_PER_FRAME));
      hits = [...hits].sort((a, b) => b.speed - a.speed).slice(0, MAX_PER_FRAME);
    }
    const sr = this.ctx.sampleRate, [left, right, send] = this.mix, settling = [];
    let nearest = Infinity, end = 0, varied = 0;
    for (const { i, time, speed, floor, toppling } of hits) {
      v.set(places[i].x, 2, places[i].z);
      const distance = v.distanceTo(camera.position);
      nearest = Math.min(nearest, distance);
      const side = THREE.MathUtils.clamp(v.applyMatrix4(camera.matrixWorldInverse).x / distance * 1.2, -0.85, 0.85);
      const strength = Math.min(1.5, (speed / TYPICAL) ** 0.8) * (0.8 + Math.random() * 0.4) * boost * (floor ? 0.8 : 1);
      const far = Math.max(1, distance / CLOSE);

      const crowd = Math.max(1, toppling / ONE_CHAIN), own = chain ? chain[i] : 0;
      const variety = Math.min(1, (crowd - 1) / (FULL_VARIETY - 1));
      const late = variety * LOOSE * (0.7 * hash(own, 1) + 0.3 * Math.random());
      const level = crowd ** SWELL * 10 ** (variety * (hash(own, 2) - 0.5) * 8 / 20);
      const voice = hash(own, 3) < variety ? 1 + Math.floor(hash(own, 4) * (VOICES - 1)) : 0;
      varied += variety / hits.length;

      const bank = floor ? this.slaps : this.bank(rate, voice);
      const click = bank[Math.floor(Math.random() * bank.length)].getChannelData(0);
      const wait = Math.max(0, time - since) / rate + late / Math.max(rate, 0.35), start = Math.floor(wait * sr);
      const direct = strength * level * far ** -FALLOFF, ring = strength * level * far ** -ROOM_FALLOFF;
      const turn = (side + 1) * Math.PI / 4, l = direct * Math.cos(turn), r = direct * Math.sin(turn);
      const n = Math.min(click.length, send.length - start);
      for (let k = 0, o = start; k < n; k++, o++) {
        const x = click[k];
        left[o] += x * l; right[o] += x * r; send[o] += x * ring;
      }
      end = Math.max(end, start + n);
      if (Math.random() < SETTLE * variety) settling.push({ wait, voice, side, direct });
    }

    const play = (...channels) => {
      const buffer = this.ctx.createBuffer(channels.length, end, sr), source = this.ctx.createBufferSource();
      channels.forEach((c, k) => { buffer.copyToChannel(c.subarray(0, end), k); c.fill(0, 0, end); });
      source.buffer = buffer;
      source.start(at);
      return source;
    };
    if (end > 0) {
      play(left, right).connect(this.air);
      const echoes = play(send);
      for (const [room, amount] of [[this.room, this.tone.echo], [this.hall, varied]]) {
        if (!amount) continue;
        const gain = this.ctx.createGain();
        gain.gain.value = amount;
        echoes.connect(gain).connect(room);
      }
    }

    const fewer = Math.max(1, Math.sqrt(settling.length / SETTLE_MOST));
    for (const { wait, voice, side, direct } of settling.slice(0, SETTLE_MOST)) {
      const source = this.ctx.createBufferSource(), quiet = this.ctx.createGain(), bank = this.bank(1, voice);
      const later = -Math.log(1 - Math.random() * 0.98) * SETTLE_TIME;
      source.buffer = bank[Math.floor(Math.random() * bank.length)];
      source.playbackRate.value = 0.85 + Math.random() * 0.3;
      quiet.gain.value = direct * fewer * (0.15 + 0.35 * Math.random()) * Math.exp(-later / SETTLE_TIME / 3);
      source.connect(quiet).connect(this.settlers[side < -0.2 ? 0 : side > 0.2 ? 2 : 1]);
      quiet.connect(this.settleRing);
      source.start(at + wait + later);
    }
    this.settleRing.gain.setValueAtTime(Math.max(1, nearest / CLOSE) ** (FALLOFF - ROOM_FALLOFF), at);
    this.air.frequency.setValueAtTime(THREE.MathUtils.clamp(18000 * (CLOSE / nearest) ** 0.15, 9000, 18000), at);
  }
}

const v = new THREE.Vector3();

/** A fixed random number from 0 to 1 for each chain and purpose. */
const hash = (n, salt) => { const x = Math.sin(n * 127.1 + salt * 311.7) * 43758.5453; return x - Math.floor(x); };
