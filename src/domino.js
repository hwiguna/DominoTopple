import * as THREE from 'three';

// Units are centimetres. Real toppling dominoes are about 48 x 24 x 7.5 mm.
export const DOMINO = { width: 2.4, height: 4.8, depth: 0.75, bevel: 0.07 };

export const PALETTE = {
  red: '#c4161c', orange: '#f0600a', yellow: '#f7b90a', green: '#2f9e2b',
  aqua: '#129fce', blue: '#123fae', lavender: '#7f63c4', magenta: '#8a1238',
  white: '#e9e7e1', black: '#17181b', wood: '#c89a5b',
};

/**
 * Rounded box: 96 vertices, 108 triangles.
 * Each side is a 3x3 grid whose outer cells wrap halfway round the edge, with true
 * rounded normals, so the sides stay flat and the edges catch a highlight.
 * Origin is the centre of the base; the domino falls along +/-Z.
 */
export function createDominoGeometry({ width, height, depth, bevel } = DOMINO) {
  const half = [width / 2, height / 2, depth / 2];
  const core = half.map((h) => h - bevel);
  const pos = [], nor = [], idx = [];
  const lines = (k) => [-half[k], -core[k], core[k], half[k]];

  for (let a = 0; a < 3; a++) for (const side of [-1, 1]) {
    const b = (a + 1) % 3, c = (a + 2) % 3, base = pos.length / 3;
    for (const pb of lines(b)) for (const pc of lines(c)) {
      const p = []; p[a] = side * half[a]; p[b] = pb; p[c] = pc;
      const q = p.map((v, k) => THREE.MathUtils.clamp(v, -core[k], core[k]));
      const n = p.map((v, k) => v - q[k]), len = Math.hypot(...n);
      for (let k = 0; k < 3; k++) { pos.push(q[k] + n[k] / len * bevel); nor.push(n[k] / len); }
    }
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const v = base + i * 4 + j;
      if (side > 0) idx.push(v, v + 4, v + 5, v, v + 5, v + 1);
      else idx.push(v, v + 5, v + 4, v, v + 1, v + 5);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  g.translate(0, half[1], 0);
  return g;
}

/**
 * Glossy moulded plastic with no textures. Two cheap shader touches do the work:
 *  - a faint waviness in the normal, so reflections wobble like real ABS
 *    (the per-domino seed shifts it, so no two match)
 *  - darkening by world height, which grounds the domino in any pose
 */
export function createDominoMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.24, metalness: 0, envMapIntensity: 1 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float seed;
        varying vec3 vLocal; varying float vWorldY; varying float vSeed;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 dPos = vec4(transformed, 1.0);
        vSeed = seed;
        #ifdef USE_INSTANCING
          dPos = instanceMatrix * dPos;
        #endif
        vLocal = position;
        vWorldY = (modelMatrix * dPos).y;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vLocal; varying float vWorldY; varying float vSeed;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 w = vLocal + vSeed;
        normal = normalize(normal + 0.012 * vec3(
          sin(w.y * 2.3 + w.x * 1.1), sin(w.x * 3.1 + w.y * 0.9), sin(w.y * 1.7 - w.x * 2.0)));`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        float ground = mix(0.45, 1.0, smoothstep(-0.1, 1.3, vWorldY));
        reflectedLight.indirectDiffuse *= ground;
        reflectedLight.indirectSpecular *= ground;`);
  };
  return m;
}

/**
 * Soft contact shadow: one quad per domino, sized in the shader from the domino's own
 * matrix, so it follows the footprint as the domino tips over.
 */
function createContactShadows(dominoes) {
  const { width, height, depth } = DOMINO;
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: { half3: { value: new THREE.Vector3(width / 2, height / 2, depth / 2) } },
    vertexShader: `
      uniform vec3 half3; varying vec2 vP; varying vec2 vExt; varying float vA;
      const float R = 1.3;
      void main() {
        vec3 X = instanceMatrix[0].xyz, Y = instanceMatrix[1].xyz, Z = instanceMatrix[2].xyz;
        vec3 c = instanceMatrix[3].xyz + Y * half3.y;
        vec2 a = normalize(X.xz + vec2(1e-5, 0.0)), b = vec2(-a.y, a.x);
        vExt = vec2(
          abs(dot(X.xz, a)) * half3.x + abs(dot(Y.xz, a)) * half3.y + abs(dot(Z.xz, a)) * half3.z,
          abs(dot(X.xz, b)) * half3.x + abs(dot(Y.xz, b)) * half3.y + abs(dot(Z.xz, b)) * half3.z);
        vP = position.xy * (vExt + R);
        vA = 0.7 * (1.0 - abs(Y.y) * sqrt(max(0.0, 1.0 - Y.y * Y.y))); // weaker mid-fall
        vec2 g = c.xz + a * vP.x + b * vP.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(g.x, 0.01, g.y, 1.0);
      }`,
    fragmentShader: `
      varying vec2 vP; varying vec2 vExt; varying float vA;
      void main() {
        float d = clamp(1.0 - length(max(abs(vP) - vExt, 0.0)) / 1.3, 0.0, 1.0);
        gl_FragColor = vec4(0.05, 0.02, 0.01, vA * d * d * d);
      }`,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), material, dominoes.count);
  mesh.instanceMatrix = dominoes.instanceMatrix; // shared, never updated separately
  mesh.frustumCulled = false;
  return mesh;
}

/** Any number of dominoes in two draw calls. Set poses with setMatrixAt, colours with setColorAt. */
export function createDominoes(count) {
  const mesh = new THREE.InstancedMesh(createDominoGeometry(), createDominoMaterial(), count);
  mesh.geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(
    Float32Array.from({ length: count }, (_, i) => (i * 0.61803 % 1) * 40), 1));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.add(createContactShadows(mesh));
  return mesh;
}
