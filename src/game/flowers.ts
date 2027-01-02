import * as THREE from 'three';
import { clamp, hashInt, lerp, mulberry32, smoothstep } from './noise';
import { FLOWER_KINDS, regionBlendAt } from './regions';
import { isExcluded, type Exclusion } from './grass';
import type { QualitySettings } from './quality';
import { gradientAt, heightAt } from './terrain';

type RGB = [number, number, number];
type FlowerType = 'poppy' | 'daisy' | 'blue' | 'purple';
const TYPES: FlowerType[] = ['poppy', 'daisy', 'blue', 'purple'];

function col(hex: string): RGB {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

const STEM_DARK = col('#2d5226');
const STEM_MID = col('#47762f');
const STEM_LIGHT = col('#6a9a3e');
const LEAF_DARK = col('#3a652f');
const LEAF_MID = col('#54833a');
const LEAF_LIGHT = col('#6d9a45');

class FlowerBuilder {
  readonly pos: number[] = [];
  readonly col: number[] = [];

  private tri(a: number[], b: number[], c: number[], ca: RGB, cb: RGB, cc: RGB): void {
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.col.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  }

  addStem(height: number, shiftX = 0.025, shiftZ = 0.012): void {
    const w = 0.022;
    for (let plane = 0; plane < 2; plane++) {
      const px = plane === 0 ? 1 : 0;
      const pz = plane === 0 ? 0 : 1;
      const b0: number[] = [-w * px, -0.06, -w * pz];
      const b1: number[] = [w * px, -0.06, w * pz];
      const t0: number[] = [shiftX - w * 0.6 * px, height, shiftZ - w * 0.6 * pz];
      const t1: number[] = [shiftX + w * 0.6 * px, height, shiftZ + w * 0.6 * pz];
      this.tri(b0, t0, b1, STEM_DARK, STEM_MID, STEM_DARK);
      this.tri(b1, t0, t1, STEM_DARK, STEM_MID, STEM_LIGHT);
    }
  }

  addLeaf(yBase: number, yTip: number, phi: number, length: number, width: number): void {
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    const base: number[] = [0.015 * c, yBase, 0.015 * s];
    const left: number[] = [c * length * 0.46 - s * width, yBase + (yTip - yBase) * 0.55, s * length * 0.46 + c * width];
    const right: number[] = [c * length * 0.46 + s * width, yBase + (yTip - yBase) * 0.55, s * length * 0.46 - c * width];
    const tip: number[] = [c * length, yTip, s * length];
    this.tri(base, left, tip, LEAF_DARK, LEAF_LIGHT, LEAF_LIGHT);
    this.tri(base, tip, right, LEAF_DARK, LEAF_LIGHT, LEAF_MID);
  }

  addPetal(
    cx: number,
    cy: number,
    cz: number,
    phi: number,
    r0: number,
    r1: number,
    halfWidth: number,
    w0: number,
    w1: number,
    yAt: (t: number, s: number, rad: number) => number,
    baseCol: RGB,
    tipCol: RGB,
    edgeCol?: RGB,
    brightness = 1,
    detail: 1 | 2 = 2,
  ): void {
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    const rows = detail === 2 ? 3 : 2;
    const verts: number[][] = [];
    const cols: RGB[] = [];
    for (let row = 0; row < rows; row++) {
      const t = row / (rows - 1);
      for (let ci = 0; ci < 3; ci++) {
        const s = ci - 1;
        const tt = t * (1 - 0.14 * Math.abs(s) * t);
        const rad = r0 + tt * (r1 - r0);
        const width = halfWidth * (w0 + (w1 - w0) * t) * (1 - 0.07 * Math.abs(s));
        const off = s * width;
        verts.push([cx + cp * rad - sp * off, yAt(t, s, rad), cz + sp * rad + cp * off]);
        const mixT = clamp(0.06 + 0.88 * t + (1 - Math.abs(s)) * 0.06, 0, 1);
        let c = mix(baseCol, tipCol, mixT);
        if (edgeCol) c = mix(c, edgeCol, smoothstep(0.25, 1.0, Math.abs(s)) * t * 0.66);
        const shade = (0.88 + 0.16 * (s * 0.5 + 0.5) + 0.05 * t) * brightness;
        cols.push([c[0] * shade, c[1] * shade, c[2] * shade]);
      }
    }
    for (let r = 0; r < rows - 1; r++) {
      for (let q = 0; q < 2; q++) {
        const a = r * 3 + q;
        const b = a + 1;
        const c = a + 3;
        const d = c + 1;
        this.tri(verts[a], verts[b], verts[c], cols[a], cols[b], cols[c]);
        this.tri(verts[b], verts[d], verts[c], cols[b], cols[d], cols[c]);
      }
    }
  }

  addDisc(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    sides: number,
    colEdge: RGB,
    colCenter: RGB,
    dome: number,
    rimDrop = 0.0,
  ): void {
    const center: number[] = [cx, cy + dome, cz];
    for (let k = 0; k < sides; k++) {
      const a0 = (k / sides) * Math.PI * 2;
      const a1 = ((k + 1) / sides) * Math.PI * 2;
      const p0: number[] = [cx + Math.cos(a0) * radius, cy + rimDrop, cz + Math.sin(a0) * radius];
      const p1: number[] = [cx + Math.cos(a1) * radius, cy + rimDrop, cz + Math.sin(a1) * radius];
      const e0 = mix(colEdge, colCenter, 0.18);
      const e1 = mix(colEdge, colCenter, 0.18);
      this.tri(center, p0, p1, colCenter, e0, e1);
    }
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.computeBoundingSphere();
    return geo;
  }
}

function buildPoppy(): THREE.BufferGeometry {
  const b = new FlowerBuilder();
  const H = 0.9;
  const sx = 0.028;
  const sz = 0.012;
  b.addStem(H, sx, sz);
  b.addLeaf(0.2, 0.37, 0.6, 0.3, 0.095);
  b.addLeaf(0.32, 0.5, 0.6 + 2.7, 0.26, 0.085);

  const base = col('#a82a5e');
  const tip = col('#ff6fa8');
  const edge = col('#ffb6d4');
  const n = 5;
  for (let i = 0; i < n; i++) {
    const phi = (i / n) * Math.PI * 2 + 0.35;
    b.addPetal(
      sx,
      H,
      sz,
      phi,
      0.028,
      0.245,
      0.16,
      0.38,
      1.0,
      (t, s) => H + 0.018 + 0.2 * t - 0.09 * t * t + 0.07 * s * s * t + 0.016 * (1 - Math.abs(s)) * t,
      base,
      tip,
      edge,
      1.0,
      2,
    );
  }
  // A small darker inner ruff for depth, then the dark poppy heart.
  for (let i = 0; i < 4; i++) {
    const phi = (i / 4) * Math.PI * 2 + 1.0;
    b.addPetal(
      sx,
      H,
      sz,
      phi,
      0.022,
      0.165,
      0.085,
      0.36,
      0.86,
      (t, s) => H + 0.043 + 0.1 * t + 0.05 * s * s * t,
      col('#7a1c46'),
      col('#e04587'),
      undefined,
      0.92,
      1,
    );
  }
  b.addDisc(sx, H + 0.052, sz, 0.064, 8, col('#2d2714'), col('#10121c'), 0.026);
  return b.build();
}

function buildDaisy(): THREE.BufferGeometry {
  const b = new FlowerBuilder();
  const H = 0.9;
  const sx = -0.02;
  const sz = 0.016;
  b.addStem(H, sx, sz);
  b.addLeaf(0.24, 0.41, 1.15, 0.23, 0.075);
  b.addLeaf(0.34, 0.52, 1.15 + 2.9, 0.18, 0.06);

  const base = col('#eadfc6');
  const tip = col('#fffdf4');
  const n = 11;
  for (let i = 0; i < n; i++) {
    const phi = (i / n) * Math.PI * 2 + (i % 2) * 0.05;
    b.addPetal(
      sx,
      H,
      sz,
      phi,
      0.032,
      0.268,
      0.047,
      0.6,
      0.8,
      (t, s) => H + 0.022 + 0.06 * t + 0.034 * s * s * t - 0.012 * t * t,
      base,
      tip,
      col('#ffffff'),
      0.99,
      2,
    );
  }
  b.addDisc(sx, H + 0.062, sz, 0.08, 10, col('#e6a42b'), col('#ffd95c'), 0.046, -0.008);
  b.addDisc(sx, H + 0.09, sz, 0.046, 8, col('#f3be40'), col('#ffe287'), 0.02, 0);
  return b.build();
}

function buildBlue(): THREE.BufferGeometry {
  const b = new FlowerBuilder();
  const H = 0.9;
  const sx = 0.018;
  const sz = -0.022;
  b.addStem(H, sx, sz);
  b.addLeaf(0.22, 0.4, 2.2, 0.24, 0.07);
  b.addLeaf(0.34, 0.5, 2.2 + 2.6, 0.19, 0.06);

  const base = col('#2a55c0');
  const tip = col('#5e96f0');
  const edge = col('#9bc3ff');
  const n = 6;
  for (let i = 0; i < n; i++) {
    const phi = (i / n) * Math.PI * 2 + 0.2;
    b.addPetal(
      sx,
      H,
      sz,
      phi,
      0.026,
      0.255,
      0.09,
      0.55,
      0.78,
      (t, s) => H + 0.03 + 0.105 * t + 0.045 * s * s * t - 0.04 * t * t,
      base,
      tip,
      edge,
      1.0,
      2,
    );
  }
  for (let i = 0; i < 4; i++) {
    const phi = (i / 4) * Math.PI * 2 + 0.95;
    b.addPetal(
      sx,
      H,
      sz,
      phi,
      0.02,
      0.155,
      0.05,
      0.5,
      0.72,
      (t, s) => H + 0.058 + 0.095 * t + 0.04 * s * s * t,
      col('#7ba6fb'),
      col('#b8d3ff'),
      undefined,
      1.02,
      1,
    );
  }
  b.addDisc(sx, H + 0.06, sz, 0.055, 8, col('#263b8c'), col('#ffd45a'), 0.032);
  return b.build();
}

function buildPurple(): THREE.BufferGeometry {
  const b = new FlowerBuilder();
  const H = 0.9;
  const sx = -0.016;
  const sz = -0.018;
  b.addStem(H, sx, sz);
  b.addLeaf(0.2, 0.38, 4.0, 0.25, 0.08);
  b.addLeaf(0.34, 0.52, 4.0 + 2.8, 0.2, 0.065);

  const base = col('#5630a6');
  const tip = col('#9b67e4');
  const edge = col('#cba1f8');
  const n = 6;
  for (let i = 0; i < n; i++) {
    const phi = (i / n) * Math.PI * 2 + 0.55;
    b.addPetal(
      sx,
      H,
      sz,
      phi,
      0.026,
      0.255,
      0.104,
      0.55,
      0.92,
      (t, s) => H + 0.028 + 0.11 * t + 0.045 * s * s * t - 0.052 * t * t,
      base,
      tip,
      edge,
      1.0,
      2,
    );
  }
  for (let i = 0; i < 4; i++) {
    const phi = (i / 4) * Math.PI * 2 + 1.25;
    b.addPetal(
      sx,
      H,
      sz,
      phi,
      0.02,
      0.16,
      0.055,
      0.5,
      0.74,
      (t, s) => H + 0.052 + 0.1 * t + 0.04 * s * s * t,
      col('#c59cf6'),
      col('#ddc4ff'),
      undefined,
      1.03,
      1,
    );
  }
  b.addDisc(sx, H + 0.06, sz, 0.058, 8, col('#d49a36'), col('#ffe38c'), 0.036);
  return b.build();
}

const GEOMETRY_BUILDERS: Record<FlowerType, () => THREE.BufferGeometry> = {
  poppy: buildPoppy,
  daisy: buildDaisy,
  blue: buildBlue,
  purple: buildPurple,
};

// ---------- Wind material ----------

const FLOWER_VERTEX_PROJECT = /* glsl */ `
  vec4 worldPosition = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    worldPosition = instanceMatrix * worldPosition;
  #endif
  worldPosition = modelMatrix * worldPosition;

  vec3 origin = modelMatrix[3].xyz;
  #ifdef USE_INSTANCING
    origin = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
  #endif

  float fh = clamp(position.y / 0.95, 0.0, 1.2);
  float fbend = fh * fh;
  float ftime = uTime;
  float fph = dot(worldPosition.xz, vec2(0.061, 0.047));
  float fgust = 0.5 + 0.5 * sin(fph - ftime * 1.12 + sin(fph * 0.39 + ftime * 0.27) * 1.35);
  fgust = fgust * fgust * (3.0 - 2.0 * fgust);
  float fwave = sin(ftime * 1.9 + worldPosition.x * 0.4 + worldPosition.z * 0.33 + instanceMatrix[3].x * 0.7);
  vec2 fwd = vec2(0.84, 0.543);
  vec2 flateral = vec2(-0.543, 0.84);
  float fstr = 0.06 + fgust * 0.175 + fwave * (0.035 + 0.045 * fgust);
  float fflut = sin(ftime * 3.7 + instanceMatrix[3].z * 1.3 + position.y * 2.0) * 0.022 * (0.35 + fgust);

  float nearFade = smoothstep(0.6, 1.4, distance(worldPosition.xz, cameraPosition.xz));
  vec2 frel = worldPosition.xz - origin.xz;
  worldPosition.xz = origin.xz + frel * mix(0.45, 1.0, nearFade);
  worldPosition.y = origin.y + (worldPosition.y - origin.y) * nearFade;
  worldPosition.xz += fwd * fstr * fbend * nearFade;
  worldPosition.xz += flateral * fflut * fbend * nearFade;
  worldPosition.y -= abs(fstr) * 0.42 * fbend * nearFade;

  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
`;

function createFlowerMaterial(timeUniform: { value: number }): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    toneMapped: true,
    fog: true,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <project_vertex>', FLOWER_VERTEX_PROJECT)
      .replace('#include <worldpos_vertex>', '');
  };
  mat.customProgramCacheKey = () => 'aether-flower-v1';
  return mat;
}

