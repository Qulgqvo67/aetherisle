import * as THREE from 'three';
import { clamp, fbm2, gaussian, lerp, ridged2, smoothstep } from './noise';
import { STREAM, RIVER, VILLAGES, bridgeLocal, getBridgeFrame, onBridge, riverBridgeLocal, getRiverBridgeFrame, onRiverBridge, streamDistance, riverDistance } from './layout';
import { REGIONS, regionBlendAt } from './regions';

// World layout. Everything (terrain mesh, placement, walking) reads the same
// height function. Chunks are 64 units; the island is 24 x 24 chunks (1536 m).
export const CHUNK_SIZE = 64;
export const CHUNKS_PER_SIDE = 24;
export const ISLAND_SIZE = CHUNK_SIZE * CHUNKS_PER_SIDE; // 1536
export const ISLAND_HALF = ISLAND_SIZE / 2; // 768
export const ISLAND_RADIUS = 660;
export const SPAWN = { x: 26, z: 132 };

/**
 * Raw island land shape before village terraces and the stream cut.
 * Rolling meadow in the centre, a long rocky ridge to the north, softer hills
 * east and west, and a coast that falls below the sea all the way around.
 */
export function baseHeightAt(x: number, z: number): number {
  // Irregular coastline: warp the radial test a little.
  const wx = (fbm2(x * 0.0042 + 13.1, z * 0.0042 - 7.7, 3, 2.03, 0.5, 3) - 0.5) * 120;
  const wz = (fbm2(x * 0.0042 - 5.3, z * 0.0042 + 9.1, 3, 2.03, 0.5, 7) - 0.5) * 120;
  const dx = (x + wx) / ISLAND_RADIUS;
  const dz = (z + wz) / ISLAND_RADIUS;
  const ang = Math.atan2(dz, dx);
  let r = Math.sqrt(dx * dx + dz * dz);
  r += 0.036 * Math.sin(ang * 3 + 0.6) + 0.022 * Math.sin(ang * 5 - 1.1) + 0.014 * Math.sin(ang * 8 + 2.0);
  r += (fbm2(x * 0.006 + 3.3, z * 0.006 + 8.8, 3, 2.03, 0.5, 11) - 0.5) * 0.085;
  const m = 1 - smoothstep(0.78, 1.0, r);

  const big = fbm2(x * 0.0042 + 4.1, z * 0.0042 - 2.6, 5, 2.03, 0.5, 21);
  const med = fbm2(x * 0.015 - 8.2, z * 0.015 + 5.4, 3, 2.1, 0.5, 31);
  const micro = fbm2(x * 0.065, z * 0.065, 2, 2.0, 0.5, 41) - 0.5;

  let land = 5.5 + (big - 0.48) * 20.0 + (med - 0.5) * 3.4 + micro * 0.25;

  // Long ridge to the north, slightly tilted. Flat-ish top, steep flanks.
  const rx = x + 55;
  const rz = z + 158;
  const ca = Math.cos(-0.22);
  const sa = Math.sin(-0.22);
  const u = rx * ca - rz * sa;
  const v = rx * sa + rz * ca;
  const along = Math.exp(-Math.pow(u / 220, 4));
  const across = Math.exp(-Math.pow(v / 64, 2));
  const ridgeF = along * across;
  const rid = ridged2(x * 0.011 + 2.3, z * 0.011 - 6.1, 4, 2.07, 0.5, 51);
  // A low pass north of the castle keeps the ridge walkable where Castle Way and North Road cross it.
  const pass = 1 - 0.5 * gaussian(x, z, 16, -186, 42, 48);
  land += ridgeF * pass * (15 + rid * 30) * (0.9 + 0.1 * med);

  // Eastern hill and a western shoulder give layered silhouettes.
  const eastHill = gaussian(x, z, 188, 8, 82, 98);
  land += eastHill * (8 + big * 9);
  const westHill = gaussian(x, z, -192, 104, 96, 112);
  land += westHill * (7 + med * 4.5);
  // Broad hills across the wider island give long views and open land between the villages.
  land += gaussian(x, z, -430, -250, 170, 190) * (7 + big * 10);
  land += gaussian(x, z, -210, 380, 190, 140) * (6 + med * 6);
  land += gaussian(x, z, 310, 340, 170, 140) * (6 + big * 8);
  land += gaussian(x, z, -90, -470, 160, 120) * (4 + med * 5);
  land += gaussian(x, z, 500, 90, 130, 150) * (5 + big * 6);

  // Quiet central meadow around the first viewpoint.
  const mf = gaussian(x, z, 26, 98, 84, 90);
  const meadow = 6.35 + (big - 0.48) * 2.5 + (med - 0.5) * 1.5 + micro * 0.2 + ridgeF * 2.0 * along;
  land = lerp(land, meadow, mf * 0.88);

  // Region terrain lifts and roughness from the region files (for example the highland plateau).
  for (let i = 0; i < REGIONS.length; i++) {
    const r = REGIONS[i];
    const t = r.terrain;
    if (t.lift === 0 && t.roughness === 0) continue;
    const d = Math.hypot(x - r.centre[0], z - r.centre[1]);
    if (d > r.radius) continue;
    const w = 1 - smoothstep(r.radius * 0.25, r.radius * 0.8, d);
    if (w <= 0) continue;
    let add = 0;
    if (t.lift !== 0) add += w * t.lift * (0.85 + 0.3 * big);
    if (t.roughness !== 0) {
      const rg = ridged2(x * 0.02 + 1.7, z * 0.02 - 3.1, 3, 2.05, 0.5, 83);
      add += w * t.roughness * (rg * 1.1 - 0.15);
    }
    land += add;
  }

  // Fall to the sea. The shoreline sits where the mask is around 0.62.
  const shape = smoothstep(0.12, 0.86, m);
  let h = land * shape - 10.5 * (1 - shape) + micro * 0.22;
  h += ridgeF * micro * 0.65;
  return h;
}

