import * as THREE from 'three';
import { createDominoes, DOMINO, PALETTE } from './domino.js';

const MARGIN = 14; // cm beyond the frame still drawn, so shadows don't pop at the edges

/** Draws a build: only dominoes in view, nearest first so hidden pixels are skipped. */
export class Crowd {
  constructor({ places, colours }) {
    this.count = places.length;
    this.mesh = createDominoes(this.count);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.seeds = this.mesh.geometry.getAttribute('seed');
    this.mesh.setColorAt(0, new THREE.Color());

    // Everything about a domino's place is fixed except its tilt about the front bottom edge.
    const d = DOMINO.depth / 2, c = new THREE.Color();
    this.toPivot = new THREE.Matrix4().makeTranslation(0, 0, -d);
    this.stands = places.map(({ x, z, yaw, y = 0 }) => new THREE.Matrix4().makeRotationY(yaw)
      .setPosition(x + Math.sin(yaw) * d, y, z + Math.cos(yaw) * d));
    this.matrices = new Float32Array(this.count * 16);
    this.colours = new Float32Array(this.count * 3);
    colours.forEach((name, i) => c.set(PALETTE[name]).toArray(this.colours, i * 3));
    this.centres = places.map(({ x, z, y = 0 }) => new THREE.Sphere(new THREE.Vector3(x, y + 2, z), MARGIN));
    this.distance = new Float32Array(this.count);
    for (let i = 0; i < this.count; i++) this.set(i, 0);
  }

  set(i, tilt) {
    m.copy(this.stands[i]).multiply(r.makeRotationX(tilt)).multiply(this.toPivot).toArray(this.matrices, i * 16);
  }

  arrange(camera) {
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const order = [], { mesh, seeds } = this;
    for (let i = 0; i < this.count; i++) {
      if (!frustum.intersectsSphere(this.centres[i])) continue;
      this.distance[i] = camera.position.distanceToSquared(this.centres[i].center);
      order.push(i);
    }
    order.sort((a, b) => this.distance[a] - this.distance[b]);
    const mats = mesh.instanceMatrix.array, cols = mesh.instanceColor.array;
    order.forEach((i, slot) => {
      for (let k = 0; k < 16; k++) mats[slot * 16 + k] = this.matrices[i * 16 + k];
      for (let k = 0; k < 3; k++) cols[slot * 3 + k] = this.colours[i * 3 + k];
      seeds.array[slot] = (i * 0.61803 % 1) * 40;
    });
    mesh.count = mesh.children[0].count = order.length;
    mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = seeds.needsUpdate = true;
  }
}

const m = new THREE.Matrix4(), r = new THREE.Matrix4(), frustum = new THREE.Frustum();