// ---------- Placement and active set ----------

interface Patch {
  x: number;
  z: number;
  r: number;
  type: FlowerType;
  density: number;
}

const HERO_PATCHES: Patch[] = [
  { x: 15.5, z: 118.5, r: 8.8, type: 'poppy', density: 1.3 },
  { x: 42.0, z: 110.5, r: 7.6, type: 'daisy', density: 1.25 },
  { x: 28.0, z: 100.5, r: 6.8, type: 'blue', density: 1.3 },
  { x: 54.0, z: 124.5, r: 6.1, type: 'purple', density: 1.3 },
  { x: 2.0, z: 128.5, r: 5.2, type: 'daisy', density: 1.15 },
  { x: 32.5, z: 95.5, r: 4.8, type: 'poppy', density: 1.15 },
  { x: 58.0, z: 111.5, r: 4.6, type: 'blue', density: 1.2 },
  { x: -6.5, z: 112.5, r: 4.8, type: 'purple', density: 1.15 },
  { x: 23.5, z: 114.5, r: 4.6, type: 'blue', density: 1.05 },
  { x: 51.5, z: 135.5, r: 4.8, type: 'poppy', density: 1.1 },
  { x: 14.0, z: 134.5, r: 5.4, type: 'daisy', density: 1.05 },
  { x: 74.0, z: 117.0, r: 5.6, type: 'purple', density: 1.15 },
  { x: 30.5, z: 121.0, r: 5.6, type: 'poppy', density: 0.6 },
  { x: 35.5, z: 128.0, r: 6.0, type: 'daisy', density: 1.15 },
  { x: 19.0, z: 126.5, r: 4.4, type: 'blue', density: 0.95 },
  { x: 26.0, z: 138.0, r: 5.0, type: 'daisy', density: 1.0 },
  { x: 44.0, z: 122.0, r: 4.6, type: 'daisy', density: 0.95 },
];