export interface VillagePad {
  id: string;
  x: number;
  z: number;
  y: number;
  radius: number;
  flat: number;
  outer: number;
}

let padCache: VillagePad[] | null = null;

/** Flattened terraces under the three settlements, shared by terrain, grass, houses and walking. */
export function getVillagePads(): VillagePad[] {
  if (!padCache) {
    padCache = VILLAGES.map((v) => {
      const flat = v.radius + 10;
      return { id: v.id, x: v.x, z: v.z, y: baseHeightAt(v.x, v.z), radius: v.radius, flat, outer: flat + 17 };
    });
  }
  return padCache;
}

/** Land height including village terraces, but without the stream channel. */
function gradedHeight(x: number, z: number): number {
  let h = baseHeightAt(x, z);
  const pads = getVillagePads();
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    const dx = x - p.x;
    const dz = z - p.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= p.outer * p.outer) continue;
    const w = 1 - smoothstep(p.flat, p.outer, Math.sqrt(d2));
    h = lerp(h, p.y, w);
  }
  return h;
}

/**
 * The single source of truth for the island's land shape: raw land, village
 * terraces and the stream cut. Everything that stands or walks reads this.
 */
export function heightAt(x: number, z: number): number {
  let h = gradedHeight(x, z);
  const sd = streamDistance(x, z);
  if (sd < STREAM.bank) {
    const w = 1 - smoothstep(STREAM.half, STREAM.bank, sd);
    h -= STREAM.depth * w;
  }
  const rd = riverDistance(x, z);
  if (rd < RIVER.bank) {
    const w = 1 - smoothstep(RIVER.half, RIVER.bank, rd);
    h -= RIVER.depth * w;
  }
  return h;
}

interface BridgeDeck {
  yA: number;
  yB: number;
}

let bridgeDeckCache: BridgeDeck | null = null;

function getBridgeDeck(): BridgeDeck {
  if (!bridgeDeckCache) {
    const f = getBridgeFrame();
    const half = f.length / 2;
    // Sample the banks just beyond each end so the deck lands level with the road.
    const reach = half + 1.0;
    const yA = gradedHeight(f.x - f.ax * reach, f.z - f.az * reach) + 0.05;
    const yB = gradedHeight(f.x + f.ax * reach, f.z + f.az * reach) + 0.05;
    bridgeDeckCache = { yA, yB };
  }
  return bridgeDeckCache;
}

