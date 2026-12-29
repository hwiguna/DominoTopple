import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createFloor } from './floor.js';
import { createRoomEnvironment } from './room.js';

// Renderer, light, floor and camera shared by every page.
export const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(renderer.domElement);

export const scene = new THREE.Scene();
scene.background = new THREE.Color('#d9d5ce');
scene.fog = new THREE.Fog('#d9d5ce', 250, 1100);
scene.environment = createRoomEnvironment(renderer);
scene.environmentIntensity = 0.6;

const sun = new THREE.DirectionalLight('#fff1dd', 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.radius = 7;
scene.add(sun, sun.target, createFloor(renderer));

export const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 3000);
export const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2 - 0.02;
controls.minDistance = 5;
controls.maxDistance = 900;

/** Cover a circle of this radius (cm) around a point on the floor with the shadow map. */
export function lightArea(r, x = 0, z = 0) {
  const s = sun.shadow.camera, snap = r / 16; // move in whole steps so shadow edges don't crawl
  x = Math.round(x / snap) * snap; z = Math.round(z / snap) * snap;
  if (s.right !== r) {
    s.left = s.bottom = -r; s.right = s.top = r; s.near = 1; s.far = r * 6;
    s.updateProjectionMatrix();
    sun.shadow.normalBias = r / 700;
  }
  sun.target.position.set(x, 0, z);
  sun.position.set(-0.55, 0.85, 0.6).normalize().multiplyScalar(r * 3).add(sun.target.position);
}

export function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
