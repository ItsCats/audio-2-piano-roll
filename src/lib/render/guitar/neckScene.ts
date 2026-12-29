/**
 * The 3D guitar of the "Midnight neck" look, made in code (no model files): a tapered fretboard with frets,
 * dots, nut and strings, the headstock, a bit of the body, and the markers (gold discs, the ring that spreads
 * when a note is picked, the glow along a ringing string, the dark ring of the note to come).
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { FRETS, SCALE, fretX, halfWidth, noteX, stringZ } from './neckPath';

export const GOLD = '#ffb22e';
const GLOW = '#ffb84a';

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  return new THREE.CanvasTexture(c);
}

/** Wood grain: long, slightly wandering strokes (the same every time). */
function wood(base: string, dark: string, strokes: number, seed: number): THREE.CanvasTexture {
  let a = seed;
  const rnd = () => (a = (a * 16807) % 2147483647) / 2147483647;
  const t = canvasTexture(1024, 256, (g) => {
    g.fillStyle = base;
    g.fillRect(0, 0, 1024, 256);
    for (let i = 0; i < strokes; i++) {
      g.globalAlpha = 0.03 + rnd() * 0.1;
      g.strokeStyle = rnd() < 0.86 ? dark : '#ffdcb4';
      g.lineWidth = 0.4 + rnd() * 2.2;
      let y = rnd() * 256;
      g.beginPath();
      g.moveTo(0, y);
      for (let x = 0; x <= 1024; x += 64) g.lineTo(x, (y += (rnd() - 0.5) * 3));
      g.stroke();
    }
  });
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** A flat shape (x along the neck, y across it) with thickness, lying down. */
function plank(outline: (s: THREE.Shape) => void, depth: number, mat: THREE.Material, bevel: number): THREE.Mesh {
  const s = new THREE.Shape();
  outline(s);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 28 });
  g.rotateX(Math.PI / 2);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 40, p.getZ(i) / 9);
  return new THREE.Mesh(g, mat);
}

const UP = new THREE.Vector3(0, 1, 0);
/** Stretches a one-unit cylinder from a to b. */
function span(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
  const d = b.clone().sub(a);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.scale.y = d.length();
  m.quaternion.setFromUnitVectors(UP, d.normalize());
}

export interface Marker {
  disc: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  ring: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  glow: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  halo: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  next: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  nextRing: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
}

export interface NeckScene {
  scene: THREE.Scene;
  markers: Marker[];
  dispose(): void;
}

/** What the three.js renderer lights the scene with (made once per renderer). */
export function roomLight(gl: THREE.WebGLRenderer): THREE.Texture {
  const pm = new THREE.PMREMGenerator(gl);
  const room = new RoomEnvironment();
  const t = pm.fromScene(room, 0.04).texture;
  room.dispose();
  pm.dispose();
  return t;
}

