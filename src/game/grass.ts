import * as THREE from 'three';
import { clamp, hashInt, mulberry32, noise2 } from './noise';
import { heightAt } from './terrain';
import type { QualitySettings } from './quality';
import { regionBlendAt } from './regions';

export interface Exclusion {
  x: number;
  z: number;
  r: number;
  treesOnly?: boolean;
  /** Hard keep-out: houses must stay out too (landmark sites). */
  hard?: boolean;
}

/**
 * True when (x, z) falls inside an exclusion circle. When skipTreesOnly is set,
 * broad keep-outs that only exist for trees (the village green rings) are ignored.
 */
export function isExcluded(exclusions: Exclusion[], x: number, z: number, pad = 0, skipTreesOnly = false): boolean {
  for (const e of exclusions) {
    if (skipTreesOnly && e.treesOnly) continue;
    const dx = x - e.x;
    const dz = z - e.z;
    const rr = e.r + pad;
    if (dx * dx + dz * dz < rr * rr) return true;
  }
  return false;
}

// ---------- Terrain height grid (fast lookups for thousands of grass tufts) ----------

const GRID_MIN = -764;
const GRID_STEP = 4;
const GRID_N = 383;
let heightGrid: Float32Array | null = null;

function getHeightGrid(): Float32Array {
  if (heightGrid) return heightGrid;
  const g = new Float32Array(GRID_N * GRID_N);
  for (let j = 0; j < GRID_N; j++) {
    const z = GRID_MIN + j * GRID_STEP;
    for (let i = 0; i < GRID_N; i++) {
      const x = GRID_MIN + i * GRID_STEP;
      g[j * GRID_N + i] = heightAt(x, z);
    }
  }
  heightGrid = g;
  return g;
}

function sampleHeight(grid: Float32Array, x: number, z: number): number {
  const fx = clamp((x - GRID_MIN) / GRID_STEP, 0, GRID_N - 1.001);
  const fz = clamp((z - GRID_MIN) / GRID_STEP, 0, GRID_N - 1.001);
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const a = grid[iz * GRID_N + ix];
  const b = grid[iz * GRID_N + ix + 1];
  const c = grid[(iz + 1) * GRID_N + ix];
  const d = grid[(iz + 1) * GRID_N + ix + 1];
  return (a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * tz;
}

// ---------- Wind material ----------

const GRASS_VERTEX_PROJECT = /* glsl */ `
  vec4 worldPosition = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    worldPosition = instanceMatrix * worldPosition;
    float instScale = length(instanceMatrix[0].xyz);
  #else
    float instScale = 1.0;
  #endif
  worldPosition = modelMatrix * worldPosition;

  vec3 origin = modelMatrix[3].xyz;
  #ifdef USE_INSTANCING
    origin = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
  #endif

  float bh = clamp(aH, 0.0, 1.0);
  float hb = bh * bh;
  float t = uTime;

  // Slow travelling wind waves across the meadow.
  float ph = dot(worldPosition.xz, vec2(0.085, 0.058));
  float gust = sin(ph - t * 1.15 + sin(ph * 0.32 + t * 0.23) * 1.25);
  gust = 0.5 + 0.5 * gust;
  gust = gust * gust * (3.0 - 2.0 * gust);
  float wave = sin(t * 2.2 + worldPosition.x * 0.62 + worldPosition.z * 0.47 + origin.x * 0.45);

  vec2 windDir = vec2(0.84, 0.543);
  vec2 windLat = vec2(-0.543, 0.84);
  float bendAmt = (0.06 + 0.23 * gust + wave * (0.035 + 0.055 * gust)) * hb * instScale;
  float flut = sin(t * 4.1 + origin.z * 1.7 + position.y * 2.4) * 0.024 * hb * (0.35 + gust) * instScale;

  // Keep blades clear of the lens, and blend each distance tier in and out by camera distance.
  float nearFade = smoothstep(0.45, 1.3, distance(worldPosition.xz, cameraPosition.xz));
  float camDist = distance(origin.xz, cameraPosition.xz);
  float edgeFade = (1.0 - smoothstep(uFadeStart, uFadeEnd, camDist)) * smoothstep(uFadeInStart, uFadeInEnd, camDist);

  vec3 rel = worldPosition.xyz - origin;
  rel.xz *= mix(0.35, 1.0, nearFade) * mix(0.02, 1.0, edgeFade);
  rel.y *= nearFade * edgeFade;
  worldPosition = vec4(origin + rel, 1.0);

  float wAmt = nearFade * edgeFade;
  worldPosition.xz += windDir * bendAmt * wAmt;
  worldPosition.xz += windLat * flut * wAmt;
  worldPosition.y -= (bendAmt * 0.34 + abs(flut) * 0.3) * wAmt * bh;

  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
`;

interface GrassFade {
  uFadeStart: { value: number };
  uFadeEnd: { value: number };
  uFadeInStart: { value: number };
  uFadeInEnd: { value: number };
}

function createGrassMaterial(timeUniform: { value: number }, fade: GrassFade, key: string): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    toneMapped: true,
    fog: true,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.uniforms.uFadeStart = fade.uFadeStart;
    shader.uniforms.uFadeEnd = fade.uFadeEnd;
    shader.uniforms.uFadeInStart = fade.uFadeInStart;
    shader.uniforms.uFadeInEnd = fade.uFadeInEnd;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uFadeStart;\nuniform float uFadeEnd;\nuniform float uFadeInStart;\nuniform float uFadeInEnd;\nattribute float aH;')
      .replace('#include <project_vertex>', GRASS_VERTEX_PROJECT)
      .replace('#include <worldpos_vertex>', '');
  };
  mat.customProgramCacheKey = () => `aether-grass-${key}`;
  return mat;
}