/** Deck surface height when (x,z) is over the bridge deck, otherwise null. */
export function bridgeDeckAt(x: number, z: number): number | null {
  const f = getBridgeFrame();
  const { lx, lz } = bridgeLocal(x, z);
  if (Math.abs(lx) > f.length / 2 + 0.2 || Math.abs(lz) > f.width / 2 + 0.05) return null;
  const { yA, yB } = getBridgeDeck();
  // The arch fades to zero at the deck ends so the planks meet the road without a step.
  const t = clamp(lx / (f.length / 2 + 0.2), -1, 1);
  const base = yA + (yB - yA) * clamp(lx / (2 * (f.length / 2 + 1.0)) + 0.5, 0, 1);
  const arch = f.rise * (1 - t * t);
  return base + arch;
}

let riverBridgeDeckCache: { yA: number; yB: number } | null = null;
function getRiverBridgeDeck(): { yA: number; yB: number } {
  if (!riverBridgeDeckCache) {
    const f = getRiverBridgeFrame();
    const half = f.length / 2;
    const reach = half + 1.0;
    const yA = gradedHeight(f.x - f.ax * reach, f.z - f.az * reach) + 0.05;
    const yB = gradedHeight(f.x + f.ax * reach, f.z + f.az * reach) + 0.05;
    riverBridgeDeckCache = { yA, yB };
  }
  return riverBridgeDeckCache;
}

export function riverBridgeDeckAt(x: number, z: number): number | null {
  const f = getRiverBridgeFrame();
  const { lx, lz } = riverBridgeLocal(x, z);
  if (Math.abs(lx) > f.length / 2 + 0.2 || Math.abs(lz) > f.width / 2 + 0.05) return null;
  const { yA, yB } = getRiverBridgeDeck();
  const t = clamp(lx / (f.length / 2 + 0.2), -1, 1);
  const base = yA + (yB - yA) * clamp(lx / (2 * (f.length / 2 + 1.0)) + 0.5, 0, 1);
  const arch = f.rise * (1 - t * t);
  return base + arch;
}

/** Walking surface: bridge deck wins over the carved channel beneath it. */
export function walkHeightAt(x: number, z: number): number {
  const deck = bridgeDeckAt(x, z) ?? riverBridgeDeckAt(x, z);
  const h = heightAt(x, z);
  return deck !== null && deck > h ? deck : h;
}

/** The stream is shallow but off-limits on foot; the bridge deck is the crossing. */
export function isStreamBlocked(x: number, z: number): boolean {
  if (streamDistance(x, z) >= STREAM.blockHalf) return false;
  return !onBridge(x, z, 0.12);
}

export function isRiverBlocked(x: number, z: number): boolean {
  if (riverDistance(x, z) >= RIVER.blockHalf) return false;
  return !onRiverBridge(x, z, 0.12);
}

export interface Gradient {
  x: number;
  z: number;
}

/** Height gradient in world units per unit (pointing uphill). */
export function gradientAt(x: number, z: number, eps = 0.9): Gradient {
  const hx = heightAt(x + eps, z) - heightAt(x - eps, z);
  const hz = heightAt(x, z + eps) - heightAt(x, z - eps);
  return { x: hx / (2 * eps), z: hz / (2 * eps) };
}

export function terrainNormal(x: number, z: number, eps = 0.9): THREE.Vector3 {
  const g = gradientAt(x, z, eps);
  return new THREE.Vector3(-g.x, 1, -g.z).normalize();
}

/** Height of the ridge top near a position, used for habitat masks and placement. */
export function ridgeFactor(x: number, z: number): number {
  const rx = x + 55;
  const rz = z + 158;
  const ca = Math.cos(-0.22);
  const sa = Math.sin(-0.22);
  const u = rx * ca - rz * sa;
  const v = rx * sa + rz * ca;
  return Math.exp(-Math.pow(u / 220, 4)) * Math.exp(-Math.pow(v / 68, 2));
}

// ---------- Terrain colour palette (linear working space) ----------

type RGB = [number, number, number];

function hex(h: string): RGB {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
}

