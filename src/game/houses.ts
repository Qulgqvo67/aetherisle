import * as THREE from 'three';
import { clamp, lerp, mulberry32 } from './noise';
import type { CollisionWorld } from './collision';
import type { Exclusion } from './grass';
import type { QualitySettings } from './quality';
import { Textures, applyTriplanar, roofAtlas } from './textures';

// ---------- Traits and palettes ----------

export type ShapeKind = 'cottage' | 'longhouse' | 'farmhouse' | 'l-shape' | 'townhouse' | 'tower-house' | 'cross-wing';
export type RoofType = 'gable' | 'hip' | 'cross-gable' | 'gambrel' | 'saltbox';
export type PorchKind = 'none' | 'front' | 'wrap' | 'stoop';
export type BalconyKind = 'none' | 'juliet' | 'front' | 'corner' | 'double';
export type WindowStyle = 'square' | 'shuttered' | 'flowerbox' | 'tall' | 'wide';

export interface HouseTraits {
  shape: ShapeKind;
  storeys: 1 | 2;
  roofType: RoofType;
  roofColour: string;
  wallColour: string;
  porch: PorchKind;
  balcony: BalconyKind;
  dormers: 0 | 1 | 2;
  windows: WindowStyle;
  doorStyle: string;
}

export const MAJOR_TRAITS: ReadonlyArray<keyof HouseTraits> = [
  'shape', 'storeys', 'roofType', 'roofColour', 'wallColour', 'porch', 'balcony', 'dormers', 'windows', 'doorStyle',
];

interface NamedColour {
  name: string;
  hex: string;
}

export const WALL_COLOURS: NamedColour[] = [
  { name: 'ivory', hex: '#f2e7cf' },
  { name: 'cream', hex: '#f4ddb1' },
  { name: 'butter', hex: '#eec673' },
  { name: 'apricot', hex: '#e6ac7d' },
  { name: 'terracotta', hex: '#cc7a58' },
  { name: 'rose', hex: '#e0a39a' },
  { name: 'sage', hex: '#a9b78a' },
  { name: 'moss', hex: '#8b9f70' },
  { name: 'sky', hex: '#a3c1d2' },
  { name: 'slate blue', hex: '#819dba' },
  { name: 'lavender', hex: '#bdaed4' },
  { name: 'sand', hex: '#dbc8a0' },
  { name: 'stone', hex: '#d1c9b7' },
  { name: 'mint', hex: '#afd2bc' },
  { name: 'coral', hex: '#df8d7f' },
  { name: 'mauve', hex: '#c7a2b6' },
];

export const ROOF_COLOURS: NamedColour[] = [
  { name: 'slate', hex: '#4c5e6e' },
  { name: 'chestnut', hex: '#7a4a36' },
  { name: 'brick', hex: '#aa4937' },
  { name: 'moss green', hex: '#5c7a54' },
  { name: 'charcoal', hex: '#404549' },
  { name: 'copper', hex: '#3e8a7f' },
  { name: 'clay', hex: '#c4693f' },
  { name: 'denim', hex: '#4f6d93' },
  { name: 'plum', hex: '#6d4c64' },
  { name: 'straw', hex: '#c9a35a' },
  { name: 'teal', hex: '#2f6f70' },
  { name: 'wine', hex: '#7a3644' },
];

export const DOOR_COLOURS: NamedColour[] = [
  { name: 'oak', hex: '#7b5334' },
  { name: 'forest', hex: '#3c6a49' },
  { name: 'barn', hex: '#a63d2e' },
  { name: 'navy', hex: '#2f4d70' },
  { name: 'mustard', hex: '#c8972f' },
  { name: 'teal', hex: '#2f7c7b' },
  { name: 'plum', hex: '#6a3f62' },
  { name: 'cream', hex: '#e6d9bd' },
];

const SHUTTER_COLOURS = ['#3e6b58', '#3c5f7d', '#8e3f35', '#5b4b3b', '#2f6f72', '#6b5a8d'];
const TRIM_COLOURS = ['#f6efdf', '#eadcc0', '#f4ebd8', '#dccdaf', '#f0e6cf', '#fff7e8'];
const STONE_COLOURS = ['#9c9587', '#8f8a80', '#a79d88', '#8a8983'];
const BLOOM_COLOURS = ['#e84a3c', '#f08c9b', '#f6cf4a', '#fff6ec', '#a274d8', '#ff8b4c'];
const GLASS_COLOURS: Array<[string, number]> = [
  ['#9fc6da', 0.44], ['#c8e1ec', 0.25], ['#ffd27d', 0.17], ['#ffe0a3', 0.09], ['#f4bb70', 0.05],
];

export const WINDOW_SPECS: Record<WindowStyle, { w: number; h: number; shutters: boolean; flowers: boolean }> = {
  square: { w: 1.0, h: 1.2, shutters: false, flowers: false },
  shuttered: { w: 1.0, h: 1.25, shutters: true, flowers: false },
  flowerbox: { w: 1.02, h: 1.15, shutters: false, flowers: true },
  tall: { w: 0.9, h: 1.55, shutters: false, flowers: false },
  wide: { w: 1.38, h: 1.1, shutters: false, flowers: false },
};

const SHAPES: ShapeKind[] = ['cottage', 'cottage', 'longhouse', 'longhouse', 'farmhouse', 'l-shape', 'l-shape', 'townhouse', 'tower-house', 'cross-wing', 'cross-wing'];
const ROOF_TYPES: RoofType[] = ['gable', 'hip', 'cross-gable', 'gambrel', 'saltbox'];
const PORCHES: PorchKind[] = ['none', 'front', 'wrap', 'stoop'];
const WINDOW_STYLES: WindowStyle[] = ['square', 'shuttered', 'flowerbox', 'tall', 'wide'];

const WALL_HEX: Record<string, string> = Object.fromEntries(WALL_COLOURS.map((c) => [c.name, c.hex]));
const ROOF_HEX: Record<string, string> = Object.fromEntries(ROOF_COLOURS.map((c) => [c.name, c.hex]));
const DOOR_HEX: Record<string, string> = Object.fromEntries(DOOR_COLOURS.map((c) => [c.name, c.hex]));

// ---------- Plans and dimensions ----------

export interface HouseDims {
  W: number;
  D: number;
  storeys: 1 | 2;
  wallH: number;
  roofH: number;
  wing: boolean;
  wingW: number;
  wingD: number;
  tower: boolean;
  towerR: number;
  porchW: number;
  porchD: number;
  halfW: number;
  halfD: number;
  radius: number;
}

export interface HousePlan {
  id: number;
  village: string;
  seed: number;
  traits: HouseTraits;
  doorOpen: boolean;
  dims: HouseDims;
}

export function allowedRoofs(shape: ShapeKind): RoofType[] {
  switch (shape) {
    case 'cottage': return ['gable', 'hip', 'saltbox', 'gambrel', 'cross-gable'];
    case 'longhouse': return ['gable', 'hip', 'gambrel', 'saltbox'];
    case 'farmhouse': return ['gambrel', 'gable', 'hip', 'saltbox'];
    case 'l-shape': return ['cross-gable', 'gable', 'hip'];
    case 'townhouse': return ['gable', 'hip', 'gambrel', 'saltbox'];
    case 'tower-house': return ['gable', 'hip', 'cross-gable'];
    case 'cross-wing': return ['cross-gable', 'gable', 'hip', 'saltbox'];
  }
}