// ---------- Geometry ----------

type RGB = [number, number, number];
const BLADE_BASE: RGB = [0.022, 0.095, 0.03];
const BLADE_MID: RGB = [0.085, 0.32, 0.045];
const BLADE_TIP: RGB = [0.36, 0.68, 0.1];

interface BladeSpec {
  bx: number;
  bz: number;
  yaw: number;
  height: number;
  width: number;
  bend: number;
  segs: number;
}

function buildGrassGeometry(blades: BladeSpec[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const ah: number[] = [];
  const idx: number[] = [];
  for (const b of blades) {
    const base = pos.length / 3;
    const dx = Math.sin(b.yaw);
    const dz = Math.cos(b.yaw);
    const px = Math.cos(b.yaw);
    const pz = -Math.sin(b.yaw);
    for (let r = 0; r <= b.segs; r++) {
      const t = r / b.segs;
      const out = b.bend * t * t * b.height;
      const y = b.height * t * (1 - 0.16 * b.bend * t);
      const halfW = b.width * 0.5 * (1 - 0.84 * Math.pow(t, 1.35));
      const cx = b.bx + dx * out;
      const cz = b.bz + dz * out;
      // Colour ramp: dark root, vivid mid green, bright tip.
      let c: RGB;
      if (t < 0.5) {
        const k = t / 0.5;
        c = [BLADE_BASE[0] + (BLADE_MID[0] - BLADE_BASE[0]) * k, BLADE_BASE[1] + (BLADE_MID[1] - BLADE_BASE[1]) * k, BLADE_BASE[2] + (BLADE_MID[2] - BLADE_BASE[2]) * k];
      } else {
        const k = (t - 0.5) / 0.5;
        c = [BLADE_MID[0] + (BLADE_TIP[0] - BLADE_MID[0]) * k, BLADE_MID[1] + (BLADE_TIP[1] - BLADE_MID[1]) * k, BLADE_MID[2] + (BLADE_TIP[2] - BLADE_MID[2]) * k];
      }
      pos.push(cx - px * halfW, y, cz - pz * halfW);
      pos.push(cx + px * halfW, y, cz + pz * halfW);
      col.push(c[0], c[1], c[2], c[0], c[1], c[2]);
      ah.push(t, t);
    }
    for (let r = 0; r < b.segs; r++) {
      const a = base + r * 2;
      const b1 = a + 1;
      const c = a + 2;
      const d = a + 3;
      idx.push(a, b1, c, b1, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aH', new THREE.Float32BufferAttribute(ah, 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

function makeTuftGeometry(lod: number): THREE.BufferGeometry {
  const rng = mulberry32(0x6a55 + lod * 977);
  const blades: BladeSpec[] = [];
  if (lod === 0) {
    // Lush near tuft: one tall central blade and four splayed outer blades.
    blades.push({ bx: 0, bz: 0, yaw: rng() * 6.28, height: 1.06, width: 0.075, bend: 0.16, segs: 2 });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.45 + rng() * 0.3;
      const rr = 0.07 + rng() * 0.11;
      blades.push({
        bx: Math.cos(a) * rr,
        bz: Math.sin(a) * rr,
        yaw: a,
        height: 0.62 + rng() * 0.3,
        width: 0.06 + rng() * 0.018,
        bend: 0.34 + rng() * 0.24,
        segs: 2,
      });
    }
  } else if (lod === 1) {
    // Mid tuft: broader fan, fewer blades, one quad segment per blade (8 triangles total).
    blades.push({ bx: 0, bz: 0, yaw: rng() * 6.28, height: 1.0, width: 0.12, bend: 0.16, segs: 1 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.2 + rng() * 0.3;
      const rr = 0.1 + rng() * 0.14;
      blades.push({
        bx: Math.cos(a) * rr,
        bz: Math.sin(a) * rr,
        yaw: a,
        height: 0.68 + rng() * 0.26,
        width: 0.1 + rng() * 0.03,
        bend: 0.3 + rng() * 0.2,
        segs: 1,
      });
    }
    return buildGrassGeometry(blades);
  }
  // Far tuft: three crossed single-triangle grass cards (3 triangles total).
  return buildFarCardGeometry();
}

/** Very cheap far tuft: three wide triangular blades in a star, one triangle each. */
function buildFarCardGeometry(): THREE.BufferGeometry {
  const rng = mulberry32(0xfa12);
  const pos: number[] = [];
  const col: number[] = [];
  const ah: number[] = [];
  const base: RGB = [0.05, 0.19, 0.035];
  const tip: RGB = [0.34, 0.62, 0.12];
  for (let i = 0; i < 3; i++) {
    const yaw = (i / 3) * Math.PI + 0.35 + rng() * 0.18;
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    const px = Math.cos(yaw);
    const pz = -Math.sin(yaw);
    const h = 0.88 + rng() * 0.22;
    const w = 0.62 + rng() * 0.14;
    const bend = 0.12 + rng() * 0.08;
    const bx = dx * (rng() - 0.5) * 0.2;
    const bz = dz * (rng() - 0.5) * 0.2;
    // Left base, right base, tip.
    pos.push(bx - px * w * 0.5, 0, bz - pz * w * 0.5);
    pos.push(bx + px * w * 0.5, 0, bz + pz * w * 0.5);
    pos.push(bx + dx * bend * h, h, bz + dz * bend * h);
    col.push(base[0], base[1], base[2], base[0], base[1], base[2], tip[0], tip[1], tip[2]);
    ah.push(0, 0, 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aH', new THREE.Float32BufferAttribute(ah, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

// ---------- Chunked placement ----------

const CHUNK = 16;
const FAR_CHUNK = 64;
const FAR_HALF_DIAG = Math.SQRT2 * FAR_CHUNK * 0.5;

interface Tuft {
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
  tiltX: number;
  tiltZ: number;
  r: number;
  g: number;
  b: number;
}

interface ChunkEntry {
  mesh: THREE.InstancedMesh;
  lod: number;
  cx: number;
  cz: number;
  count: number;
}

export interface GrassStats {
  candidates: number;
  visible: number;
  chunks: number;
}

export class GrassSystem {
  quality: QualitySettings;
  readonly group = new THREE.Group();
  stats: GrassStats = { candidates: 0, visible: 0, chunks: 0 };

  private readonly materials: THREE.MeshBasicMaterial[] = [];
  private readonly fades: GrassFade[] = [];
  private readonly lodGeometries: THREE.BufferGeometry[] = [];
  private readonly chunks = new Map<number, ChunkEntry>();
  private readonly lastCam = new THREE.Vector3(1e9, 0, 1e9);
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly grid: Float32Array;
  private readonly exclGrid = new Map<number, Exclusion[]>();
  private radii = { near: 12, mid: 24, far: 40 };
  private densities = { near: 12, mid: 4.5, far: 1.6 };
  private dirty = true;

  constructor(quality: QualitySettings, timeUniform: { value: number }, exclusions: Exclusion[]) {
    this.quality = quality;
    this.group.name = 'grass';
    for (let lod = 0; lod < 3; lod++) {
      this.fades.push({
        uFadeStart: { value: 30 },
        uFadeEnd: { value: 42 },
        uFadeInStart: { value: -2 },
        uFadeInEnd: { value: -1 },
      });
      this.materials.push(createGrassMaterial(timeUniform, this.fades[lod], `tier${lod}`));
    }
    this.grid = getHeightGrid();

    // Spatial hash of exclusions (grass ignores the broad treesOnly village rings).
    for (const e of exclusions) {
      if (e.treesOnly) continue;
      const x0 = Math.floor((e.x - e.r - 1) / CHUNK);
      const x1 = Math.floor((e.x + e.r + 1) / CHUNK);
      const z0 = Math.floor((e.z - e.r - 1) / CHUNK);
      const z1 = Math.floor((e.z + e.r + 1) / CHUNK);
      for (let cz = z0; cz <= z1; cz++) {
        for (let cx = x0; cx <= x1; cx++) {
          const key = this.cellKey(cx, cz);
          let list = this.exclGrid.get(key);
          if (!list) {
            list = [];
            this.exclGrid.set(key, list);
          }
          list.push(e);
        }
      }
    }

    for (let lod = 0; lod < 3; lod++) this.lodGeometries.push(makeTuftGeometry(lod));
    this.applyQuality();
  }

  private cellKey(cx: number, cz: number): number {
    return (cx + 2048) * 4096 + (cz + 2048);
  }

  private isBlocked(x: number, z: number, pad: number): boolean {
    const list = this.exclGrid.get(this.cellKey(Math.floor(x / CHUNK), Math.floor(z / CHUNK)));
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      const dx = x - e.x;
      const dz = z - e.z;
      const rr = e.r + pad;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  }

  private applyQuality(): void {
    const q = this.quality;
    const near = q.grassNearRadius;
    const mid = Math.max(near + 8, q.grassMidRadius);
    const far = Math.max(mid + 40, q.grassRadius);
    this.radii = { near, mid, far };
    this.densities = { near: q.grassDensityNear, mid: q.grassDensityMid, far: q.grassDensityFar };
    // Overlapping radial fades: near hands over to mid, mid to far, far to the grass-tinted ground and haze.
    const set = (lod: number, inA: number, inB: number, outA: number, outB: number) => {
      const f = this.fades[lod];
      f.uFadeInStart.value = inA;
      f.uFadeInEnd.value = inB;
      f.uFadeStart.value = outA;
      f.uFadeEnd.value = outB;
    };
    set(0, -2, -1, near - 4, near + 1);
    set(1, near - 7, near - 1, mid - 10, mid + 1);
    set(2, mid - 18, mid - 8, far - 16, far + 2);
  }

  setQuality(q: QualitySettings): void {
    this.quality = q;
    this.applyQuality();
    this.dirty = true;
  }

  private generateChunk(cx: number, cz: number, lod: number, size: number): Tuft[] {
    const x0 = cx * size;
    const z0 = cz * size;
    const density = lod === 0 ? this.densities.near : lod === 1 ? this.densities.mid : this.densities.far;
    // Region style for this chunk: meadow density, blade height and tint.
    const rb = regionBlendAt(x0 + size * 0.5, z0 + size * 0.5);
    const gDensity = clamp(rb.grassDensity, 0.5, 1.3);
    const gHeight = rb.grassHeight;
    const gT0 = rb.grassTint[0];
    const gT1 = rb.grassTint[1];
    const gT2 = rb.grassTint[2];
    const target = Math.round(size * size * density * gDensity);
    const rng = mulberry32((hashInt(cx, cz, 9137 + lod * 17) * 4294967296) >>> 0);
    const out: Tuft[] = [];
    for (let i = 0; i < target; i++) {
      const x = x0 + rng() * size;
      const z = z0 + rng() * size;
      const roll = rng();
      const yaw = (rng() * Math.PI * 2);
      const tiltX = (rng() - 0.5) * 0.16;
      const tiltZ = (rng() - 0.5) * 0.16;
      const scale = (0.76 + rng() * 0.52) * gHeight;
      const b = 0.78 + rng() * 0.34;
      const h = sampleHeight(this.grid, x, z);
      if (h < 1.65 || h > 86) continue;
      // Slope check from the height grid (skip on the far LOD for speed).
      if (lod < 2) {
        const hx = sampleHeight(this.grid, x + 1.2, z) - sampleHeight(this.grid, x - 1.2, z);
        const hz = sampleHeight(this.grid, x, z + 1.2) - sampleHeight(this.grid, x, z - 1.2);
        if (Math.hypot(hx / 2.4, hz / 2.4) > 0.82) continue;
      }
      if (this.isBlocked(x, z, 0.1)) continue;

      // Meadow colour drifts: warm sunlit yellow-green patches and cooler blue-green shade.
      const warm = noise2(x * 0.032 + 5.1, z * 0.032 - 3.7, 77);
      const cool = noise2(x * 0.11 - 2.2, z * 0.11 + 8.4, 91);
      let r = b * (0.8 + warm * 0.62 + (roll - 0.5) * 0.12);
      let g = b * (0.94 + warm * 0.14);
      let bl = b * (0.7 + (1 - warm) * 0.34);
      if (cool < 0.32) {
        r *= 0.58;
        g *= 0.84;
        bl *= 1.06;
      } else if (cool > 0.78) {
        // Sun-kissed clumps lean warm and yellow at the tips.
        r *= 1.14;
        g *= 1.04;
      }
      out.push({
        x,
        y: h - 0.04,
        z,
        scale,
        yaw,
        tiltX,
        tiltZ,
        r: r * gT0,
        g: g * gT1,
        b: bl * gT2,
      });
    }
    return out;
  }

  private buildChunk(cx: number, cz: number, lod: number, size: number): ChunkEntry {
    const tufts = this.generateChunk(cx, cz, lod, size);
    const geo = this.lodGeometries[lod];
    const mesh = new THREE.InstancedMesh(geo, this.materials[lod], Math.max(1, tufts.length));
    mesh.name = `grass-${cx}-${cz}-${lod}`;
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const dummy = this.dummy;
    const color = this.tmpColor;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < tufts.length; i++) {
      const t = tufts[i];
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(t.tiltX, t.yaw, t.tiltZ, 'YXZ');
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      color.setRGB(t.r, t.g, t.b);
      mesh.setColorAt(i, color);
      if (t.y < minY) minY = t.y;
      if (t.y > maxY) maxY = t.y;
    }
    mesh.count = tufts.length;
    mesh.visible = tufts.length > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    const centerY = tufts.length > 0 ? (minY + maxY) * 0.5 + 1 : 0;
    mesh.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(cx * size + size * 0.5, centerY, cz * size + size * 0.5),
      Math.SQRT2 * size * 0.5 + 4,
    );
    this.group.add(mesh);
    return { mesh, lod, cx, cz, count: tufts.length };
  }

  private removeChunk(entry: ChunkEntry): void {
    this.group.remove(entry.mesh);
    entry.mesh.dispose();
  }

  private rebuild(cameraPos: THREE.Vector3, force: boolean): void {
    const { near, mid, far } = this.radii;
    const wanted = new Set<number>();
    const ensure = (lod: number, cx: number, cz: number, size: number) => {
      const key = lod * 1e9 + this.cellKey(cx, cz);
      wanted.add(key);
      const existing = this.chunks.get(key);
      if (existing && !force) return;
      if (existing) this.removeChunk(existing);
      this.chunks.set(key, this.buildChunk(cx, cz, lod, size));
    };

    // Tier 0 and 1: 16 m chunks near the player (full tufts, then cheaper mid blades).
    // Both exist in an overlap band so the shader can cross-fade them with no visible line.
    const fineR = mid + 8;
    const half = CHUNK * 0.5;
    const f0x = Math.floor((cameraPos.x - fineR) / CHUNK) - 1;
    const f1x = Math.floor((cameraPos.x + fineR) / CHUNK) + 1;
    const f0z = Math.floor((cameraPos.z - fineR) / CHUNK) - 1;
    const f1z = Math.floor((cameraPos.z + fineR) / CHUNK) + 1;
    for (let cz = f0z; cz <= f1z; cz++) {
      for (let cx = f0x; cx <= f1x; cx++) {
        const dist = Math.hypot(cameraPos.x - (cx * CHUNK + half), cameraPos.z - (cz * CHUNK + half));
        if (dist <= near + 9) ensure(0, cx, cz, CHUNK);
        if (dist <= mid + 9) ensure(1, cx, cz, CHUNK);
      }
    }

    // Tier 2: 64 m chunks of tiny crossed-card grass out to the far radius.
    // Chunks entirely in the inner (mid) zone are skipped unless the mid fade overlaps them.
    const farReach = far + FAR_HALF_DIAG + 8;
    const g0x = Math.floor((cameraPos.x - farReach) / FAR_CHUNK);
    const g1x = Math.floor((cameraPos.x + farReach) / FAR_CHUNK);
    const g0z = Math.floor((cameraPos.z - farReach) / FAR_CHUNK);
    const g1z = Math.floor((cameraPos.z + farReach) / FAR_CHUNK);
    for (let cz = g0z; cz <= g1z; cz++) {
      for (let cx = g0x; cx <= g1x; cx++) {
        const dist = Math.hypot(cameraPos.x - (cx * FAR_CHUNK + FAR_CHUNK * 0.5), cameraPos.z - (cz * FAR_CHUNK + FAR_CHUNK * 0.5));
        if (dist - FAR_HALF_DIAG > far + 6) continue;
        if (dist + FAR_HALF_DIAG < mid - 14) continue;
        ensure(2, cx, cz, FAR_CHUNK);
      }
    }

    let candidates = 0;
    let visible = 0;
    let activeChunks = 0;
    for (const [key, entry] of this.chunks) {
      if (!wanted.has(key)) {
        this.removeChunk(entry);
        this.chunks.delete(key);
        continue;
      }
      activeChunks++;
      visible += entry.count;
      const size = entry.lod === 2 ? FAR_CHUNK : CHUNK;
      candidates += Math.round(size * size * (entry.lod === 0 ? this.densities.near : entry.lod === 1 ? this.densities.mid : this.densities.far));
    }
    this.stats.candidates = candidates;
    this.stats.visible = visible;
    this.stats.chunks = activeChunks;
    this.lastCam.copy(cameraPos);
    this.dirty = false;
  }

  update(cameraPos: THREE.Vector3, force = false): void {
    const dx = cameraPos.x - this.lastCam.x;
    const dz = cameraPos.z - this.lastCam.z;
    if (force || this.dirty || dx * dx + dz * dz > 9) {
      this.rebuild(cameraPos, force);
    }
  }
}