const PAL = {
  grassDeep: hex('#347a38'),
  grassMid: hex('#58a33d'),
  grassLush: hex('#8ac84a'),
  grassWarm: hex('#aed056'),
  grassGold: hex('#c8c95f'),
  grassHigh: hex('#83b34c'),
  rockGray: hex('#8a8f8c'),
  rockWarm: hex('#a8a291'),
  rockLight: hex('#cfc9b8'),
  rockDark: hex('#5a6062'),
  rockMoss: hex('#6f9048'),
  sandLight: hex('#ead9ac'),
  sandDark: hex('#cdb98a'),
  wetSand: hex('#a59c78'),
  seabed: hex('#3b7a70'),
  snowBlue: hex('#b9c7d8'),
  snowWhite: hex('#eef3f9'),
};

const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Painted ground colour from height, slope and noise. surf (optional) receives [rockAmount, shoreAmount]. */
export function terrainColor(x: number, z: number, h: number, gx: number, gz: number, surf?: number[]): RGB {
  const slope = Math.hypot(gx, gz);
  const nBig = fbm2(x * 0.009 + 11.2, z * 0.009 - 4.4, 3, 2.03, 0.5, 61);
  const nMid = fbm2(x * 0.028 - 3.1, z * 0.028 + 7.7, 3, 2.05, 0.5, 67);
  const nFine = fbm2(x * 0.1 + 5.2, z * 0.1 - 8.1, 2, 2.0, 0.5, 71);

  // Fresh meadow greens with warmer, drier patches.
  let col = mix(PAL.grassDeep, PAL.grassMid, smoothstep(0.27, 0.56, nBig));
  col = mix(col, PAL.grassLush, 0.72 * smoothstep(0.42, 0.72, nBig));
  col = mix(col, PAL.grassWarm, 0.42 * smoothstep(0.52, 0.8, nMid));
  col = mix(col, PAL.grassGold, 0.4 * smoothstep(0.62, 0.86, nMid) * smoothstep(0.28, 0.7, nBig));
  col = mix(col, PAL.grassHigh, 0.28 * smoothstep(34, 58, h));
  // Rich undergrowth below the blades so gaps in the grass read as shade, not lawn.
  // Kept fairly bright so distant hills beyond the grass ring stay lush green.
  col = mix(col, PAL.grassDeep, 0.22 + 0.18 * smoothstep(0.3, 0.72, nMid));
  col = [col[0] * 0.8, col[1] * 0.92, col[2] * 0.66];

  // Region style: tint and extra blue-grey rock (for example the highland).
  const rb = regionBlendAt(x, z);
  const tr0 = rb.terrainTint[0];
  const tr1 = rb.terrainTint[1];
  const tr2 = rb.terrainTint[2];
  const rockBias = rb.rockBias;
  const snow = rb.snow;

  // Rock on steep faces and the high ridge.
  let rockW = smoothstep(0.44, 0.74, slope) * 0.95;
  rockW += smoothstep(48, 66, h) * (0.3 + 0.45 * smoothstep(0.3, 0.62, nMid));
  rockW += rockBias * (0.4 + 0.4 * smoothstep(0.3, 0.7, nMid));
  rockW = clamp(rockW, 0, 1);
  let rockCol = mix(PAL.rockGray, PAL.rockWarm, smoothstep(0.25, 0.75, nFine));
  rockCol = mix(rockCol, PAL.rockLight, 0.6 * smoothstep(40, 72, h) * (0.35 + 0.65 * nMid) + 0.25 * smoothstep(0.55, 0.8, nFine));
  rockCol = mix(rockCol, PAL.rockDark, 0.5 * smoothstep(0.52, 0.82, nMid) * smoothstep(0.65, 1.25, slope));
  // Moss and grass cling to ledges and gentler shelves of the rock.
  const ledgeMoss = rockW * smoothstep(0.36, 0.62, nMid) * (1 - smoothstep(0.62, 0.95, slope)) * 0.72;
  rockCol = mix(rockCol, PAL.rockMoss, ledgeMoss);
  // Cooler blue-grey stone where the region asks for it.
  rockCol = [rockCol[0] * tr0 * 0.94, rockCol[1] * tr1, rockCol[2] * tr2 * 1.1];
  col = mix(col, rockCol, rockW);
  col = [col[0] * tr0, col[1] * tr1, col[2] * tr2];

  // Snow dusting: settles on gentle ground and rock shelves, thinner on steep faces.
  if (snow > 0.01) {
    const snowCol = mix(PAL.snowBlue, PAL.snowWhite, 0.35 + 0.55 * nFine);
    const cover = clamp(
      snow * (1.08 - 0.6 * smoothstep(0.34, 0.9, slope) - 0.3 * rockW * (1 - smoothstep(0.48, 0.78, nMid))),
      0,
      1,
    );
    col = mix(col, snowCol, cover * (0.8 + 0.2 * nFine));
  }

  // Pale sand at the shore.
  const sandW = smoothstep(2.15, 0.72, h);
  const sandCol = mix(PAL.sandDark, PAL.sandLight, 0.35 + 0.55 * nFine);
  col = mix(col, sandCol, sandW * 0.96);

  // Wet sand and sea bed under water.
  const wetW = smoothstep(0.38, -1.4, h);
  const wetCol = mix(PAL.wetSand, PAL.seabed, smoothstep(0.0, -4.5, h));
  col = mix(col, wetCol, wetW * 0.92);

  if (surf) {
    surf[0] = rockW * (1 - wetW) * (1 - sandW * 0.5);
    surf[1] = Math.max(sandW, wetW);
  }
  return col;
}

