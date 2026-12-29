import * as THREE from 'three';

const GAP = 0.05; // cm between neighbours, so each step reads as its own block

/** The wooden steps and bridge that raised dominoes stand on, in one draw call. */
export function createBlocks(blocks) {
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ roughness: 0.6, envMapIntensity: 0.9 }), blocks.length);
  const m = new THREE.Matrix4(), size = new THREE.Vector3(), c = new THREE.Color();
  blocks.forEach(({ x, z, yaw, width, length, height, base = 0 }, i) => {
    m.makeRotationY(yaw).scale(size.set(width, height - base, length - GAP)).setPosition(x, (height + base) / 2, z);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.set('#d8bd92').multiplyScalar(0.93 + 0.12 * ((i * 0.618) % 1)));
  });
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}