export function deriveDims(traits: HouseTraits, seed: number): HouseDims {
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const r = () => rng();
  let W = 7;
  let D = 6;
  let wing = false;
  let wingW = 0;
  let wingD = 0;
  let tower = false;
  let towerR = 0;
  let roofH = 2.3;
  switch (traits.shape) {
    case 'cottage':
      W = 6.3 + r() * 1.7; D = 5.5 + r() * 1.0; roofH = 2.15 + r() * 0.45; break;
    case 'longhouse':
      W = 9.3 + r() * 1.8; D = 5.8 + r() * 1.0; roofH = 2.3 + r() * 0.45; break;
    case 'farmhouse':
      W = 9.7 + r() * 1.9; D = 6.4 + r() * 1.0; roofH = 2.6 + r() * 0.5; break;
    case 'l-shape':
      W = 6.4 + r() * 1.6; D = 5.6 + r() * 1.0; wing = true; wingW = 2.8 + r() * 0.9; wingD = D * (0.72 + r() * 0.14); roofH = 2.2 + r() * 0.45; break;
    case 'townhouse':
      W = 6.5 + r() * 1.4; D = 7.0 + r() * 1.1; roofH = 2.55 + r() * 0.5; break;
    case 'tower-house':
      W = 6.5 + r() * 1.3; D = 5.6 + r() * 1.1; tower = true; towerR = 1.5 + r() * 0.28; roofH = 2.3 + r() * 0.4; break;
    case 'cross-wing':
      W = 8.2 + r() * 1.4; D = 6.2 + r() * 1.0; roofH = 2.35 + r() * 0.45; break;
  }
  const storeys = traits.storeys;
  let wallH = storeys === 1 ? 2.82 + r() * 0.14 : 5.62 + r() * 0.28;
  if (traits.shape === 'townhouse') {
    roofH = 2.55 + r() * 0.5;
  }
  if (traits.shape === 'tower-house') roofH = 2.25 + r() * 0.35;
  // Floor level sits on a low stone plinth.
  const porchW = traits.porch === 'front' ? clamp(W * 0.62, 3.4, 5.6) : traits.porch === 'stoop' ? 2.8 : traits.porch === 'wrap' ? W + 3.0 : 0;
  const porchD = traits.porch === 'front' || traits.porch === 'wrap' ? 2.2 + r() * 0.35 : traits.porch === 'stoop' ? 1.5 : 0;
  const halfW = W / 2 + (wing ? wingW : 0) + (tower ? 1.2 : 0) + 0.5;
  const halfD = D / 2 + 2.8;
  const radius = Math.max(halfW, halfD);
  return { W, D, storeys, wallH, roofH, wing, wingW, wingD, tower, towerR, porchW, porchD, halfW, halfD, radius };
}

export function traitDifference(a: HouseTraits, b: HouseTraits): number {
  let d = 0;
  for (const key of MAJOR_TRAITS) if (a[key] !== b[key]) d++;
  return d;
}

/**
 * Sample a plan. Rejects plans that look too similar to a neighbour within 28 m:
 * every neighbour pair must differ in at least five major traits.
 */
export function createHousePlan(
  rng: () => number,
  id: number,
  village: string,
  neighbours: Array<{ x: number; z: number; traits: HouseTraits }>,
  x: number,
  z: number,
): HousePlan {
  let best: HousePlan | null = null;
  let bestScore = -1;
  for (let attempt = 0; attempt < 90; attempt++) {
    const shape = SHAPES[Math.floor(rng() * SHAPES.length)];
    const forcedTwo = shape === 'farmhouse' || shape === 'townhouse' || shape === 'tower-house';
    const storeys: 1 | 2 = forcedTwo ? 2 : shape === 'cottage' ? 1 : rng() < 0.52 ? 2 : 1;
    const roofs = allowedRoofs(shape);
    const roofType = roofs[Math.floor(rng() * roofs.length)];
    const roofColour = ROOF_COLOURS[Math.floor(rng() * ROOF_COLOURS.length)].name;
    const wallColour = WALL_COLOURS[Math.floor(rng() * WALL_COLOURS.length)].name;
    const porch = PORCHES[Math.floor(rng() * PORCHES.length)];
    let balcony: BalconyKind;
    if (storeys === 2) {
      const allowed: BalconyKind[] = shape === 'tower-house'
        ? ['none', 'none', 'front', 'juliet', 'corner']
        : ['none', 'none', 'front', 'juliet', 'corner', 'double'];
      balcony = allowed[Math.floor(rng() * allowed.length)];
    } else {
      balcony = rng() < 0.3 ? 'juliet' : 'none';
    }
    const canDormer = roofType === 'gable' || roofType === 'cross-gable' || roofType === 'gambrel' || roofType === 'saltbox';
    let dormers: 0 | 1 | 2 = 0;
    if (canDormer) {
      const roll = rng();
      dormers = roll < 0.42 ? 0 : roll < 0.8 ? 1 : 2;
      if (roofType === 'cross-gable') dormers = Math.min(dormers, 1) as 0 | 1 | 2;
    }
    if (shape === 'tower-house' && dormers === 2) dormers = 1;
    const windows = WINDOW_STYLES[Math.floor(rng() * WINDOW_STYLES.length)];
    const doorStyle = DOOR_COLOURS[Math.floor(rng() * DOOR_COLOURS.length)].name;
    const traits: HouseTraits = { shape, storeys, roofType, roofColour, wallColour, porch, balcony, dormers, windows, doorStyle };
    const seed = Math.floor(rng() * 0xffffffff) >>> 0;
    const doorOpen = rng() < 0.44;
    const dims = deriveDims(traits, seed);
    const plan: HousePlan = { id, village, seed, traits, doorOpen, dims };

    let minDiff = 99;
    for (const n of neighbours) {
      if (Math.hypot(n.x - x, n.z - z) <= 28) {
        minDiff = Math.min(minDiff, traitDifference(traits, n.traits));
      }
    }
    if (minDiff >= 5) return plan;
    if (minDiff > bestScore) {
      bestScore = minDiff;
      best = plan;
    }
  }
  return best as HousePlan;
}

// ---------- Geometry builders ----------

type RGB = [number, number, number];