// Small meadow flowers tucked into the tall grass.
const SPECIES_SCALE: Record<FlowerType, [number, number]> = {
  poppy: [0.84, 1.02],
  daisy: [0.82, 1.0],
  blue: [0.8, 0.98],
  purple: [0.8, 0.98],
};

interface FlowerCandidate {
  x: number;
  y: number;
  z: number;
  type: number;
  scale: number;
  yaw: number;
  tiltX: number;
  tiltZ: number;
  tint: [number, number, number];
}

interface ActiveFlower {
  c: FlowerCandidate;
  d2: number;
}

interface TypeMesh {
  mesh: THREE.InstancedMesh;
  capacity: number;
}

export interface FlowerStats {
  candidates: number;
  visible: number;
}

export class FlowerSystem {
  quality: QualitySettings;
  readonly group = new THREE.Group();
  stats: FlowerStats = { candidates: 0, visible: 0 };

  private readonly material: THREE.MeshBasicMaterial;
  private readonly candidates: FlowerCandidate[] = [];
  private readonly typeMeshes: TypeMesh[] = [];
  private readonly lastCam = new THREE.Vector3(1e9, 0, 1e9);
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private active: ActiveFlower[] = [];
  private needsRebuild = true;

  constructor(quality: QualitySettings, timeUniform: { value: number }, exclusions: Exclusion[]) {
    this.quality = quality;
    this.group.name = 'wildflowers';
    this.material = createFlowerMaterial(timeUniform);

    this.generateCandidates(exclusions);

    const counts = [0, 0, 0, 0];
    for (const c of this.candidates) counts[c.type]++;
    for (let t = 0; t < 4; t++) {
      const geo = GEOMETRY_BUILDERS[TYPES[t]]();
      const mesh = new THREE.InstancedMesh(geo, this.material, Math.max(1, counts[t]));
      mesh.name = `flowers-${TYPES[t]}`;
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(mesh);
      this.typeMeshes.push({ mesh, capacity: Math.max(1, counts[t]) });
    }
    this.stats.candidates = this.candidates.length;
  }

