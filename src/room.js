import * as THREE from 'three';

// What the plastic reflects: a bright room with tall windows, ceiling panels and a wood floor.
// Baked once into the environment map, so it costs nothing per frame.
export function createRoomEnvironment(renderer) {
  const s = new THREE.Scene();
  const box = (color, power, w, h, d, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    s.add(m);
  };
  box('#cfc8be', 0.55, 20, 10, 20, 0, 4, 0);          // walls
  box('#9a5a34', 0.45, 20, 0.1, 20, 0, -0.95, 0);     // floor
  box('#ffd9a8', 1.6, 5, 0.1, 9, 5, -0.85, 2);        // sunlight on the floor
  for (const z of [-6, -2, 2, 6]) box('#e8f1ff', 9, 0.1, 6, 2.6, -9.8, 3, z); // windows
  for (const x of [-5, 1, 7]) box('#fff6ea', 7, 2, 0.1, 9, x, 8.8, 0);        // ceiling panels
  box('#fff2e0', 4, 4, 6, 0.1, 5, 3, 9.8);            // doorway behind the camera
  const pmrem = new THREE.PMREMGenerator(renderer);
  const { texture } = pmrem.fromScene(s, 0.01);
  pmrem.dispose();
  return texture;
}