export function buildNeck(strings: number, capo: number, light: THREE.Texture): NeckScene {
  const scene = new THREE.Scene();
  scene.environment = light;
  scene.environmentIntensity = 0.22;
  const std = (o: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial(o);
  const add = <T extends THREE.Object3D>(m: T): T => {
    scene.add(m);
    return m;
  };
  const hw = (x: number) => halfWidth(x, strings);
  const metal = std({ color: '#e4e0da', metalness: 1, roughness: 0.24 });
  const maple = std({ map: wood('#d3812b', '#7c3f0c', 150, 7), roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.25 });
  const end = fretX(FRETS) + 0.7;
  const w0 = hw(0);

  add(
    plank(
      (s) => {
        s.moveTo(0, -w0);
        s.lineTo(end, -hw(end));
        s.lineTo(end, hw(end));
        s.lineTo(0, w0);
      },
      0.55,
      std({ map: wood('#532a24', '#1a0808', 420, 11), roughness: 0.62 }),
      0,
    ),
  );
  const back = add(
    plank(
      (s) => {
        s.moveTo(-0.3, -w0 - 0.02);
        s.lineTo(end - 3, -hw(end) - 0.02);
        s.lineTo(end - 3, hw(end) + 0.02);
        s.lineTo(-0.3, w0 + 0.02);
      },
      1.7,
      maple,
      0.12,
    ),
  );
  back.position.y = -0.67;
  const k = w0 / 2.2;
  const head = add(
    plank(
      (s) => {
        s.moveTo(0, -w0 + 0.1);
        s.bezierCurveTo(-2.4, -2.2 * k, -2.6, -3.4 * k, -5, -3.3 * k);
        s.lineTo(-15.5, -2.3 * k);
        s.bezierCurveTo(-19.2, -1.9 * k, -20, 1.6 * k, -17.4, 3.1 * k);
        s.bezierCurveTo(-15.6, 4.1 * k, -7.4, 5.4 * k, -5.3, 5.2 * k);
        s.bezierCurveTo(-3.4, 5 * k, -3.2, 2.5 * k, 0, w0 - 0.1);
      },
      1.3,
      maple,
      0.16,
    ),
  );
  head.position.y = -0.5;
  const nut = add(new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.62, 2 * w0), std({ color: '#f3ead8', roughness: 0.35 })));
  nut.position.set(-0.26, 0.02, 0);
  for (let f = 1; f <= FRETS; f++) {
    const m = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 2 * hw(fretX(f)) - 0.18, 4, 10), metal));
    m.rotation.x = Math.PI / 2;
    m.position.set(fretX(f), 0.03, 0);
  }
  const dot = std({ color: '#e2d3c0', roughness: 0.25, clearcoat: 0.6 });
  const dotShape = new THREE.CylinderGeometry(0.33, 0.33, 0.02, 28);
  for (const f of [3, 5, 7, 9, 12, 15, 17, 19, 21, 24])
    for (const z of f % 12 === 0 ? [-w0 * 0.48, w0 * 0.48] : [0]) add(new THREE.Mesh(dotShape, dot)).position.set((fretX(f) + fretX(f - 1)) / 2, 0.011, z);
  if (capo > 0) {
    const x = noteX(capo);
    const bar = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 2 * hw(x) - 0.1, 6, 16), std({ color: '#2b2733', roughness: 0.4, metalness: 0.5 })));
    bar.rotation.x = Math.PI / 2;
    bar.position.set(x, 0.62, 0);
  }

  // strings: over the nut to their tuners, and on to the bridge
  const wound = std({ color: '#b9966a', metalness: 1, roughness: 0.35 });
  const woundFrom = strings <= 5 ? 1 : strings - 2;
  for (let s = 1; s <= strings; s++) {
    const r = (strings <= 5 ? 0.045 : 0.022) + 0.0088 * (s - 1);
    const mat = s >= woundFrom ? wound : metal;
    const a = new THREE.Vector3(-0.2, 0.3, stringZ(s, 0, strings));
    span(add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 8), mat)), a, new THREE.Vector3(SCALE, 0.62, stringZ(s, fretX(22), strings) * 1.04));
    const i = strings - s;
    const post = new THREE.Vector3(-4.3 - i * (11.3 / Math.max(1, strings - 1)), -0.05, (3.3 - i * 0.32) * k);
    span(add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 6), mat)), a, post);
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 1.1, 18), metal)).position.set(post.x, -0.1, post.z);
    const peg = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.9, 6, 12), metal));
    peg.rotation.z = Math.PI / 2;
    peg.scale.y = 0.8;
    peg.position.set(post.x, -1, (6.6 - i * 0.33) * k);
  }

  // the top of the body, seen when the hand is high up the neck
  const body = add(
    plank(
      (s) => {
        s.moveTo(48, -3.6);
        s.bezierCurveTo(45, -6, 40, -13, 45, -15);
        s.bezierCurveTo(51, -17, 57, -11.5, 64, -12.5);
        s.bezierCurveTo(74, -15, 88, -14, 87, 1);
        s.bezierCurveTo(86, 15, 75, 18, 66, 14.5);
        s.bezierCurveTo(58, 12, 52, 19, 43, 16.5);
        s.bezierCurveTo(37, 14.5, 42, 6, 48, 3.8);
      },
      4,
      std({ color: '#7b1f3c', roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.06, metalness: 0.35 }),
      0.7,
    ),
  );
  body.position.y = -1.5;
  for (const x of [52.6, 58.8]) add(new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.2, 2 * hw(x) + 1.4), std({ color: '#ece5da', roughness: 0.45 }))).position.set(x, -0.75, 0);
  add(new THREE.Mesh(new THREE.BoxGeometry(3.4, 1, 2 * hw(SCALE) + 1.6), metal)).position.set(SCALE + 1, -0.35, 0);

  scene.add(new THREE.HemisphereLight('#b9a0ff', '#2a1035', 0.5));
  const key = new THREE.DirectionalLight('#ffd9ae', 1.35);
  key.position.set(-20, 40, 18);
  scene.add(key);

  // markers, one per string
  const glowMap = canvasTexture(128, 64, (g) => {
    for (let y = 0; y < 64; y++) {
      const u = (y - 31.5) / 32;
      const a = Math.min(1, Math.exp(-u * u * 9) * 0.55 + Math.exp(-u * u * 140));
      const l = g.createLinearGradient(0, 0, 128, 0);
      l.addColorStop(0, `rgba(255,255,255,${a})`);
      l.addColorStop(0.55, `rgba(255,255,255,${a * 0.55})`);
      l.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = l;
      g.fillRect(0, y, 128, 1);
    }
  });
  const haloMap = canvasTexture(128, 128, (g) => {
    const l = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    l.addColorStop(0, 'rgba(255,255,255,.9)');
    l.addColorStop(0.35, 'rgba(255,255,255,.35)');
    l.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = l;
    g.fillRect(0, 0, 128, 128);
  });
  const flat = (o: THREE.MeshBasicMaterialParameters) => new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, depthWrite: false, ...o });
  const light2 = (map: THREE.Texture) => flat({ map, color: GLOW, blending: THREE.AdditiveBlending });
  const laid = (m: THREE.Mesh) => {
    m.rotation.x = -Math.PI / 2;
  };
  const discShape = new THREE.CylinderGeometry(0.66, 0.66, 0.16, 40);
  const ringShape = new THREE.RingGeometry(0.93, 1, 48);
  const nextShape = new THREE.CylinderGeometry(0.58, 0.58, 0.1, 40);
  const nextRingShape = new THREE.RingGeometry(0.56, 0.64, 48);
  const plane = new THREE.PlaneGeometry(1, 1);
  const markers = Array.from({ length: strings }, (): Marker => {
    const m: Marker = {
      disc: new THREE.Mesh(discShape, new THREE.MeshBasicMaterial({ color: GOLD, toneMapped: false })),
      ring: new THREE.Mesh(ringShape, flat({ color: GOLD })),
      glow: new THREE.Mesh(plane, light2(glowMap)),
      halo: new THREE.Mesh(plane, light2(haloMap)),
      next: new THREE.Mesh(nextShape, flat({ color: '#1a0a18' })),
      nextRing: new THREE.Mesh(nextRingShape, flat({ color: '#ffe9cf' })),
    };
    for (const p of [m.ring, m.glow, m.halo, m.nextRing]) laid(p);
    m.glow.renderOrder = m.halo.renderOrder = 1;
    m.ring.renderOrder = 3;
    for (const p of Object.values(m)) scene.add(p);
    return m;
  });
  return {
    scene,
    markers,
    dispose() {
      const seen = new Set<{ dispose(): void }>();
      scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        seen.add(o.geometry);
        const mat = o.material as THREE.MeshStandardMaterial;
        if (mat.map) seen.add(mat.map);
        seen.add(mat);
      });
      for (const d of seen) d.dispose();
    },
  };
}