function hexRgb(hex: string): RGB {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

function shade(rgb: RGB, s: number): RGB {
  return [rgb[0] * s, rgb[1] * s, rgb[2] * s];
}

/** Unit prism from a YZ profile, extruded along X in [-0.5, 0.5]. Base spans z -0.5..0.5, y 0..1. */
function buildRoofPrism(profile: Array<[number, number]>): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const push = (x: number, y: number, z: number, s: number) => {
    pos.push(x, y, z);
    col.push(s, s, s);
  };
  // Slopes
  for (let i = 0; i < profile.length - 1; i++) {
    const [z0, y0] = profile[i];
    const [z1, y1] = profile[i + 1];
    const dz = z1 - z0;
    const dy = y1 - y0;
    const len = Math.hypot(dz, dy) || 1;
    const ny = dz / len;
    const nz = -dy / len;
    const s = clamp(0.86 + 0.15 * ny + 0.13 * nz, 0.72, 1.1);
    // quad: front x=+.5? Both sides are rendered (DoubleSide material)
    push(-0.5, y0, z0, s); push(0.5, y0, z0, s); push(0.5, y1, z1, s);
    push(-0.5, y0, z0, s); push(0.5, y1, z1, s); push(-0.5, y1, z1, s);
  }
  // Gable caps
  for (const x of [-0.5, 0.5]) {
    for (let i = 1; i < profile.length - 1; i++) {
      push(x, profile[0][1], profile[0][0], 0.9);
      push(x, profile[i][1], profile[i][0], 0.9);
      push(x, profile[i + 1][1], profile[i + 1][0], 0.9);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildRoofHip(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const tri = (a: [number, number, number], b: [number, number, number], c: [number, number, number], s: number) => {
    pos.push(...a, ...b, ...c);
    col.push(s, s, s, s, s, s, s, s, s);
  };
  const A: [number, number, number] = [-0.5, 0, -0.5];
  const B: [number, number, number] = [0.5, 0, -0.5];
  const C: [number, number, number] = [0.5, 0, 0.5];
  const D: [number, number, number] = [-0.5, 0, 0.5];
  const R1: [number, number, number] = [-0.2, 1, 0];
  const R2: [number, number, number] = [0.2, 1, 0];
  // Back slope
  tri(A, B, R2, 0.82); tri(A, R2, R1, 0.82);
  // Front slope
  tri(D, R2, C, 1.04); tri(D, R1, R2, 1.04);
  // End hips
  tri(A, R1, D, 0.92); tri(B, C, R2, 0.95);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildRoofPyramid(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const tri = (a: [number, number, number], b: [number, number, number], c: [number, number, number], s: number) => {
    pos.push(...a, ...b, ...c);
    col.push(s, s, s, s, s, s, s, s, s);
  };
  const A: [number, number, number] = [-0.5, 0, -0.5];
  const B: [number, number, number] = [0.5, 0, -0.5];
  const C: [number, number, number] = [0.5, 0, 0.5];
  const D: [number, number, number] = [-0.5, 0, 0.5];
  const T: [number, number, number] = [0, 1, 0];
  tri(A, B, T, 0.82);
  tri(B, C, T, 0.95);
  tri(C, D, T, 1.05);
  tri(D, A, T, 0.9);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

export type PartKind =
  | 'wall' | 'wallPlaster' | 'wallStone' | 'wallBrick' | 'wallTimber' | 'wallSiding'
  | 'stone' | 'trim' | 'wood' | 'window' | 'shutter' | 'metal' | 'bloom' | 'tower'
  | 'roofGable' | 'roofHip' | 'roofGambrel' | 'roofPyramid' | 'roofSaltbox';

const ROOF_KIND: Record<RoofType, PartKind> = {
  gable: 'roofGable',
  hip: 'roofHip',
  'cross-gable': 'roofGable',
  gambrel: 'roofGambrel',
  saltbox: 'roofSaltbox',
};

const GEO_CACHE = new Map<PartKind, THREE.BufferGeometry>();

function unitBox(): THREE.BufferGeometry {
  return new THREE.BoxGeometry(1, 1, 1);
}

function getPartGeometry(kind: PartKind): THREE.BufferGeometry {
  let geo = GEO_CACHE.get(kind);
  if (geo) return geo;
  switch (kind) {
    case 'roofGable':
      geo = buildRoofPrism([[-0.5, 0], [0, 1], [0.5, 0]]);
      break;
    case 'roofGambrel':
      geo = buildRoofPrism([[-0.5, 0], [-0.32, 0.52], [0, 1], [0.32, 0.52], [0.5, 0]]);
      break;
    case 'roofSaltbox':
      geo = buildRoofPrism([[-0.5, 0], [-0.16, 1], [0.5, 0]]);
      break;
    case 'roofHip':
      geo = buildRoofHip();
      break;
    case 'roofPyramid':
      geo = buildRoofPyramid();
      break;
    case 'tower':
      geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 12, 1);
      break;
    default:
      geo = unitBox();
  }
  GEO_CACHE.set(kind, geo);
  return geo;
}

function wallTextureFor(kind: PartKind): THREE.Texture {
  switch (kind) {
    case 'wallStone': return Textures.stoneBlocks();
    case 'wallBrick': return Textures.brick();
    case 'wallTimber': return Textures.timber();
    case 'wallSiding': return Textures.siding();
    default: return Textures.plaster();
  }
}

function createPartMaterial(kind: PartKind): THREE.Material {
  switch (kind) {
    case 'wall':
    case 'wallPlaster':
    case 'wallStone':
    case 'wallBrick':
    case 'wallTimber':
    case 'wallSiding': {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
      applyTriplanar(mat, wallTextureFor(kind === 'wall' ? 'wallPlaster' : kind), 0.32);
      return mat;
    }
    case 'tower': {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
      applyTriplanar(mat, Textures.stoneBlocks(), 0.34);
      return mat;
    }
    case 'stone': {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0 });
      applyTriplanar(mat, Textures.stone(), 0.4);
      return mat;
    }
    case 'trim': {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0 });
      applyTriplanar(mat, Textures.paintedWood(), 0.5);
      return mat;
    }
    case 'wood': {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0 });
      applyTriplanar(mat, Textures.woodGrain(), 0.45);
      return mat;
    }
    case 'shutter': {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0 });
      applyTriplanar(mat, Textures.paintedWood(), 0.6);
      return mat;
    }
    case 'metal': {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.35 });
      applyTriplanar(mat, Textures.metal(), 0.6);
      return mat;
    }
    case 'roofGable':
    case 'roofHip':
    case 'roofGambrel':
    case 'roofPyramid':
    case 'roofSaltbox': {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
      applyTriplanar(mat, roofAtlas(), 0.42, 'aRoofMat');
      return mat;
    }
    case 'bloom':
      return new THREE.MeshBasicMaterial({ color: 0xffffff });
    case 'window': {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      mat.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vWinUv;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvWinUv = uv;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vWinUv;')
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            vec2 wf = fract(vWinUv * vec2(2.0, 2.0));
            float bar = step(wf.x, 0.08) + step(0.92, wf.x) + step(0.44, wf.x) * step(wf.x, 0.56);
            float barY = step(wf.y, 0.06) + step(0.94, wf.y) + step(0.47, wf.y) * step(wf.y, 0.53);
            float mullion = clamp(bar + barY, 0.0, 1.0);
            diffuseColor.rgb *= 1.0 - mullion * 0.64;
            diffuseColor.rgb += vec3(0.1, 0.11, 0.12) * smoothstep(0.55, 1.0, vWinUv.y) * (1.0 - mullion);`,
          );
      };
      mat.customProgramCacheKey = () => 'aether-window-v1';
      return mat;
    }
    default:
      return new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.82,
        metalness: 0.02,
        vertexColors: true,
        side: THREE.DoubleSide,
      });
  }
}

// ---------- Part lists ----------

export interface HousePart {
  kind: PartKind;
  m: THREE.Matrix4;
  r: number;
  g: number;
  b: number;
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scl = new THREE.Vector3();
const _rgb = new Map<string, RGB>();

function rgbOf(hex: string): RGB {
  let c = _rgb.get(hex);
  if (!c) {
    c = hexRgb(hex);
    _rgb.set(hex, c);
  }
  return c;
}

function makePart(kind: PartKind, hex: string, px: number, py: number, pz: number, sx: number, sy: number, sz: number, ry = 0, rx = 0, rz = 0, shadeMul = 1): HousePart {
  const c = rgbOf(hex);
  _pos.set(px, py, pz);
  _euler.set(rx, ry, rz, 'YXZ');
  _quat.setFromEuler(_euler);
  _scl.set(sx, sy, sz);
  const m = new THREE.Matrix4();
  m.compose(_pos, _quat, _scl);
  return { kind, m, r: c[0] * shadeMul, g: c[1] * shadeMul, b: c[2] * shadeMul };
}

// Colour object stored on geometry: roof geoms carry vertex colours; Vite/three needs a white
// base colour so instance colours show correctly on roof and box parts alike.

export interface HouseRecord {
  id: number;
  village: string;
  plan: HousePlan;
  x: number;
  y: number;
  z: number;
  yaw: number;
  near: HousePart[];
  far: HousePart[];
  doorWorld: { x: number; z: number };
  doorInsideWorld: { x: number; z: number };
  doorOutsideWorld: { x: number; z: number };
  doorOpen: boolean;
  doorWidth: number;
  interiorMinZLocal: number;
  /** Index into the roof material atlas (0 clay, 1 slate, 2 shingle, 3 thatch). */
  roofMat: number;
  /** World matrix and its inverse-friendly trig for LOD uploads. */
  c: number;
  s: number;
}

function chooseGlass(rng: () => number): string {
  let roll = rng();
  for (const [hex, weight] of GLASS_COLOURS) {
    if (roll < weight) return hex;
    roll -= weight;
  }
  return GLASS_COLOURS[0][0];
}

/**
 * Build all parts, colliders and exclusions for one planned house.
 * Local axes: +X right, +Z toward the street, origin at ground level in the middle of the main block.
 */
export function buildHouse(plan: HousePlan, x: number, y: number, z: number, yaw: number, collision: CollisionWorld, exclusions: Exclusion[]): HouseRecord {
  const d = plan.dims;
  const tr = plan.traits;
  const roofMat = /straw/i.test(tr.roofColour) ? 3
    : /slate|charcoal|denim|teal|plum/i.test(tr.roofColour) ? 1
    : /chestnut|moss/i.test(tr.roofColour) ? 2 : 0;
  const wallKinds = ['wallPlaster', 'wallStone', 'wallBrick', 'wallTimber', 'wallSiding'] as const;
  const wallKind: PartKind = wallKinds[plan.seed % wallKinds.length];
  const rng = mulberry32(plan.seed);
  const nearParts: HousePart[] = [];
  const farParts: HousePart[] = [];

  const wallHex = WALL_HEX[tr.wallColour];
  const roofHex = ROOF_HEX[tr.roofColour];
  const doorHex = DOOR_HEX[tr.doorStyle];
  const trimHex = TRIM_COLOURS[Math.floor(rng() * TRIM_COLOURS.length)];
  const shutterHex = SHUTTER_COLOURS[Math.floor(rng() * SHUTTER_COLOURS.length)];
  const stoneHex = STONE_COLOURS[Math.floor(rng() * STONE_COLOURS.length)];
  const bloomHex = BLOOM_COLOURS[Math.floor(rng() * BLOOM_COLOURS.length)];
  const woodHex = ['#7c5a3b', '#6b4b32', '#8a6847'][Math.floor(rng() * 3)];
  const deckHex = ['#876446', '#775538', '#94704f'][Math.floor(rng() * 3)];

  const near = (kind: PartKind, hex: string, px: number, py: number, pz: number, sx: number, sy: number, sz: number, ry = 0, rx = 0, rz = 0, mul = 1) => {
    nearParts.push(makePart(kind, hex, px, py, pz, sx, sy, sz, ry, rx, rz, mul));
  };
  const far = (kind: PartKind, hex: string, px: number, py: number, pz: number, sx: number, sy: number, sz: number, ry = 0, rx = 0, rz = 0, mul = 1) => {
    farParts.push(makePart(kind, hex, px, py, pz, sx, sy, sz, ry, rx, rz, mul));
  };

  const { W, D, wallH, roofH, storeys } = d;
  const t = 0.26;
  const y0 = 0.22;
  const eaveY = y0 + wallH;
  const ov = 0.48;
  const dw = 1.3;
  const dh = 2.12;
  const doorOpen = plan.doorOpen;

  // ---------- Collision registration (local box -> world) ----------
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const toWorld = (lx: number, lz: number) => ({ x: x + c * lx + s * lz, z: z - s * lx + c * lz });
  const addBoxCollider = (lx: number, lz: number, hx: number, hz: number, rotOffset: number, kind: 'house' | 'prop' | 'wall' | 'fence', tag: string) => {
    const p = toWorld(lx, lz);
    collision.addBox(p.x, p.z, hx, hz, yaw + rotOffset, kind, { tag, houseId: plan.id });
  };
  const addCircleCollider = (lx: number, lz: number, r: number, kind: 'house' | 'prop', tag: string) => {
    const p = toWorld(lx, lz);
    collision.addCircle(p.x, p.z, r, kind, { tag, houseId: plan.id });
  };

  // ---------- Main block: plinth, walls with doorway gap ----------
  near('stone', stoneHex, 0, -0.15, 0, W + 0.34, 0.74, D + 0.34);
  far('stone', stoneHex, 0, -0.15, 0, W + 0.34, 0.74, D + 0.34);

  const L1 = W / 2 - dw / 2;
  const sideCenter = (W / 2 + dw / 2) / 2;
  const wallY = y0 + wallH / 2;
  const frontZ = D / 2 - t / 2;

  // front wall left + right of the door, lintel above
  near(wallKind, wallHex, -sideCenter, wallY, frontZ, L1, wallH, t);
  near(wallKind, wallHex, sideCenter, wallY, frontZ, L1, wallH, t);
  near(wallKind, wallHex, 0, y0 + dh + (wallH - dh) / 2, frontZ, dw, wallH - dh, t);
  near(wallKind, wallHex, 0, wallY, -D / 2 + t / 2, W, wallH, t);
  near(wallKind, wallHex, -W / 2 + t / 2, wallY, 0, t, wallH, D - 2 * t);
  near(wallKind, wallHex, W / 2 - t / 2, wallY, 0, t, wallH, D - 2 * t);

  addBoxCollider(-sideCenter, frontZ, L1 / 2, t / 2 + 0.015, 0, 'house', 'wall');
  addBoxCollider(sideCenter, frontZ, L1 / 2, t / 2 + 0.015, 0, 'house', 'wall');
  addBoxCollider(0, -D / 2 + t / 2, W / 2, t / 2 + 0.015, 0, 'house', 'wall');
  addBoxCollider(-W / 2 + t / 2, 0, t / 2 + 0.015, D / 2 - t, 0, 'house', 'wall');
  addBoxCollider(W / 2 - t / 2, 0, t / 2 + 0.015, D / 2 - t, 0, 'house', 'wall');

  // Interior: only visible and reachable with an open door.
  if (doorOpen) {
    near('wood', '#7b5b3d', 0, y0 + 0.02, 0, W - 2 * t, 0.08, D - 2 * t);
    near(wallKind, wallHex, 0, eaveY - 0.06, 0, W - 2 * t + 0.04, 0.1, D - 2 * t + 0.04);
    // A rug and a little table so the inside feels lived in.
    const rugHex = ['#a84a3e', '#476c8a', '#8a6a3f'][Math.floor(rng() * 3)];
    near('trim', rugHex, 0, y0 + 0.07, -0.2, Math.min(2.4, W * 0.42), 0.02, Math.min(2.0, D * 0.36));
    const tx = (rng() < 0.5 ? -1 : 1) * (W / 2 - 1.05);
    near('wood', woodHex, tx, y0 + 0.78, -D / 2 + 1.0, 1.1, 0.1, 0.7);
    for (const [lx, lz] of [[-0.42, -0.22], [0.42, -0.22], [-0.42, 0.22], [0.42, 0.22]]) {
      near('wood', '#5f422b', tx + lx, y0 + 0.39, -D / 2 + 1.0 + lz, 0.09, 0.72, 0.09);
    }
  }

  // ---------- Door ----------
  near('trim', trimHex, -dw / 2 - 0.08, y0 + dh / 2 + 0.03, D / 2 + 0.03, 0.16, dh + 0.14, 0.16);
  near('trim', trimHex, dw / 2 + 0.08, y0 + dh / 2 + 0.03, D / 2 + 0.03, 0.16, dh + 0.14, 0.16);
  near('trim', trimHex, 0, y0 + dh + 0.09, D / 2 + 0.05, dw + 0.5, 0.18, 0.2);
  near('stone', '#a7a091', 0, 0.07, D / 2 + 0.42, dw + 0.55, 0.14, 0.72);
  if (!doorOpen) {
    near('wood', doorHex, 0, y0 + dh / 2 + 0.02, D / 2 - 0.03, dw - 0.06, dh - 0.04, 0.09);
    near('window', chooseGlass(rng), 0, y0 + 1.52, D / 2 + 0.025, 0.5, 0.6, 0.03);
    near('metal', '#d8b25c', dw / 2 - 0.2, y0 + 1.02, D / 2 + 0.035, 0.09, 0.09, 0.07);
    addBoxCollider(0, D / 2 - 0.05, dw / 2 - 0.02, 0.08, 0, 'house', 'door-closed');
  } else {
    const a = 1.78;
    const hingeX = -dw / 2 + 0.03;
    const hingeZ = D / 2 - 0.12;
    const panelLen = dw - 0.06;
    const dirX = Math.cos(a);
    const dirZ = -Math.sin(a);
    const pcx = hingeX + dirX * panelLen * 0.5;
    const pcz = hingeZ + dirZ * panelLen * 0.5;
    near('wood', doorHex, pcx, y0 + dh / 2 + 0.02, pcz, panelLen, dh - 0.04, 0.08, a);
    // Window inserts follow the panel orientation.
    const sx = pcx + Math.sin(a) * 0.05;
    const sz = pcz + Math.cos(a) * 0.05;
    near('window', chooseGlass(rng), sx, y0 + 1.52, sz, 0.5, 0.6, 0.03, a);
    const kx = hingeX + dirX * (panelLen - 0.18) + Math.sin(a) * -0.055;
    const kz = hingeZ + dirZ * (panelLen - 0.18) + Math.cos(a) * -0.055;
    near('metal', '#d8b25c', kx, y0 + 1.02, kz, 0.09, 0.09, 0.07, a);
    addBoxCollider(pcx, pcz, panelLen / 2, 0.055, a, 'house', 'door-open-panel');
  }

  // ---------- Windows ----------
  const spec = WINDOW_SPECS[tr.windows];
  const addWindow = (
    face: 'front' | 'back' | 'left' | 'right',
    baseU: number,
    baseV: number,
    u: number,
    yc: number,
    ww: number,
    wh: number,
    originX = 0,
    originZ = 0,
  ) => {
    const off = (dOut: number) => ({ x: originX + baseU * (dOut) + (face === 'front' || face === 'back' ? 1 : 0) * 0, z: originZ + baseV * dOut });
    // face axes: tangent T, outward normal N
    let tx = 1, tz = 0, nx = 0, nz = 1, ry = 0;
    if (face === 'front') { tx = 1; tz = 0; nx = 0; nz = 1; ry = 0; }
    else if (face === 'back') { tx = -1; tz = 0; nx = 0; nz = -1; ry = Math.PI; }
    else if (face === 'right') { tx = 0; tz = -1; nx = 1; nz = 0; ry = Math.PI / 2; }
    else { tx = 0; tz = 1; nx = -1; nz = 0; ry = -Math.PI / 2; }
    void off;
    const px = originX + tx * u + nx * 0.0;
    const pz = originZ + tz * u + nz * 0.0;
    const put = (kind: PartKind, hex: string, du: number, dy: number, dn: number, sx: number, sy: number, sz: number, mul = 1) => {
      near(kind, hex, px + tx * du + nx * dn, yc + dy, pz + tz * du + nz * dn, sx, sy, sz, ry, 0, 0, mul);
    };
    put('trim', trimHex, 0, 0, 0.045, ww + 0.22, wh + 0.22, 0.09);
    put('window', chooseGlass(rng), 0, 0, 0.1, ww, wh, 0.05);
    put('trim', trimHex, 0, -wh / 2 - 0.11, 0.13, ww + 0.38, 0.1, 0.22);
    if (spec.shutters) {
      put('shutter', shutterHex, -(ww / 2 + ww * 0.22 + 0.07), 0, 0.075, ww * 0.42, wh + 0.06, 0.07);
      put('shutter', shutterHex, ww / 2 + ww * 0.22 + 0.07, 0, 0.075, ww * 0.42, wh + 0.06, 0.07);
    }
    if (spec.flowers) {
      put('wood', woodHex, 0, -wh / 2 - 0.24, 0.19, ww + 0.14, 0.2, 0.28);
      put('bloom', bloomHex, 0, -wh / 2 - 0.1, 0.2, ww + 0.04, 0.16, 0.25);
    }
  };
  const addFarWindow = (lx: number, yc: number, lz: number, ww: number, wh: number, ry = 0) => {
    far('window', chooseGlass(rng), lx, yc, lz, ww * 1.04, wh * 1.04, 0.08, ry);
  };

  const fz = D / 2;
  const groundY = y0 + 1.66;
  const upperY = y0 + 2.92 + 1.52;
  const winYFar = groundY;
  // Ground floor front: two windows flanking the door.
  const frontXs = d.tower
    ? [W * 0.27]
    : W > 9.6 ? [-W * 0.4, -W * 0.25, W * 0.25, W * 0.4] : [-W * 0.29, W * 0.29];
  for (const wx of frontXs) {
    const ww = W > 9.6 && Math.abs(wx) > W * 0.33 ? spec.w * 0.9 : spec.w;
    addWindow('front', 0, 0, wx, groundY, ww, spec.h, 0, fz);
  }
  // Upper floor front
  if (storeys === 2) {
    const upXs = d.tower ? [W * 0.24] : W > 8.4 ? [-W * 0.32, 0, W * 0.32] : [-W * 0.24, W * 0.24];
    for (const wx of upXs) addWindow('front', 0, 0, wx, upperY, spec.w, spec.h, 0, fz);
  }
  // Back
  for (const bx of [-W * 0.26, W * 0.26]) addWindow('back', 0, 0, bx, groundY, spec.w, spec.h, 0, -fz);
  if (storeys === 2) for (const bx of [-W * 0.26, W * 0.26]) addWindow('back', 0, 0, bx, upperY, spec.w, spec.h, 0, -fz);
  // Sides
  for (const side of [-1, 1] as const) {
    const face = side < 0 ? 'left' : 'right';
    const xBase = side * (W / 2);
    addWindow(face, 0, 0, side > 0 ? 0.4 : -0.4, groundY, spec.w * 0.92, spec.h, xBase, 0);
    if (storeys === 2) addWindow(face, 0, 0, side > 0 ? -0.4 : 0.4, upperY, spec.w * 0.92, spec.h, xBase, 0);
  }
  // Simple far window strips (front + upper if present).
  if (!d.tower) addFarWindow(-W * 0.27, winYFar, D / 2 + 0.04, spec.w, spec.h);
  addFarWindow(W * 0.27, winYFar, D / 2 + 0.04, spec.w, spec.h);
  if (storeys === 2) {
    if (!d.tower) addFarWindow(-W * 0.25, upperY, D / 2 + 0.04, spec.w, spec.h);
    addFarWindow(W * 0.25, upperY, D / 2 + 0.04, spec.w, spec.h);
  }
  far('wood', doorHex, 0, y0 + dh / 2, D / 2 + 0.04, dw - 0.08, dh - 0.04, 0.1);

  // ---------- Wing (L-shape) ----------
  let wingMinX = -W / 2;
  if (d.wing) {
    const ww = d.wingW;
    const wd = d.wingD;
    const wcx = -W / 2 - ww / 2;
    const wcz = -D / 2 + wd / 2;
    const wFront = -D / 2 + wd;
    wingMinX = -W / 2 - ww - ov;
    near('stone', stoneHex, wcx, -0.15, wcz, ww + 0.34, 0.74, wd + 0.34);
    far('stone', stoneHex, wcx, -0.15, wcz, ww + 0.34, 0.74, wd + 0.34);
    near(wallKind, wallHex, wcx, wallY, wFront - t / 2, ww, wallH, t);
    near(wallKind, wallHex, -W / 2 - ww + t / 2, wallY, wcz, t, wallH, wd - t);
    addBoxCollider(wcx, wFront - t / 2, ww / 2, t / 2 + 0.015, 0, 'house', 'wall');
    addBoxCollider(-W / 2 - ww + t / 2, wcz, t / 2 + 0.015, (wd - t) / 2, 0, 'house', 'wall');
    // Wing roof, ridge along Z (rotated quarter turn).
    const wroofH = roofH * 0.94;
    near('roofGable', roofHex, wcx, eaveY, wcz, wd + ov * 2, wroofH, ww + ov * 2, Math.PI / 2);
    far('roofGable', roofHex, wcx, eaveY, wcz, wd + ov * 2, wroofH, ww + ov * 2, Math.PI / 2);
    near('trim', trimHex, wcx, eaveY - 0.02, wcz, ww + ov * 2 - 0.05, 0.12, wd + ov * 2 - 0.05);
    near('trim', trimHex, wcx, eaveY - 0.02, wFront + ov - 0.02, ww + ov * 2, 0.16, 0.12);
    // Wing windows
    near('trim', trimHex, wcx, y0 + 1.68, wFront + 0.045, spec.w + 0.22, spec.h + 0.22, 0.09);
    near('window', chooseGlass(rng), wcx, y0 + 1.68, wFront + 0.1, spec.w, spec.h, 0.05);
    near('trim', trimHex, wcx, y0 + 1.68 - spec.h / 2 - 0.11, wFront + 0.13, spec.w + 0.38, 0.1, 0.22);
    if (spec.shutters) {
      near('shutter', shutterHex, wcx - spec.w * 0.72, y0 + 1.68, wFront + 0.075, spec.w * 0.42, spec.h + 0.06, 0.07);
      near('shutter', shutterHex, wcx + spec.w * 0.72, y0 + 1.68, wFront + 0.075, spec.w * 0.42, spec.h + 0.06, 0.07);
    }
    if (storeys === 2) {
      near('trim', trimHex, wcx, upperY, wFront + 0.045, spec.w + 0.22, spec.h + 0.22, 0.09);
      near('window', chooseGlass(rng), wcx, upperY, wFront + 0.1, spec.w, spec.h, 0.05);
    }
    addFarWindow(wcx, winYFar, wFront + 0.04, spec.w, spec.h);
    far(wallKind, wallHex, wcx, wallY, wcz, ww, wallH, wd);
    far('window', chooseGlass(rng), wcx, winYFar, wFront + 0.05, spec.w, spec.h, 0.08);
  }

  // ---------- Tower (tower-house) ----------
  let towerCenter = { x: 0, z: 0 };
  if (d.tower) {
    const R = d.towerR;
    const tx = -W / 2 - 0.35;
    const tz = D / 2 - 0.55;
    towerCenter = { x: tx, z: tz };
    const towerH = wallH + 1.35;
    near('stone', stoneHex, tx, -0.15, tz, R * 2 + 0.3, 0.74, R * 2 + 0.3, 0, 0, 0, 1);
    far('stone', stoneHex, tx, -0.15, tz, R * 2 + 0.3, 0.74, R * 2 + 0.3);
    near('tower', wallHex, tx, y0 + towerH / 2, tz, R * 2, towerH, R * 2);
    far('tower', wallHex, tx, y0 + towerH / 2, tz, R * 2, towerH, R * 2);
    const tTop = y0 + towerH;
    near('tower', trimHex, tx, tTop - 0.02, tz, R * 2 + 0.2, 0.16, R * 2 + 0.2);
    near('roofPyramid', roofHex, tx, tTop + 0.05, tz, R * 2 + 0.75, 2.15, R * 2 + 0.75);
    far('roofPyramid', roofHex, tx, tTop + 0.05, tz, R * 2 + 0.75, 2.15, R * 2 + 0.75);
    // Tower windows facing the street
    for (const [dy, du] of [[1.7, -0.38], [1.7, 0.38], [4.4, 0.0]] as Array<[number, number]>) {
      const gx = tx + du;
      const gz = tz + R * 0.985;
      near('trim', trimHex, gx, y0 + dy, gz - R * 0.0, 0.72, 1.06, 0.1);
      near('window', chooseGlass(rng), gx, y0 + dy, gz + 0.035, 0.5, 0.82, 0.05);
    }
    addCircleCollider(tx, tz, R + 0.06, 'house', 'tower');
  }

  // ---------- Main roof ----------
  const roofKind = ROOF_KIND[tr.roofType];
  const rw = W + ov * 2;
  const rd = D + ov * 2;
  near(roofKind, roofHex, 0, eaveY, 0, rw, roofH, rd);
  far(roofKind, roofHex, 0, eaveY, 0, rw, roofH, rd);
  // Soffit and fascia
  near('trim', trimHex, 0, eaveY - 0.02, 0, rw - 0.06, 0.12, rd - 0.06);
  near('trim', trimHex, 0, eaveY - 0.02, D / 2 + ov - 0.02, rw, 0.16, 0.12);
  near('trim', trimHex, 0, eaveY - 0.02, -D / 2 - ov + 0.02, rw, 0.16, 0.12);
  if (tr.roofType === 'hip') {
    // hip roofs have no gable ends; add matching end fascias tucked under the hips
    near('trim', trimHex, W / 2 + ov - 0.02, eaveY - 0.02, 0, 0.12, 0.16, rd);
    near('trim', trimHex, -W / 2 - ov + 0.02, eaveY - 0.02, 0, 0.12, 0.16, rd);
  }

  // Cross gable (roof type or shape)
  const wantCross = tr.roofType === 'cross-gable' || tr.shape === 'cross-wing' || tr.shape === 'l-shape';
  if (wantCross) {
    const side = rng() < 0.5 ? -1 : 1;
    const secW = W * (0.36 + rng() * 0.08);
    const secOff = side * (W * 0.2);
    const secLen = rd * 0.8;
    const secZ = rd * 0.17;
    const secH = roofH * (0.9 + rng() * 0.06);
    near('roofGable', roofHex, secOff, eaveY + 0.01, secZ, secLen, secH, secW, Math.PI / 2);
    if (tr.roofType !== 'cross-gable' && tr.shape === 'cross-wing') far('roofGable', roofHex, secOff, eaveY + 0.01, secZ, secLen, secH, secW, Math.PI / 2);
    // little front fascia for the cross gable
    near('trim', trimHex, secOff, eaveY - 0.01, secZ + secLen / 2 - 0.04, secW + 0.06, 0.14, 0.12);
  } else if (tr.shape === 'l-shape') {
    // Wing roof already reads as a cross gable.
  }

  // ---------- Dormers ----------
  if (tr.dormers > 0) {
    const count = tr.dormers;
    const xs = count === 1 ? [(rng() < 0.5 ? -1 : 1) * W * 0.19] : [-W * 0.2, W * 0.2];
    const dW = 1.32;
    const dH = 1.16;
    const dD = 1.55;
    const cz = D * 0.29;
    const cy = eaveY + roofH * 0.34 + dH / 2;
    const frontFace = cz + dD / 2;
    for (const dx of xs) {
      near(wallKind, wallHex, dx, cy, cz, dW, dH, dD);
      near('roofGable', roofHex, dx, cy + dH / 2 - 0.02, cz - 0.05, dW + 0.42, 0.58, dD + 0.46);
      near('trim', trimHex, dx, cy + 0.12, frontFace + 0.03, 0.86, 0.8, 0.08);
      near('window', chooseGlass(rng), dx, cy + 0.12, frontFace + 0.085, 0.62, 0.58, 0.05);
      near('trim', trimHex, dx, cy - 0.3, frontFace + 0.12, 1.0, 0.08, 0.18);
    }
  }

  // ---------- Chimneys ----------
  const chimneyCount = rng() < 0.35 ? 2 : 1;
  for (let i = 0; i < chimneyCount; i++) {
    const cx = (i === 0 ? (rng() < 0.5 ? -1 : 1) : 0.02) * W * (i === 0 ? 0.27 : 0.05);
    const cz = -D * (0.14 + rng() * 0.1);
    const chTop = eaveY + roofH + 0.82;
    const chH = 1.75;
    near('stone', stoneHex, cx, chTop - chH / 2, cz, 0.7, chH, 0.7);
    near('trim', '#8f8a80', cx, chTop + 0.05, cz, 0.86, 0.12, 0.86);
    far('stone', stoneHex, cx, chTop - chH / 2, cz, 0.7, chH, 0.7);
    far('trim', '#8f8a80', cx, chTop + 0.05, cz, 0.86, 0.12, 0.86);
  }

  // Floor band on two-storey houses (cornice)
  if (storeys === 2 && tr.shape !== 'tower-house') {
    near('trim', trimHex, 0, y0 + 2.92, 0, W + 0.16, 0.16, D + 0.16);
  }

  // ---------- Porch ----------
  const doorWorld = toWorld(0, D / 2 + 0.05);
  const doorInsideWorld = toWorld(0, D / 2 - 1.35);
  const doorOutsideWorld = toWorld(0, D / 2 + (d.porchW > 0 ? d.porchD - 0.45 : 1.9));
  const porchTop = 0.2;
  const porchEave = 2.58 + rng() * 0.08;
  const gapHalf = 0.95;

  const addRail = (lx: number, lz: number, len: number, alongX: boolean, yBase: number) => {
    // top rail, bottom rail visual; one collider covers the open span
    const ry = alongX ? 0 : Math.PI / 2;
    near('wood', woodHex, lx, yBase + 0.86, lz, len, 0.1, 0.1, ry);
    near('wood', woodHex, lx, yBase + 0.42, lz, len, 0.07, 0.07, ry);
    // a few balusters
    const n = Math.max(2, Math.round(len / 0.55));
    for (let i = 1; i < n; i++) {
      const f = -len / 2 + (i / n) * len;
      near('trim', trimHex, lx + (alongX ? f : 0), yBase + 0.42, lz + (alongX ? 0 : f), 0.055, 0.86, 0.055);
    }
    addBoxCollider(lx, lz, len / 2, 0.085, ry, 'house', 'porch-rail');
  };
  const addPorchPost = (lx: number, lz: number, h: number) => {
    near('wood', trimHex, lx, porchTop + h / 2, lz, 0.17, h, 0.17);
    near('wood', woodHex, lx, porchTop + 0.09, lz, 0.26, 0.18, 0.26);
    addCircleCollider(lx, lz, 0.14, 'prop', 'porch-post');
  };

  if (tr.porch !== 'none') {
    const pw = d.porchW;
    const pd = d.porchD;
    const deckCz = D / 2 + pd / 2;
    near('wood', deckHex, 0, porchTop - 0.08, deckCz, pw, 0.16, pd);
    near('stone', stoneHex, 0, -0.02, D / 2 + pd - 0.16, pw + 0.04, 0.3, 0.3);
    // steps in the middle of the front rail gap
    near('stone', '#a7a091', 0, 0.08, D / 2 + pd + 0.26, 2.15, 0.12, 0.5);
    const postH = porchEave - porchTop;
    const fx = pw / 2 - 0.16;
    const fz = D / 2 + pd - 0.16;
    // roof
    near('roofGable', roofHex, 0, porchEave, deckCz, pw + 0.55, tr.porch === 'stoop' ? 0.6 : 0.78, pd + 0.6);
    near('trim', trimHex, 0, porchEave - 0.01, deckCz, pw + 0.45, 0.1, pd + 0.48);
    near('trim', trimHex, 0, porchEave - 0.01, D / 2 + pd + 0.27, pw + 0.55, 0.14, 0.11);
    addPorchPost(-fx, fz, postH);
    addPorchPost(fx, fz, postH);
    // side rails (wall to front post)
    addRail(-pw / 2 + 0.05, deckCz, pd - 0.2, false, porchTop);
    addRail(pw / 2 - 0.05, deckCz, pd - 0.2, false, porchTop);
    // front rail leaving a gap at the steps
    const segLen = pw / 2 - gapHalf;
    if (segLen > 0.25) {
      addRail(-(gapHalf + segLen / 2), D / 2 + pd - 0.04, segLen, true, porchTop);
      addRail(gapHalf + segLen / 2, D / 2 + pd - 0.04, segLen, true, porchTop);
    }
    if (tr.porch === 'wrap') {
      const sideLen = D * 0.56;
      const sideX = W / 2 + 0.75;
      const sideCz = D / 2 - sideLen / 2;
      for (const sgn of [-1, 1]) {
        near('wood', deckHex, sgn * sideX, porchTop - 0.08, sideCz, 1.5, 0.16, sideLen);
        addPorchPost(sgn * (W / 2 + 1.34), sideCz - sideLen / 2 + 0.12, postH);
        // outer side rail
        addRail(sgn * (W / 2 + 1.44), sideCz, sideLen - 0.1, false, porchTop);
        // end rail across the side deck
        addRail(sgn * sideX, sideCz - sideLen / 2 + 0.04, 1.4, true, porchTop);
        // small side roof (ridge runs along the side of the house, so rotate a quarter turn)
        near('roofGable', roofHex, sgn * (sideX - 0.06), porchEave, sideCz, sideLen + 0.55, 0.66, 1.9, Math.PI / 2);
        near('trim', trimHex, sgn * (sideX - 0.06), porchEave - 0.01, sideCz, sideLen + 0.45, 0.1, 1.82, Math.PI / 2);
      }
      far('wood', deckHex, 0, 0.3, deckCz, W + 3.1, 0.2, pd);
    } else {
      far('wood', deckHex, 0, 0.3, deckCz, pw, 0.2, pd);
    }
    far('roofGable', roofHex, 0, porchEave, deckCz, pw + 0.55, 0.78, pd + 0.6);
    far('wood', trimHex, -fx, (porchEave + porchTop) / 2, fz - 0.12, 0.17, postH, 0.17);
    far('wood', trimHex, fx, (porchEave + porchTop) / 2, fz - 0.12, 0.17, postH, 0.17);
  }

  // ---------- Balcony ----------
  if (tr.balcony !== 'none') {
    const addBalcony = (bx: number, bw: number, bd: number, yBase: number, withPosts: boolean) => {
      const bz = D / 2 + bd / 2;
      near('wood', deckHex, bx, yBase + 0.05, bz, bw, 0.12, bd);
      // Top and bottom rails with a row of slim balusters so the balcony reads as open woodwork.
      near('trim', trimHex, bx, yBase + 0.97, D / 2 + bd - 0.05, bw + 0.06, 0.09, 0.11);
      near('trim', trimHex, bx, yBase + 0.12, D / 2 + bd - 0.05, bw + 0.06, 0.08, 0.1);
      const nB = Math.max(3, Math.round(bw / 0.34));
      for (let i = 0; i <= nB; i++) {
        const u = -bw / 2 + (bw * i) / nB;
        near('trim', trimHex, bx + u, yBase + 0.54, D / 2 + bd - 0.05, 0.055, 0.8, 0.055);
      }
      // side rails
      near('trim', trimHex, bx - bw / 2 + 0.035, yBase + 0.97, bz, 0.1, 0.09, bd);
      near('trim', trimHex, bx + bw / 2 - 0.035, yBase + 0.97, bz, 0.1, 0.09, bd);
      for (const sgn of [-1, 1]) {
        for (let i = 1; i < 4; i++) {
          near('trim', trimHex, bx + sgn * (bw / 2 - 0.035), yBase + 0.54, D / 2 + (bd * i) / 4, 0.055, 0.8, 0.055);
        }
      }
      near('wood', woodHex, bx, yBase - 0.04, D / 2 + bd - 0.12, bw, 0.12, 0.12);
      if (withPosts) {
        for (const sgn of [-1, 1]) {
          const px = bx + sgn * (bw / 2 - 0.12);
          near('wood', trimHex, px, (yBase + 0.05) / 2, D / 2 + bd - 0.12, 0.15, yBase + 0.1, 0.15);
          addCircleCollider(px, D / 2 + bd - 0.12, 0.12, 'prop', 'balcony-post');
        }
      }
      far('wood', deckHex, bx, yBase + 0.05, bz, bw, 0.16, bd);
      far('trim', trimHex, bx, yBase + 0.9, D / 2 + bd - 0.05, bw, 0.14, 0.09);
      far('trim', trimHex, bx, yBase + 0.35, D / 2 + bd - 0.05, bw, 0.34, 0.05);
    };
    if (storeys === 2) {
      const yBase = y0 + 2.95;
      if (tr.balcony === 'juliet') {
        addBalcony(0, 1.85, 0.5, yBase - 0.07, false);
      } else if (tr.balcony === 'front') {
        addBalcony(0, clamp(W * 0.5, 2.8, 4.2), 1.25, yBase, true);
      } else if (tr.balcony === 'corner') {
        const sg = rng() < 0.5 ? -1 : 1;
        addBalcony(sg * W * 0.22, clamp(W * 0.38, 2.4, 3.4), 1.25, yBase, true);
      } else if (tr.balcony === 'double') {
        const bw = clamp(W * 0.34, 2.1, 3.0);
        addBalcony(-W * 0.24, bw, 1.2, yBase, true);
        addBalcony(W * 0.24, bw, 1.2, yBase, true);
      }
    } else {
      // One-storey houses only get a small Juliet balcony at the window.
      addBalcony(0, 1.7, 0.42, y0 + 1.05, false);
    }
  }

  // ---------- Roof extras for the far LOD (body cube hides gaps) ----------
  far(wallKind, wallHex, 0, y0 + wallH / 2, 0, W, wallH, D);

  // ---------- Exclusions so grass and flowers do not poke through walls/porches ----------
  exclusions.push({ x, z, r: Math.max(W / 2, D / 2) * 0.98 + 0.45 });
  if (d.wing) {
    const wc = toWorld(-W / 2 - d.wingW / 2, -D / 2 + d.wingD / 2);
    exclusions.push({ x: wc.x, z: wc.z, r: Math.hypot(d.wingW, d.wingD) * 0.56 + 0.35 });
  }
  if (d.tower) {
    const tc = toWorld(towerCenter.x, towerCenter.z);
    exclusions.push({ x: tc.x, z: tc.z, r: d.towerR + 0.4 });
  }
  if (d.porchW > 0) {
    const pc = toWorld(0, D / 2 + d.porchD / 2);
    exclusions.push({ x: pc.x, z: pc.z, r: Math.max(d.porchW / 2, d.porchD / 2) * 0.85 + 0.25 });
  }

  return {
    id: plan.id,
    village: plan.village,
    plan,
    x,
    y,
    z,
    yaw,
    near: nearParts,
    far: farParts,
    doorWorld,
    doorInsideWorld,
    doorOutsideWorld,
    doorOpen,
    doorWidth: dw,
    interiorMinZLocal: D / 2 - t,
    roofMat,
    c,
    s,
  };
}

// ---------- Instanced LOD renderer ----------

interface KindBuffer {
  kind: PartKind;
  mesh: THREE.InstancedMesh;
  capacity: number;
  count: number;
  roofAttr?: THREE.InstancedBufferAttribute;
}

export class HouseRenderer {
  readonly group = new THREE.Group();
  private readonly houses: HouseRecord[];
  private readonly buffers = new Map<PartKind, KindBuffer>();
  private quality: QualitySettings;
  private lastX = 1e9;
  private lastZ = 1e9;
  private lastNear = -1;
  private readonly pos = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly scl = new THREE.Vector3();
  private readonly mat = new THREE.Matrix4();
  private readonly world = new THREE.Matrix4();
  private readonly color = new THREE.Color();
  private readonly basis = new THREE.Matrix4();
  readonly stats = { total: 0, near: 0, far: 0, hidden: 0 };

  constructor(houses: HouseRecord[], quality: QualitySettings) {
    this.houses = houses;
    this.quality = quality;
    this.group.name = 'village-houses';
    this.stats.total = houses.length;

    const caps = new Map<PartKind, number>();
    for (const h of houses) {
      for (const p of h.near) caps.set(p.kind, (caps.get(p.kind) ?? 0) + 1);
      for (const p of h.far) caps.set(p.kind, (caps.get(p.kind) ?? 0) + 1);
    }
    const shadowed: PartKind[] = ['wall', 'stone', 'trim', 'wood', 'shutter', 'tower', 'roofGable', 'roofHip', 'roofGambrel', 'roofPyramid', 'roofSaltbox'];
    for (const [kind, cap] of caps) {
      const geo = getPartGeometry(kind);
      const mat = createPartMaterial(kind);
      const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, cap));
      mesh.name = `house-${kind}`;
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = shadowed.includes(kind);
      mesh.receiveShadow = true;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const buf: KindBuffer = { kind, mesh, capacity: cap, count: 0 };
      if (kind.startsWith('roof')) {
        const attr = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap)), 1);
        attr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aRoofMat', attr);
        buf.roofAttr = attr;
      }
      this.buffers.set(kind, buf);
      this.group.add(mesh);
    }
    this.update(0, 0, 0, 0, true);
  }

  setQuality(q: QualitySettings): void {
    this.quality = q;
  }

  /** Rebuild instance buffers when the camera has moved far enough or detail tier changed. */
  update(camX: number, camY: number, camZ: number, _yaw: number, force = false): void {
    const nearDist = this.quality.houseNearDistance;
    const farDist = this.quality.houseFarDistance;
    const moved = Math.hypot(camX - this.lastX, camZ - this.lastZ);
    if (!force && moved < 5.0 && this.lastNear === nearDist) return;
    this.lastX = camX;
    this.lastZ = camZ;
    this.lastNear = nearDist;

    for (const b of this.buffers.values()) b.count = 0;
    let nearCount = 0;
    let farCount = 0;
    let hidden = 0;

    for (const h of this.houses) {
      const dx = h.x - camX;
      const dz = h.z - camZ;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist > farDist) {
        hidden++;
        continue;
      }
      const useNear = dist <= nearDist;
      if (useNear) nearCount++;
      else farCount++;
      const parts = useNear ? h.near : h.far;
      this.world.set(
        h.c, 0, h.s, h.x,
        0, 1, 0, h.y,
        -h.s, 0, h.c, h.z,
        0, 0, 0, 1,
      );
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const b = this.buffers.get(part.kind);
        if (!b) continue;
        this.mat.multiplyMatrices(this.world, part.m);
        b.mesh.setMatrixAt(b.count, this.mat);
        this.color.setRGB(part.r, part.g, part.b);
        b.mesh.setColorAt(b.count, this.color);
        if (b.roofAttr) b.roofAttr.setX(b.count, h.roofMat);
        b.count++;
      }
    }
    for (const b of this.buffers.values()) {
      b.mesh.count = b.count;
      b.mesh.instanceMatrix.needsUpdate = true;
      if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
      if (b.roofAttr) b.roofAttr.needsUpdate = true;
      b.mesh.visible = b.count > 0;
    }
    this.stats.near = nearCount;
    this.stats.far = farCount;
    this.stats.hidden = hidden;
    void camY;
    void _yaw;
    void this.pos;
    void this.quat;
    void this.scl;
    void this.basis;
    void this.quality;
  }
}
