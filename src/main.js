import { createBlocks } from './blocks.js';
import { Cameras } from './cameras.js';
import { Crowd } from './crowd.js';
import { BUILDS } from './layout.js';
import { Sound } from './sound.js';
import { Topple } from './topple.js';
import { camera, controls, lightArea, renderer, resize, scene } from './stage.js';

// ?build=line shows a short plain line instead, for trying things out.
const build = new URLSearchParams(location.search).get('build') === 'line' ? BUILDS.line() : BUILDS.masterpiece();
const topple = new Topple(build.places, build.links);
const crowd = new Crowd(build);
const cameras = new Cameras(camera, build);
scene.add(crowd.mesh);
if (build.blocks?.length) scene.add(createBlocks(build.blocks));

const go = document.querySelector('#go'), slow = document.querySelector('#slow');
const audible = document.querySelector('#sound');
const shots = [...document.querySelectorAll('#shots button')];
let sound = null; // made on the first click, as browsers require
function wakeSound() {
  if (!audible.checked) { if (sound) sound.muted = true; return; }
  sound ??= new Sound(new AudioContext());
  sound.ctx.resume();
  sound.muted = false;
}
audible.onchange = wakeSound;

let clock = null; // topple time; null = standing, negative = counting in, 0 = first push

go.onclick = () => {
  wakeSound();
  if (clock === null) clock = cameras.plan(slow.checked);
  else {
    clock = null;
    topple.reset();
    for (let i = 0; i < crowd.count; i++) crowd.set(i, 0);
  }
  go.textContent = clock === null ? 'Topple' : 'Stand up';
};

function setMode(mode) {
  cameras.mode = mode;
  shots.forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === mode));
}
shots.forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
controls.addEventListener('start', () => setMode('free')); // grabbing the view takes over from the current shot

renderer.setPixelRatio(Math.min(devicePixelRatio, build.places.length > 500 ? 1.25 : 2));
resize();
setMode('auto');
const extent = Math.max(...build.places.map((p) => Math.hypot(p.x, p.z))) + 8;

function advance(dt) {
  let heard = null;
  if (clock !== null) {
    const rate = cameras.rate(clock, slow.checked), step = dt * rate, since = topple.time;
    clock += step;
    if (clock >= 0 && !topple.running && !topple.done) topple.push();
    if (topple.running) {
      topple.advance(step);
      for (const i of topple.moved) crowd.set(i, topple.tilt[i]);
      topple.moved.length = 0;
      heard = { since, rate };
    }
  }
  cameras.update(clock, dt);
  camera.updateMatrixWorld();
  if (heard && sound && audible.checked) sound.play(topple.hits, { ...heard, camera, places: build.places, chain: topple.chain });
  topple.hits.length = 0;
  if (cameras.mode === 'free') controls.update(); else controls.target.copy(cameras.target);
}

function draw() {
  // Sharp shadows where the camera is looking when close, the whole build when far.
  const { x, z } = controls.target, far = camera.position.distanceTo(controls.target);
  if (far < 60 && extent > 60) lightArea(60, x, z); else lightArea(extent);
  scene.fog.near = Math.max(250, far * 1.4);
  scene.fog.far = Math.max(1100, far * 4);
  crowd.arrange(camera);
  renderer.render(scene, camera);
}

// If the graphics chip can't hold 30 fps, trade resolution for smoothness.
let frames = 0, spent = 0;
function keepPace(ms) {
  if (ms > 200) return; // a stall, not a slow frame
  spent += ms;
  if (++frames < 20) return;
  const ratio = renderer.getPixelRatio();
  if (spent / frames > 36 && ratio > 0.7) renderer.setPixelRatio(Math.max(0.7, ratio * 0.85));
  frames = spent = 0;
}

let last = performance.now();
renderer.setAnimationLoop((now) => {
  if (!window.app.paused) {
    advance(Math.min((now - last) / 1000, 0.1)); // don't jump after a stall
    keepPace(now - last);
  }
  last = now;
  draw();
});

// For stepping through the film from the console.
window.app = { get sound() { return sound; }, build, renderer, scene, camera, controls, topple, crowd, cameras, advance, draw, paused: false, get clock() { return clock; } };
