import * as THREE from 'three';

const TILE_CM = 96;

// Wood-strip laminate painted once into a canvas, so there is nothing to download.
function woodTexture(anisotropy) {
  const S = 2048, rows = 12, h = S / rows;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  let seed = 7;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  for (let row = 0; row < rows; row++) {
    const joints = [r() * S * 0.3, S * (0.4 + r() * 0.15), S * (0.75 + r() * 0.2)];
    for (let j = 0; j < 3; j++) {
      const x0 = joints[j], x1 = j < 2 ? joints[j + 1] : joints[0] + S, w = x1 - x0;
      const hue = 23 + r() * 4, sat = 33 + r() * 6, lit = 42 + r() * 6;
      const lines = Array.from({ length: 200 }, () => ({
        y: r() * h, a: r() * 0.1, lw: 0.4 + r() * 1.4, amp: r() * 5, ph: r() * 6, dark: r() < 0.7,
      }));
      const pores = Array.from({ length: 700 }, () => ({ x: r(), y: r() * h, l: 6 + r() * 26 }));
      for (const off of [0, -S]) { // draw twice so the tile wraps
        g.save();
        g.beginPath(); g.rect(x0 + off, row * h, w, h); g.clip();
        g.translate(x0 + off, row * h);
        g.fillStyle = `hsl(${hue} ${sat}% ${lit}%)`;
        g.fillRect(0, 0, w, h);
        for (const l of lines) {
          g.strokeStyle = l.dark ? `rgba(70,30,10,${l.a})` : `rgba(255,205,150,${l.a})`;
          g.lineWidth = l.lw;
          g.beginPath();
          for (let x = 0; x <= w + 24; x += 24)
            g.lineTo(x, l.y + Math.sin(x * 0.006 + l.ph) * l.amp + Math.sin(x * 0.017 + l.ph * 2) * 1.2);
          g.stroke();
        }
        g.fillStyle = 'rgba(60,28,12,.28)'; // pores
        for (const p of pores) g.fillRect(p.x * w, p.y, p.l, 1);
        g.fillStyle = 'rgba(40,18,8,.45)';
        g.fillRect(0, 0, w, 1.5); g.fillRect(0, 0, 1.5, h);
        g.restore();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  return t;
}

export function createFloor(renderer, size = 3000) {
  const map = woodTexture(Math.min(6, renderer.capabilities.getMaxAnisotropy()));
  map.repeat.setScalar(size / TILE_CM);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshStandardMaterial({ map, roughness: 0.42, envMapIntensity: 0.75 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  return floor;
}