// ---------- Terrain material with a little world-space paint variation ----------

export function createTerrainMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.97,
    metalness: 0,
    dithering: true,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vTerrainPos;\nvarying vec2 vSurf;\nattribute vec2 aSurf;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n\tvTerrainPos = (modelMatrix * vec4(position, 1.0)).xyz;\n\tvSurf = aSurf;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTerrainPos;
        varying vec2 vSurf;
        float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
        float tNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x),
                     mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float tn = tNoise(vTerrainPos.xz * 0.37) * 0.55 + tNoise(vTerrainPos.xz * 1.45) * 0.45;
        float tn2 = tNoise(vTerrainPos.xz * 0.11 + 19.0);
        float fineN = tNoise(vTerrainPos.xz * 2.3 + 7.0);
        float grassDetail = (0.78 + tn * 0.32) * (0.9 + fineN * 0.2);
        // Rock gets layered strata, dark cracks and soft lichen patches.
        float strata = tNoise(vec2(vTerrainPos.x * 0.22 + vTerrainPos.y * 0.5, vTerrainPos.z * 0.22 - vTerrainPos.y * 0.42) + 3.0);
        float strata2 = tNoise(vec2(vTerrainPos.x * 0.55 + vTerrainPos.y * 1.3, vTerrainPos.z * 0.55 - vTerrainPos.y * 1.1) + 11.0);
        float crack = smoothstep(0.58, 0.74, tNoise(vTerrainPos.xz * 0.5 + vTerrainPos.y * 0.45 + 2.0));
        float coarse = tNoise(vTerrainPos.xz * 0.09 + 5.0);
        float rockDetail = (0.58 + strata * 0.5 + strata2 * 0.22 + coarse * 0.22) * (1.0 - crack * 0.32);
        float detail = mix(grassDetail, rockDetail, clamp(vSurf.x, 0.0, 1.0));
        diffuseColor.rgb *= detail;
        // Far-field grass layer: beyond the dense blade rings, the ground itself gets a tufted grass texture
        // and a tint that starts at the same terrain colour (multiplicative), so no bare ring shows.
        float farD = distance(cameraPosition.xz, vTerrainPos.xz);
        float farGrassW = smoothstep(30.0, 75.0, farD) * (1.0 - smoothstep(300.0, 370.0, farD));
        float farGrassMask = (1.0 - smoothstep(0.08, 0.45, vSurf.x)) * (1.0 - smoothstep(0.08, 0.45, vSurf.y));
        float clumpFar = tNoise(vTerrainPos.xz * 0.55 + 3.0);
        float bladeFar = tNoise(vTerrainPos.xz * 1.9 - 6.0);
        float tuftFar = smoothstep(0.32, 0.68, clumpFar * 0.45 + bladeFar * 0.55);
        vec3 farGrassTint = vec3(1.0, 1.04, 0.96) * (0.88 + 0.26 * tuftFar);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * farGrassTint, farGrassW * farGrassMask);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.07, 1.02, 0.82), smoothstep(0.55, 0.85, tn2) * 0.24 * (1.0 - vSurf.x));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.82, 1.02, 0.72), vSurf.x * smoothstep(0.52, 0.78, coarse) * 0.55);`,
      );
  };
  mat.customProgramCacheKey = () => 'aether-terrain-v7';
  return mat;
}

// ---------- Terrain mesh ----------

export function buildTerrain(material: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  group.name = 'terrain';
  const groups = 6; // 4 x 4 chunks per terrain super-chunk
  const groupSize = ISLAND_SIZE / groups;
  const seg = 56;
  const step = groupSize / seg;

  for (let gz = 0; gz < groups; gz++) {
    for (let gx = 0; gx < groups; gx++) {
      const x0 = -ISLAND_HALF + gx * groupSize;
      const z0 = -ISLAND_HALF + gz * groupSize;
      const verts = (seg + 1) * (seg + 1);
      const positions = new Float32Array(verts * 3);
      const normals = new Float32Array(verts * 3);
      const colors = new Float32Array(verts * 3);
      const surf = new Float32Array(verts * 2);
      const surfTmp = [0, 0];
      const indices = new Uint32Array(seg * seg * 6);

      let vi = 0;
      let si = 0;
      for (let j = 0; j <= seg; j++) {
        const z = z0 + j * step;
        for (let i = 0; i <= seg; i++) {
          const x = x0 + i * step;
          const h = heightAt(x, z);
          const g = gradientAt(x, z, 0.9);
          const inv = 1 / Math.sqrt(g.x * g.x + 1 + g.z * g.z);
          const nx = -g.x * inv;
          const ny = inv;
          const nz = -g.z * inv;
          positions[vi] = x;
          positions[vi + 1] = h;
          positions[vi + 2] = z;
          normals[vi] = nx;
          normals[vi + 1] = ny;
          normals[vi + 2] = nz;
          const c = terrainColor(x, z, h, g.x, g.z, surfTmp);
          colors[vi] = c[0];
          colors[vi + 1] = c[1];
          colors[vi + 2] = c[2];
          surf[si] = surfTmp[0];
          surf[si + 1] = surfTmp[1];
          vi += 3;
          si += 2;
        }
      }

      let ii = 0;
      for (let j = 0; j < seg; j++) {
        for (let i = 0; i < seg; i++) {
          const a = j * (seg + 1) + i;
          const b = a + 1;
          const c = a + (seg + 1);
          const d = c + 1;
          // Alternate the diagonal for nicer triangle shapes.
          if ((i + j) & 1) {
            indices[ii++] = a;
            indices[ii++] = c;
            indices[ii++] = b;
            indices[ii++] = b;
            indices[ii++] = c;
            indices[ii++] = d;
          } else {
            indices[ii++] = a;
            indices[ii++] = c;
            indices[ii++] = d;
            indices[ii++] = a;
            indices[ii++] = d;
            indices[ii++] = b;
          }
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.setAttribute('aSurf', new THREE.BufferAttribute(surf, 2));
      geo.setIndex(new THREE.BufferAttribute(indices, 1));
      geo.computeBoundingSphere();
      geo.computeBoundingBox();

      const mesh = new THREE.Mesh(geo, material);
      mesh.name = `terrain-${gx}-${gz}`;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  }
  return group;
}

/**
 * Small RGBA height lookup for the water shader: R/G/B hold terrain height
 * remapped to 0..1, so foam and colour follow the real coastline.
 */
export function createHeightLookupTexture(size = 320): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    const z = -ISLAND_HALF + ((j + 0.5) / size) * ISLAND_SIZE;
    for (let i = 0; i < size; i++) {
      const x = -ISLAND_HALF + ((i + 0.5) / size) * ISLAND_SIZE;
      const h = heightAt(x, z);
      const v = Math.round(clamp((h + 16) / 112, 0, 1) * 255);
      const k = (j * size + i) * 4;
      data[k] = v;
      data[k + 1] = v;
      data[k + 2] = v;
      data[k + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