  private generateCandidates(exclusions: Exclusion[]): void {
    const patches: Patch[] = HERO_PATCHES.slice();
    const rng = mulberry32(0xf10e45);
    let guard = 0;
    while (patches.length < 560 && guard < 9000) {
      guard++;
      const x = -690 + rng() * 1380;
      const z = -690 + rng() * 1380;
      const h = heightAt(x, z);
      if (h < 2.4 || h > 80) continue;
      const g = gradientAt(x, z, 1.5);
      if (Math.hypot(g.x, g.z) > 0.66) continue;
      // Keep the opening meadow composition curated; scatter drifts everywhere else.
      let tooClose = false;
      for (const p of patches) {
        const dx = x - p.x;
        const dz = z - p.z;
        if (dx * dx + dz * dz < 11 * 11) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      // Region flower mix picks the drift colour and the local flower density.
      const rb = regionBlendAt(x, z);
      const mix = rb.flowerMix;
      let pick = rng() * (mix[0] + mix[1] + mix[2] + mix[3]);
      let kindIdx = 0;
      for (let k = 0; k < 4; k++) {
        pick -= mix[k];
        if (pick <= 0) {
          kindIdx = k;
          break;
        }
      }
      if (rng() > 0.45 + rb.flowerDensity * 0.6) continue;
      const r = 3.2 + rng() * 4.8;
      const type = FLOWER_KINDS[kindIdx];
      patches.push({ x, z, r, type, density: (0.95 + rng() * 0.4) * rb.flowerDensity });
    }

    const secondaryTypes: FlowerType[] = ['daisy', 'daisy', 'poppy', 'blue', 'purple'];
    for (const p of patches) {
      const count = Math.round(p.density * Math.PI * p.r * p.r * 1.15);
      for (let i = 0; i < count; i++) {
        const rr = p.r * Math.pow(rng(), 0.62);
        const ang = rng() * Math.PI * 2;
        const x = p.x + Math.cos(ang) * rr;
        const z = p.z + Math.sin(ang) * rr;
        const h = heightAt(x, z);
        if (h < 1.85 || h > 84) continue;
        const g = gradientAt(x, z, 1.4);
        if (Math.hypot(g.x, g.z) > 0.64) continue;

        if (isExcluded(exclusions, x, z, 0.12, true)) continue;

        const roll = rng();
        let species: FlowerType = p.type;
        if (rr > p.r * 0.62 && roll < 0.32) {
          species = secondaryTypes[Math.floor(rng() * secondaryTypes.length)];
        } else if (roll < 0.13) {
          species = secondaryTypes[Math.floor(rng() * secondaryTypes.length)];
        }
        const typeIndex = TYPES.indexOf(species);
        const range = SPECIES_SCALE[species];
        const scale = range[0] + rng() * (range[1] - range[0]);
        const b = 0.94 + rng() * 0.16;
        const paleYellow = species === 'daisy' && rng() < 0.42;
        this.candidates.push({
          x,
          y: h - 0.02,
          z,
          type: typeIndex,
          scale,
          yaw: rng() * Math.PI * 2,
          tiltX: (rng() - 0.5) * 0.2,
          tiltZ: (rng() - 0.5) * 0.2,
          tint: paleYellow
            ? [b * 1.05, b * 0.93, b * 0.6]
            : [b * (0.97 + rng() * 0.06), b, b * (0.95 + rng() * 0.08)],
        });
      }
    }
  }

  setQuality(q: QualitySettings): void {
    this.quality = q;
    this.needsRebuild = true;
  }

  private rebuild(cameraPos: THREE.Vector3): void {
    const q = this.quality;
    const radius = q.flowerRadius;
    const range = radius + 4;
    const range2 = range * range;
    const active = this.active;
    active.length = 0;
    for (let i = 0; i < this.candidates.length; i++) {
      const c = this.candidates[i];
      const dx = c.x - cameraPos.x;
      const dz = c.z - cameraPos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < range2) active.push({ c, d2 });
    }
    active.sort((a, b) => a.d2 - b.d2);

    const counts = [0, 0, 0, 0];
    let total = 0;
    const dummy = this.dummy;
    const budget = q.flowerBudget;

    for (let i = 0; i < active.length && total < budget; i++) {
      const a = active[i];
      const c = a.c;
      const tm = this.typeMeshes[c.type];
      if (counts[c.type] >= tm.capacity) continue;
      const dist = Math.sqrt(a.d2);
      const fade = smoothstep(radius + 3.5, radius - 6, dist);
      if (fade < 0.02) continue;
      const n = counts[c.type];
      dummy.position.set(c.x, c.y, c.z);
      dummy.rotation.set(c.tiltX, c.yaw, c.tiltZ, 'YXZ');
      dummy.scale.setScalar(c.scale * (0.35 + 0.65 * fade));
      dummy.updateMatrix();
      tm.mesh.setMatrixAt(n, dummy.matrix);
      this.tmpColor.setRGB(c.tint[0], c.tint[1], c.tint[2]);
      tm.mesh.setColorAt(n, this.tmpColor);
      counts[c.type] = n + 1;
      total++;
    }

    for (let t = 0; t < 4; t++) {
      const tm = this.typeMeshes[t];
      tm.mesh.count = counts[t];
      tm.mesh.visible = counts[t] > 0;
      if (counts[t] > 0) {
        tm.mesh.instanceMatrix.needsUpdate = true;
        if (tm.mesh.instanceColor) tm.mesh.instanceColor.needsUpdate = true;
      }
    }
    this.stats.visible = total;
    this.lastCam.copy(cameraPos);
    this.needsRebuild = false;
  }

  update(cameraPos: THREE.Vector3, force = false): void {
    const dx = cameraPos.x - this.lastCam.x;
    const dz = cameraPos.z - this.lastCam.z;
    if (force || this.needsRebuild || dx * dx + dz * dz > 49) {
      this.rebuild(cameraPos);
    }
  }
}
