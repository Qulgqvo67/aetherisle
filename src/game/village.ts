import * as THREE from 'three';
import { clamp, fbm2, lerp, mulberry32, smoothstep } from './noise';
import type { CollisionWorld } from './collision';
import { isExcluded, type Exclusion } from './grass';
import {
  BRIDGE, ROADS, SQUARE_RADIUS, STREAM, VILLAGES, bridgeLocal, distanceToRoads, getBridgeFrame, getRoads, getStreamPath,
  nearestRoadInfo, nearestVillage, onBridge, onRiverBridge, streamDistance, riverDistance, type VillageDef,
} from './layout';
import { SPAWN, bridgeDeckAt, heightAt, isStreamBlocked, walkHeightAt } from './terrain';
import type { QualitySettings } from './quality';
import { Textures, applyTriplanar } from './textures';
import { HouseRenderer, buildHouse, createHousePlan, type HouseDims, type HouseRecord } from './houses';

// ---------- Small helpers ----------

interface Pt { x: number; z: number }
interface RGB { r: number; g: number; b: number }

function hexRgb(hex: string): RGB {
  const c = new THREE.Color(hex);
  return { r: c.r, g: c.g, b: c.b };
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scl = new THREE.Vector3();

type PropKind = 'stone' | 'wood' | 'iron' | 'ironCyl' | 'woodCyl' | 'lamp' | 'cloth' | 'produce';

interface PropPart {
  kind: PropKind;
  m: THREE.Matrix4;
  r: number;
  g: number;
  b: number;
}

const _propRgb = new Map<string, RGB>();
function propRgb(hex: string): RGB {
  let c = _propRgb.get(hex);
  if (!c) {
    c = hexRgb(hex);
    _propRgb.set(hex, c);
  }
  return c;
}

class PropParts {
  readonly parts: PropPart[] = [];

  add(kind: PropKind, hex: string, px: number, py: number, pz: number, sx: number, sy: number, sz: number, ry = 0, rx = 0, rz = 0, mul = 1): void {
    const c = propRgb(hex);
    _pos.set(px, py, pz);
    _euler.set(rx, ry, rz, 'YXZ');
    _quat.setFromEuler(_euler);
    _scl.set(sx, sy, sz);
    const m = new THREE.Matrix4();
    m.compose(_pos, _quat, _scl);
    this.parts.push({ kind, m, r: c.r * mul, g: c.g * mul, b: c.b * mul });
  }
}

const PROP_GEO: Record<PropKind, THREE.BufferGeometry> = {
  stone: new THREE.BoxGeometry(1, 1, 1),
  wood: new THREE.BoxGeometry(1, 1, 1),
  iron: new THREE.BoxGeometry(1, 1, 1),
  ironCyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 1),
  woodCyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 1),
  lamp: new THREE.BoxGeometry(1, 1, 1),
  cloth: new THREE.BoxGeometry(1, 1, 1),
  produce: new THREE.SphereGeometry(0.5, 8, 6),
};

function createPropMaterials(): Record<PropKind, THREE.Material> {
  const cloth = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  cloth.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vClothUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvClothUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vClothUv;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float cstripe = step(0.5, fract(vClothUv.x * 7.0 + vClothUv.y * 0.6));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.89, 0.78), cstripe * 0.72);`,
      );
  };
  cloth.customProgramCacheKey = () => 'aether-cloth-v1';
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0 });
  applyTriplanar(stoneMat, Textures.stone(), 0.45);
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  applyTriplanar(woodMat, Textures.woodGrain(), 0.5);
  const ironMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.25 });
  applyTriplanar(ironMat, Textures.metal(), 0.6);
  const woodCylMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  applyTriplanar(woodCylMat, Textures.woodGrain(), 0.5);
  return {
    stone: stoneMat,
    wood: woodMat,
    iron: ironMat,
    ironCyl: ironMat,
    woodCyl: woodCylMat,
    lamp: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    cloth,
    produce: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  };
}

function buildPropMeshes(parts: PropPart[], group: THREE.Group, mats: Record<PropKind, THREE.Material>): void {
  const buckets = new Map<PropKind, PropPart[]>();
  for (const p of parts) {
    let arr = buckets.get(p.kind);
    if (!arr) {
      arr = [];
      buckets.set(p.kind, arr);
    }
    arr.push(p);
  }
  const color = new THREE.Color();
  const shadowed: PropKind[] = ['stone', 'wood', 'iron', 'ironCyl', 'woodCyl', 'cloth'];
  for (const [kind, list] of buckets) {
    const mesh = new THREE.InstancedMesh(PROP_GEO[kind], mats[kind], list.length);
    mesh.name = `prop-${kind}`;
    mesh.castShadow = shadowed.includes(kind);
    mesh.receiveShadow = kind !== 'lamp' && kind !== 'produce';
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      mesh.setMatrixAt(i, p.m);
      color.setRGB(p.r, p.g, p.b);
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
}

function pointInPoly(yaw: number, x: number, z: number, lx: number, lz: number): Pt {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: x + c * lx + s * lz, z: z - s * lx + c * lz };
}

function yawToFace(dx: number, dz: number): number {
  return Math.atan2(dx, dz);
}

function yawAlongRoad(tx: number, tz: number): number {
  // CollisionWorld/part convention: local +X maps to (cos yaw, -sin yaw).
  return Math.atan2(-tz, tx);
}

function footprintCorners(d: HouseDims, x: number, z: number, yaw: number): Pt[] {
  const minX = -(d.W / 2 + (d.wing ? d.wingW : 0) + (d.tower ? 0.35 + d.towerR + 0.35 : 0) + 0.45);
  const maxX = d.W / 2 + 0.45;
  const minZ = -d.D / 2 - 0.45;
  // Roof eaves and wall corners define the footprint; porches and steps may reach closer to the street.
  const maxZ = d.D / 2 + 0.5;
  return [
    pointInPoly(yaw, x, z, minX, minZ),
    pointInPoly(yaw, x, z, maxX, minZ),
    pointInPoly(yaw, x, z, maxX, maxZ),
    pointInPoly(yaw, x, z, minX, maxZ),
  ];
}

/** Separating-axis test for two rectangles (4 corners each): true when closer than margin or overlapping. */
function rectsTooClose(a: Pt[], b: Pt[], margin: number): boolean {
  for (const r of [a, b]) {
    for (const i of [0, 1]) {
      const p = r[i];
      const q = r[i + 1];
      let nx = -(q.z - p.z);
      let nz = q.x - p.x;
      const l = Math.hypot(nx, nz) || 1;
      nx /= l;
      nz /= l;
      let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
      for (const pt of a) {
        const v = pt.x * nx + pt.z * nz;
        if (v < aMin) aMin = v;
        if (v > aMax) aMax = v;
      }
      for (const pt of b) {
        const v = pt.x * nx + pt.z * nz;
        if (v < bMin) bMin = v;
        if (v > bMax) bMax = v;
      }
      if (aMax + margin <= bMin || bMax + margin <= aMin) return false;
    }
  }
  return true;
}

// ---------- Public prop records (also used by tests) ----------

export interface WellInfo { village: string; x: number; z: number; r: number; y: number }
export interface StallInfo { village: string; x: number; z: number; yaw: number; theme: string }
export interface BenchInfo { village: string; x: number; z: number; yaw: number }
export interface FenceInfo { village: string; houseId: number; x: number; z: number; yaw: number; leftLen: number; rightLen: number; gateHalf: number; zLocal: number; houseW: number }
export interface LampInfo { x: number; z: number; r: number; village: string }
export interface WallInfo { x: number; z: number; yaw: number; len: number; roadId: string }
export interface OrnamentalTree { x: number; z: number; variant: number; scale: number; yaw: number; village: string }

export interface VillageSummary {
  id: string;
  name: string;
  x: number;
  z: number;
  radius: number;
  houses: number;
  openDoors: number;
  minNeighbourDiff: number;
}

export interface PropInfo {
  kind: 'well' | 'stall' | 'bench' | 'fence' | 'lamp' | 'low-wall' | 'porch-post' | 'stall-post' | 'stall-counter' | 'porch-rail' | 'yard-fence' | 'fence-post' | 'low-wall-seg' | 'bridge-rail' | 'door-closed' | 'door-open-panel' | 'balcony-post' | 'tower';
}

// ---------- Village system ----------

export class VillageSystem {
  readonly group = new THREE.Group();
  readonly houses: HouseRecord[] = [];
  readonly renderer: HouseRenderer;
  readonly wells: WellInfo[] = [];
  readonly stalls: StallInfo[] = [];
  readonly benches: BenchInfo[] = [];
  readonly fences: FenceInfo[] = [];
  readonly lamps: LampInfo[] = [];
  readonly lowWalls: WallInfo[] = [];
  readonly treeSpots: OrnamentalTree[] = [];
  readonly villages: VillageSummary[] = [];
  readonly propList: Array<{ kind: string; x: number; z: number; yaw?: number; r?: number; village?: string; houseId?: number; extra?: Record<string, number> }> = [];
  readonly bridge = { ...BRIDGE };
  readonly dbg = { cands: 0, tries: 0, rejRadius: 0, rejRoad: 0, rejSquare: 0, rejStream: 0, rejOverlap: 0, rejOutlier: 0, placed: 0, candRoadFail: 0, candOverlapFail: 0, byVillage: {} as Record<string, { cands: number; placed: number; roadFail: number; overlapFail: number }> };

  private readonly collision: CollisionWorld;
  private readonly exclusions: Exclusion[];
  private readonly props = new PropParts();
  private readonly propMats = createPropMaterials();
  private readonly propPoints: Array<{ x: number; z: number; r: number; kind: string }> = [];
  private readonly roadMeshes = new THREE.Group();
  private readonly streamMesh: THREE.Mesh;
  private readonly plazaMeshes: THREE.Mesh[] = [];
  private readonly plazaUniforms: Array<{ uCenter: { value: THREE.Vector2 } }> = [];
  private quality: QualitySettings;
  readonly stats: {
    houses: number;
    housesByVillage: Record<string, number>;
    outliers: number;
    lamps: number;
    lowWalls: number;
    fences: number;
    wells: number;
    stalls: number;
    benches: number;
    nearParts: number;
    farParts: number;
    colliderBoxes: number;
    exclusionCircles: number;
  };

  constructor(collision: CollisionWorld, exclusions: Exclusion[], quality: QualitySettings, timeUniform: { value: number }, cloudTexture: THREE.Texture) {
    this.group.name = 'village';
    this.collision = collision;
    this.exclusions = exclusions;
    this.quality = quality;
    this.group.add(this.roadMeshes);

    // 1. Keep-outs that must exist before lots are chosen.
    for (const road of getRoads()) {
      for (const sm of road.samples) {
        exclusions.push({ x: sm.x, z: sm.z, r: road.def.width / 2 + 0.34 });
      }
    }
    for (const sm of getStreamPath().samples) {
      exclusions.push({ x: sm.x, z: sm.z, r: 2.55 });
    }
    for (const v of VILLAGES) {
      exclusions.push({ x: v.x, z: v.z, r: v.radius * 0.88, treesOnly: true });
      exclusions.push({ x: v.x, z: v.z, r: SQUARE_RADIUS - 0.5 });
    }

    // 2. Plan and build houses village by village.
    const rng = mulberry32(0x0a37e2);
    const placed: HouseRecord[] = [];
    const placedCorners: Pt[][] = [];
    let nextId = 1;
    let outliers = 0;
    const housesByVillage: Record<string, number> = {};

    const tryPlace = (cand: { x: number; z: number; yaw: number; village: string }, v: VillageDef | null, margin: number, targetCorners?: number): HouseRecord | null => {
      let anyRoadOk = false;
      let anyFit = false;
      const vd = (this.dbg.byVillage[cand.village] ??= { cands: 0, placed: 0, roadFail: 0, overlapFail: 0 });
      vd.cands++;
      for (let attempt = 0; attempt < 64; attempt++) {
        this.dbg.tries++;
        const neighbours = placed.map((h) => ({ x: h.x, z: h.z, traits: h.plan.traits }));
        const plan = createHousePlan(rng, nextId, cand.village, neighbours, cand.x, cand.z);
        const d = plan.dims;
        if (v) {
          const dc = Math.hypot(cand.x - v.x, cand.z - v.z);
          if (dc + Math.max(d.W, d.D) * 0.3 > v.radius + 9.0) {
            this.dbg.rejRadius++;
            continue;
          }
        }
        const corners = footprintCorners(d, cand.x, cand.z, cand.yaw);
        // Clear of every road by at least 1 m, measured at footprint corners and centre.
        let roadOk = true;
        const infoC = nearestRoadInfo(cand.x, cand.z, 1);
        if (infoC.dist < infoC.half + 3.4) roadOk = false;
        for (const c of corners) {
          const info = nearestRoadInfo(c.x, c.z, 1);
          if (info.dist < info.half + 0.75) {
            roadOk = false;
            break;
          }
                     if (streamDistance(c.x, c.z) < 4.6 || riverDistance(c.x, c.z) < 5.2) {
            roadOk = false;
            break;
          }
        }
        if (!roadOk) {
          this.dbg.rejRoad++;
          continue;
        }
        anyRoadOk = true;
        if (v) {
          // Keep the square open.
          let touchesSquare = false;
          for (const c of corners) {
            if (Math.hypot(c.x - v.x, c.z - v.z) < SQUARE_RADIUS + 0.6) {
              touchesSquare = true;
              break;
            }
          }
          if (touchesSquare) {
            this.dbg.rejSquare++;
            continue;
          }
        } else {
          // Outlying houses need gentler ground so their foundations sit cleanly.
          const yC = heightAt(cand.x, cand.z);
          let maxOff = 0;
          for (const c of corners) maxOff = Math.max(maxOff, Math.abs(heightAt(c.x, c.z) - yC));
          if (maxOff > 0.55 || yC < 2.6 || isStreamBlocked(cand.x, cand.z) || (targetCorners && maxOff > targetCorners)) {
            this.dbg.rejOutlier++;
            continue;
          }
          const gSlope = Math.abs(heightAt(cand.x + 2, cand.z) - heightAt(cand.x - 2, cand.z)) / 4 + Math.abs(heightAt(cand.x, cand.z + 2) - heightAt(cand.x, cand.z - 2)) / 4;
          if (gSlope > 0.22) {
            this.dbg.rejOutlier++;
            continue;
          }
        }
        let ok = true;
        for (let i = 0; i < placed.length; i++) {
          if (Math.hypot(placed[i].x - cand.x, placed[i].z - cand.z) > 34) continue;
          if (rectsTooClose(corners, placedCorners[i], margin)) {
            ok = false;
            break;
          }
        }
        if (!ok) {
          this.dbg.rejOverlap++;
          continue;
        }
        anyFit = true;
        const y = heightAt(cand.x, cand.z);
        const rec = buildHouse(plan, cand.x, y, cand.z, cand.yaw, collision, exclusions);
        this.dbg.placed++;
        vd.placed++;
        placed.push(rec);
        placedCorners.push(corners);
        housesByVillage[cand.village] = (housesByVillage[cand.village] ?? 0) + 1;
        nextId++;
        return rec;
      }
      if (!anyRoadOk) this.dbg.candRoadFail++;
      else if (!anyFit) this.dbg.candOverlapFail++;
      if (!anyRoadOk) vd.roadFail++;
      else if (!anyFit) vd.overlapFail++;
      return null;
    };

    // 2a. Lots along every street that runs through each settlement.
    for (const v of VILLAGES) {
      const cands: Array<{ x: number; z: number; yaw: number; village: string }> = [];
      for (const road of getRoads()) {
        const half = road.def.width / 2;
        const ss = road.samples;
        for (const side of [-1, 1] as const) {
          let i = 0;
          while (i < ss.length) {
            const sm = ss[i];
            const nv = nearestVillage(sm.x, sm.z);
            i += 1; // every 2.4 m; the overlap test packs houses as tightly as footprints allow
            if (nv.def.id !== v.id || nv.dist > v.radius + 4) continue;
            const nx = -sm.tz;
            const nz = sm.tx;
            const off = half + 6.65 + rng() * 0.65;
            const jitter = (rng() - 0.5) * 1.2;
            const x = sm.x + nx * side * off + sm.tx * jitter;
            const z = sm.z + nz * side * off + sm.tz * jitter;
            const dc = Math.hypot(x - v.x, z - v.z);
            if (dc < SQUARE_RADIUS + 7.0 || dc > v.radius + 6.0) continue;
            // face the road
            const yaw = yawToFace(-nx * side, -nz * side) + (rng() - 0.5) * 0.14;
            cands.push({ x, z, yaw, village: v.id });
          }
        }
      }
      this.dbg.cands += cands.length;
      // Deterministic shuffle.
      for (let i = cands.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = cands[i];
        cands[i] = cands[j];
        cands[j] = tmp;
      }
      let count = 0;
      for (let pass = 0; pass < 2 && count < v.target; pass++) {
        const margin = pass === 0 ? 0.6 : 0.3;
        for (const c of cands) {
          if (count >= v.target) break;
          const rec = tryPlace(c, v, margin);
          if (rec) count++;
        }
      }
      let minDiff = 99;
      let open = 0;
      for (const h of placed) {
        if (h.village !== v.id) continue;
        if (h.doorOpen) open++;
        for (const o of placed) {
          if (o.id === h.id || o.village !== v.id) continue;
          if (Math.hypot(o.x - h.x, o.z - h.z) <= 28) {
            let d = 0;
            for (const k of ['shape', 'storeys', 'roofType', 'roofColour', 'wallColour', 'porch', 'balcony', 'dormers', 'windows', 'doorStyle'] as const) {
              if (o.plan.traits[k] !== h.plan.traits[k]) d++;
            }
            if (d < minDiff) minDiff = d;
          }
        }
      }
      this.villages.push({ id: v.id, name: v.name, x: v.x, z: v.z, radius: v.radius, houses: count, openDoors: open, minNeighbourDiff: minDiff === 99 ? 10 : minDiff });
    }

    // 2b. A few outlying cottages along the country roads.
    const outlierCands: Array<{ x: number; z: number; yaw: number; village: string }> = [];
    for (const road of getRoads()) {
      const half = road.def.width / 2;
      const ss = road.samples;
      for (const side of [-1, 1] as const) {
        let i = side < 0 ? 0 : 2;
        while (i < ss.length) {
          const sm = ss[i];
          i += 4;
          const nv = nearestVillage(sm.x, sm.z);
          if (nv.dist < nv.def.radius + 15) continue;
          if (nv.def.id !== 'ridgefoot' && nv.def.id !== 'willowmere' && nv.def.id !== 'meadowgate') continue;
          // Choose the side that faces away from the island's steep ground more often than not.
          const off = half + 7.7 + rng() * 0.8;
          const nx = -sm.tz;
          const nz = sm.tx;
          const x = sm.x + nx * side * off + sm.tx * (rng() - 0.5) * 2.4;
          const z = sm.z + nz * side * off + sm.tz * (rng() - 0.5) * 2.4;
                     if (streamDistance(x, z) < 9 || riverDistance(x, z) < 10) continue;
          // Keep the first meadow and the start view open, as in Stage 1.
          if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 34) continue;
          if (x > -14 && x < 86 && z > 86 && z < 152) continue;
          const h = heightAt(x, z);
          if (h < 3.0 || h > 30) continue;
          outlierCands.push({ x, z, yaw: yawToFace(-nx * side, -nz * side) + (rng() - 0.5) * 0.2, village: 'outskirts' });
        }
      }
    }
    const outlierTarget = 16;
    for (const c of outlierCands) {
      if (outliers >= outlierTarget) break;
      const rec = tryPlace(c, null, 1.9, 0.55);
      if (rec) outliers++;
    }

    this.houses = placed;
    this.houses.sort((a, b) => a.id - b.id);
    this.stats = {
      houses: this.houses.length,
      housesByVillage,
      outliers,
      lamps: 0,
      lowWalls: 0,
      fences: 0,
      wells: 0,
      stalls: 0,
      benches: 0,
      nearParts: 0,
      farParts: 0,
      colliderBoxes: collision.boxes.length,
      exclusionCircles: 0,
    };
    for (const h of this.houses) {
      this.stats.nearParts += h.near.length;
      this.stats.farParts += h.far.length;
    }

    // 3. Road ribbons, square plazas, stream, bridge and props.
    this.buildRoads();
    for (const v of VILLAGES) this.buildPlaza(v);

    // 4. Stream ribbon, bridge, props.
    this.streamMesh = this.buildStream(timeUniform);
    this.group.add(this.streamMesh);
    this.buildBridge();
    this.placeWellsAndStalls();
    this.placeBenches();
    this.placeLamps();
    this.placeYardFences();
    this.placeCountryWalls();
    this.placeOrnamentalTrees();
    buildPropMeshes(this.props.parts, this.group, this.propMats);

    // 5. House renderer (near/far instancing).
    this.renderer = new HouseRenderer(this.houses, quality);
    this.group.add(this.renderer.group);

    this.stats.lamps = this.lamps.length;
    this.stats.lowWalls = this.lowWalls.length;
    this.stats.fences = this.fences.length;
    this.stats.wells = this.wells.length;
    this.stats.stalls = this.stalls.length;
    this.stats.benches = this.benches.length;
    this.stats.colliderBoxes = collision.boxes.length;
    this.stats.exclusionCircles = exclusions.length;
  }

  // ---------- Plaza ----------

  private buildPlaza(v: VillageDef): void {
    const cy = heightAt(v.x, v.z) + 0.05;
    const segs = 48;
    const rings = [0, 0.2, 0.38, 0.55, 0.7, 0.84, 0.94, 1.0];
    const R = SQUARE_RADIUS;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const rng = mulberry32(0x51a2a + v.x * 13 + v.z * 7);
    const palette = ['#bcb19b', '#c8bda7', '#ab9f8b', '#d1c6b0', '#a39a8a', '#c2b29a'].map(hexRgb);
    pos.push(v.x, cy, v.z);
    const c0 = palette[0];
    col.push(c0.r, c0.g, c0.b);
    for (let r = 1; r < rings.length; r++) {
      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const rr = R * rings[r] * (0.985 + rng() * 0.03);
        pos.push(v.x + Math.cos(ang) * rr, cy, v.z + Math.sin(ang) * rr);
        const pc = palette[(r * 3 + s * 5 + Math.floor(rng() * 3)) % palette.length];
        const shadeR = 0.86 + rng() * 0.22 - (r === rings.length - 1 ? 0.1 : 0);
        col.push(pc.r * shadeR, pc.g * shadeR, pc.b * shadeR);
      }
    }
    // centre fan to first ring
    for (let s = 0; s < segs; s++) {
      idx.push(0, 1 + ((s + 1) % segs), 1 + s);
    }
    for (let r = 1; r < rings.length - 1; r++) {
      const a0 = 1 + (r - 1) * segs;
      const b0 = 1 + r * segs;
      for (let s = 0; s < segs; s++) {
        const s1 = (s + 1) % segs;
        idx.push(a0 + s, a0 + s1, b0 + s, a0 + s1, b0 + s1, b0 + s);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const uniform = { uCenter: { value: new THREE.Vector2(v.x, v.z) } };
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uCenter = uniform.uCenter;
      shader.uniforms.uTex = { value: Textures.cobble() };
      shader.uniforms.uDens = { value: 0.6 };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vPlazaPos;\nvarying vec3 vWP;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvPlazaPos = (modelMatrix * vec4(position, 1.0)).xz;\n\tvWP = (modelMatrix * vec4(position, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vPlazaPos;\nvarying vec3 vWP;\nuniform vec2 uCenter;\nuniform sampler2D uTex;\nuniform float uDens;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec2 pd = vPlazaPos - uCenter;
          float pr = length(pd);
          float ringI = floor(pr / 1.6);
          float pAng = atan(pd.y, pd.x);
          float pSegs = 20.0 + ringI * 5.0;
          float pf = fract(pAng / 6.2831853 * pSegs + ringI * 0.5);
          float jointA = smoothstep(0.43, 0.5, abs(pf - 0.5));
          float jointR = smoothstep(0.42, 0.5, abs(fract(pr / 1.6) - 0.5));
          float joint = clamp(jointA * 0.75 + jointR * 0.9, 0.0, 1.0);
          diffuseColor.rgb *= 1.0 - joint * 0.38;
          diffuseColor.rgb *= 0.9 + 0.16 * fract(sin(dot(floor(vPlazaPos * 1.4), vec2(12.9898, 78.233))) * 43758.5453);
          diffuseColor.rgb *= texture2D(uTex, vWP.xz * uDens).rgb;
          diffuseColor.rgb *= 0.85 + 0.15 * smoothstep(0.0, 0.6, vWP.y);`,
        );
    };
    mat.customProgramCacheKey = () => 'aether-plaza-v1';
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `plaza-${v.id}`;
    mesh.receiveShadow = true;
    this.plazaMeshes.push(mesh);
    this.plazaUniforms.push(uniform);
    this.group.add(mesh);

    // A small flag on a pole keeps the square lively at low cost.
    const fx = v.x + SQUARE_RADIUS * 0.55;
    const fz = v.z - SQUARE_RADIUS * 0.35;
    const fy = heightAt(fx, fz);
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.09, 4.4, 8),
      (() => { const m = new THREE.MeshStandardMaterial({ color: '#6b4f2a', roughness: 0.9 }); applyTriplanar(m, Textures.woodGrain(), 0.8); return m; })(),
    );
    pole.position.set(fx, fy + 2.2, fz);
    pole.castShadow = true;
    this.group.add(pole);
    const flag = new THREE.Mesh(
      new THREE.PlaneGeometry(1.7, 1.05),
      new THREE.MeshStandardMaterial({ color: v.accent, side: THREE.DoubleSide, roughness: 0.85 }),
    );
    flag.position.set(fx + 0.85, fy + 3.7, fz);
    flag.castShadow = false;
    this.group.add(flag);
  }

  // ---------- Roads ----------

  private buildRoads(): void {
    const colors = {
      center: hexRgb('#cbbb9b'),
      mid: hexRgb('#b8a787'),
      edge: hexRgb('#9a8b70'),
      skirt: hexRgb('#7d7158'),
    };
    const roads = getRoads();
    const ls = [-0.5, -0.34, -0.14, 0.1, 0.32, 0.5];
    let roadIdx = 0;
    for (const road of roads) {
      const pos: number[] = [];
      const col: number[] = [];
      const idx: number[] = [];
      const ss = road.samples;
      const half = road.def.width / 2;
      const cols = ls.length;
      const skipped: boolean[] = [];
      let row = 0;
      for (let i = 0; i < ss.length; i++) {
        const sm = ss[i];
        const bl = bridgeLocal(sm.x, sm.z);
        const overBridge = Math.abs(bl.lx) < BRIDGE.length / 2 - 0.42 && Math.abs(bl.lz) < BRIDGE.width / 2 + 0.6;
        skipped.push(overBridge);
        if (overBridge) continue;
        const nx = -sm.tz;
        const nz = sm.tx;
        // Wobbly, natural edge plus a slightly wider meeting at junctions.
        const wobL = 1 + 0.045 * Math.sin(sm.s * 0.37 + roadIdx * 1.7) + 0.03 * Math.sin(sm.s * 0.91 + 0.3);
        const wobR = 1 + 0.045 * Math.sin(sm.s * 0.41 + roadIdx * 2.3 + 1.4) + 0.03 * Math.sin(sm.s * 0.83 + 1.9);
        for (let k = 0; k < cols; k++) {
          const u = ls[k];
          const sideW = u < 0 ? wobL : wobR;
          const wx = sm.x + nx * u * road.def.width * sideW;
          const wz = sm.z + nz * u * road.def.width * sideW;
          const lift = roadIdx * 0.004;
          pos.push(wx, heightAt(wx, wz) + 0.085 + lift, wz);
          const edgeF = Math.abs(u) * 2;
          const base = edgeF > 0.8
            ? { r: lerp(colors.mid.r, colors.edge.r, (edgeF - 0.8) / 0.2), g: lerp(colors.mid.g, colors.edge.g, (edgeF - 0.8) / 0.2), b: lerp(colors.mid.b, colors.edge.b, (edgeF - 0.8) / 0.2) }
            : { r: lerp(colors.center.r, colors.mid.r, edgeF / 0.8), g: lerp(colors.center.g, colors.mid.g, edgeF / 0.8), b: lerp(colors.center.b, colors.mid.b, edgeF / 0.8) };
          const mott = 0.9 + 0.2 * fbm2(wx * 0.32 + roadIdx * 3.1, wz * 0.32, 2, 2.0, 0.5, 733);
          const track = -0.06 * Math.exp(-Math.pow((Math.abs(u) - 0.2) / 0.06, 2));
          const sM = mott + track;
          col.push(base.r * sM, base.g * sM, base.b * sM);
        }
        if (row > 0) {
          const r0 = row - 1;
          // Only connect rows that are adjacent samples (skip across gaps and bridge).
          const prevIndex = i - 1;
          if (prevIndex >= 0 && !skipped[prevIndex]) {
            for (let k = 0; k < cols - 1; k++) {
              const a = r0 * cols + k;
              const b = a + 1;
              const c = row * cols + k;
              const d = c + 1;
              idx.push(a, c, b, b, c, d);
            }
          }
        }
        row++;
      }
      if (row < 2) {
        roadIdx++;
        continue;
      }
      // Edge skirts: small dark strips just outside both sides so the road meets turf cleanly.
      const skirtPos: number[] = [];
      const skirtCol: number[] = [];
      const skirtIdx: number[] = [];
      let srow = 0;
      for (let i = 0; i < ss.length; i++) {
        if (skipped[i]) {
          srow = 0;
          continue;
        }
        const sm = ss[i];
        const nx = -sm.tz;
        const nz = sm.tx;
        for (const side of [-1, 1]) {
          const wxIn = sm.x + nx * side * half * 0.93;
          const wzIn = sm.z + nz * side * half * 0.93;
          const wxOut = sm.x + nx * side * (half + 0.6);
          const wzOut = sm.z + nz * side * (half + 0.6);
          skirtPos.push(wxIn, heightAt(wxIn, wzIn) + 0.078 + roadIdx * 0.004, wzIn);
          skirtPos.push(wxOut, heightAt(wxOut, wzOut) - 0.06, wzOut);
          skirtCol.push(colors.edge.r * 0.85, colors.edge.g * 0.85, colors.edge.b * 0.85);
          skirtCol.push(colors.skirt.r, colors.skirt.g, colors.skirt.b);
        }
        if (srow > 0) {
          for (const sideIdx of [0, 1]) {
            const base = (srow - 1) * 4 + sideIdx * 2;
            const next = srow * 4 + sideIdx * 2;
            skirtIdx.push(base, next, base + 1, base + 1, next, next + 1);
          }
        }
        srow++;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: 0.97, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
      });
      applyTriplanar(mat, road.def.kind === 'country' ? Textures.dirt() : Textures.cobble(), 0.55);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `road-${road.def.id}`;
      mesh.receiveShadow = true;
      this.roadMeshes.add(mesh);

      const sgeo = new THREE.BufferGeometry();
      sgeo.setAttribute('position', new THREE.Float32BufferAttribute(skirtPos, 3));
      sgeo.setAttribute('color', new THREE.Float32BufferAttribute(skirtCol, 3));
      sgeo.setIndex(skirtIdx);
      sgeo.computeVertexNormals();
      const smat = new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      });
      applyTriplanar(smat, road.def.kind === 'country' ? Textures.dirt() : Textures.cobble(), 0.5);
      const smesh = new THREE.Mesh(sgeo, smat);
      smesh.name = `road-skirt-${road.def.id}`;
      smesh.receiveShadow = true;
      this.roadMeshes.add(smesh);
      roadIdx++;
    }
  }

  // ---------- Stream ----------

  private buildStream(timeUniform: { value: number }): THREE.Mesh {
    const path = getStreamPath();
    const ss = path.samples;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const halfW = 1.55;
    const cols = 3;
    let row = 0;
    for (let i = 0; i < ss.length; i++) {
      const sm = ss[i];
      const nx = -sm.tz;
      const nz = sm.tx;
      const wy = heightAt(sm.x, sm.z) + 0.34;
      for (let k = 0; k < cols; k++) {
        const u = (k - 1) * halfW;
        pos.push(sm.x + nx * u, wy + (k === 1 ? 0.012 : 0), sm.z + nz * u);
        uv.push((k / (cols - 1)), sm.s * 0.16);
      }
      if (row > 0) {
        for (let k = 0; k < cols - 1; k++) {
          const a = (row - 1) * cols + k;
          const b = a + 1;
          const c = row * cols + k;
          const d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
      row++;
    }
    void uv;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: timeUniform,
        uDeep: { value: new THREE.Color('#2b7fa2') },
        uShallow: { value: new THREE.Color('#69c8c1') },
        uFoam: { value: new THREE.Color('#effbf4') },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uFoam;
        varying vec3 vWorld;
        float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n21(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        void main() {
          vec2 p = vWorld.xz;
          float t = uTime * 0.55;
          float flow = n21(vec2(p.x * 1.3, p.y * 0.5 - t)) * 0.6 + n21(vec2(p.x * 2.7 + 4.0, p.y * 1.1 - t * 1.7)) * 0.4;
          vec3 col = mix(uDeep, uShallow, smoothstep(0.3, 0.72, flow));
          float streak = smoothstep(0.68, 0.84, n21(vec2(p.x * 4.2, p.y * 0.9 - t * 2.2)));
          col = mix(col, uFoam, streak * 0.5);
          float glint = smoothstep(0.82, 0.92, n21(vec2(p.x * 7.0 + 3.0, p.y * 1.4 - t * 2.6)));
          col += vec3(0.25, 0.28, 0.26) * glint;
          gl_FragColor = vec4(col, 0.86);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'stream';
    mesh.renderOrder = 1;
    mesh.frustumCulled = false;
    return mesh;
  }

  // ---------- Bridge ----------

  private buildBridge(): void {
    const f = getBridgeFrame();
    const half = f.length / 2;
    const topAt = (lx: number) => bridgeDeckAt(f.x + f.ax * lx, f.z + f.az * lx) ?? heightAt(f.x + f.ax * lx, f.z + f.az * lx);
    const world = (lx: number, lz: number) => ({ x: f.x + f.ax * lx + f.bx * lz, z: f.z + f.az * lx + f.bz * lz });
    const woodHex = '#8a6746';
    const woodDark = '#6d5037';
    const woodLight = '#a17a52';
    const stoneHex = '#99927f';

    // Planks across the bridge, each tilted to follow the arch.
    const plankN = 11;
    const plankLen = (f.length - 0.5) / plankN;
    for (let i = 0; i < plankN; i++) {
      const lx = -half + 0.25 + plankLen * (i + 0.5);
      const w = world(lx, 0);
      const y = topAt(lx);
      const slope = (topAt(lx + 0.4) - topAt(lx - 0.4)) / 0.8;
      const rz = Math.atan(slope);
      const hex = i % 2 === 0 ? woodHex : (i % 3 === 0 ? woodLight : woodDark);
      this.props.add('wood', hex, w.x, y - 0.075, w.z, plankLen - 0.045, 0.14, f.width - 0.28, f.yaw, 0, rz, 0.95 + (i % 3) * 0.04);
    }
    // Stringers under the deck
    for (const lz of [-f.width / 2 + 0.55, f.width / 2 - 0.55]) {
      for (let s = 0; s < 3; s++) {
        const lx = -half + 0.5 + ((f.length - 1.0) / 3) * (s + 0.5);
        const w = world(lx, lz);
        const y = topAt(lx);
        const slope = (topAt(lx + 0.6) - topAt(lx - 0.6)) / 1.2;
        this.props.add('wood', woodDark, w.x, y - 0.3, w.z, (f.length - 1.0) / 3 + 0.25, 0.34, 0.24, f.yaw, 0, Math.atan(slope));
      }
    }
    // Stone abutments at both banks
    for (const end of [-1, 1]) {
      const lx = end * (half - 0.35);
      const w = world(lx, 0);
      const y = topAt(end * (half + 0.8));
      this.props.add('stone', stoneHex, w.x, y - 0.85, w.z, 1.5, 1.7, f.width + 0.9, f.yaw);
      this.props.add('stone', '#a7a08d', w.x, y - 0.08, w.z, 1.7, 0.2, f.width + 1.05, f.yaw);
    }
    // Railings: posts + top/mid rails, following the deck height.
    const postN = 6;
    for (const side of [-1, 1]) {
      const lz = side * (f.width / 2 - 0.1);
      for (let i = 0; i < postN; i++) {
        const lx = -half + 0.2 + ((f.length - 0.4) / (postN - 1)) * i;
        const w = world(lx, lz);
        const y = topAt(lx);
        this.props.add('wood', woodLight, w.x, y + 0.62, w.z, 0.2, 1.28, 0.2, f.yaw);
        this.props.add('wood', woodDark, w.x, y + 1.3, w.z, 0.26, 0.09, 0.26, f.yaw);
      }
      for (let i = 0; i < postN - 1; i++) {
        const lxA = -half + 0.2 + ((f.length - 0.4) / (postN - 1)) * i;
        const lxB = -half + 0.2 + ((f.length - 0.4) / (postN - 1)) * (i + 1);
        const lx = (lxA + lxB) / 2;
        const w = world(lx, lz);
        const y = topAt(lx);
        const slope = (topAt(lxB) - topAt(lxA)) / (lxB - lxA);
        const len = Math.hypot(lxB - lxA, topAt(lxB) - topAt(lxA)) + 0.06;
        this.props.add('wood', woodHex, w.x, y + 1.08, w.z, len, 0.11, 0.14, f.yaw, 0, Math.atan(slope));
        this.props.add('wood', woodHex, w.x, y + 0.64, w.z, len, 0.08, 0.1, f.yaw, 0, Math.atan(slope));
      }
      // Rail collider spans the whole side.
      const wc = world(0, lz);
      this.collision.addBox(wc.x, wc.z, half, 0.12, f.yaw, 'bridge', { tag: 'bridge-rail' });
    }
    // Extra abutment stone colliders at both ends keep shoulders solid outside the deck line.
    for (const end of [-1, 1]) {
      for (const side of [-1, 1]) {
        const w = world(end * (half - 0.3), side * (f.width / 2 + 0.35));
        this.props.add('stone', stoneHex, w.x, topAt(end * (half - 0.3)) - 0.45, w.z, 1.1, 0.9, 0.7, f.yaw);
        this.collision.addCircle(w.x, w.z, 0.45, 'bridge', { tag: 'bridge-abutment' });
      }
    }
    this.propList.push({ kind: 'bridge', x: f.x, z: f.z, yaw: f.yaw, extra: { length: f.length, width: f.width } });
  }

  // ---------- Wells and market stalls in each square ----------

  private freeSpot(x: number, z: number, radius: number, extraMargin = 0, avoidRoads = true): boolean {
    if (collision_has(this.collision, x, z, radius)) return false;
    if (avoidRoads) {
      const info = nearestRoadInfo(x, z, 1);
      if (info.dist < info.half + radius + 0.55) return false;
    }
         if (streamDistance(x, z) < 4.5 || riverDistance(x, z) < 5.0) return false;
    for (const p of this.propPoints) {
      if (Math.hypot(p.x - x, p.z - z) < p.r + radius + extraMargin) return false;
    }
    for (const h of this.houses) {
      if (Math.hypot(h.x - x, h.z - z) < h.plan.dims.radius + radius + 2.0) return false;
    }
    return true;
  }

  private placeWellsAndStalls(): void {
    const stallThemes = ['#c94a3e', '#3f8a86', '#d8a13a', '#7c5aa8', '#4b7ab0', '#bf5f86'];
    let themeI = 0;
    let stallCount = 0;
    for (const v of VILLAGES) {
      // --- Well ---
      let wellPos: Pt | null = null;
      const baseAng = Math.atan2(v.z - v.z, 1); // deterministic start direction
      for (let k = 0; k < 28 && !wellPos; k++) {
        const ang = baseAng + 0.37 + k * ((Math.PI * 2) / 28);
        const rr = 6.4 + (k % 3) * 0.9;
        const x = v.x + Math.cos(ang) * rr;
        const z = v.z + Math.sin(ang) * rr;
        if (!this.freeSpot(x, z, 1.15, 1.0)) continue;
        if (nearestRoadInfo(x, z, 1).dist < nearestRoadInfo(x, z, 1).half + 1.6) continue;
        wellPos = { x, z };
      }
      if (!wellPos) wellPos = { x: v.x + 5, z: v.z + 2 };
      const wx = wellPos.x;
      const wz = wellPos.z;
      const gy = walkHeightAt(wx, wz) + 0.04;
      const wyaw = 0.4 + v.x * 0.013;
      const c = Math.cos(wyaw);
      const s = Math.sin(wyaw);
      const wAt = (lx: number, lz: number) => pointInPoly(wyaw, wx, wz, lx, lz);
      // Ring, water, posts and a little shingled roof.
      this.props.add('stone', '#9d9689', wx, gy + 0.44, wz, 2.15, 0.9, 2.15, wyaw);
      this.props.add('stone', '#b4ad9d', wx, gy + 0.9, wz, 2.0, 0.14, 2.0, wyaw);
      this.props.add('iron', '#223f48', wx, gy + 0.93, wz, 1.55, 0.05, 1.55, wyaw);
      for (const side of [-1, 1]) {
        const p = wAt(side * 0.98, 0);
        this.props.add('wood', '#7b5a3c', p.x, gy + 2.06, p.z, 0.17, 2.3, 0.17, wyaw);
      }
      {
        const p = wAt(0, 0);
        this.props.add('wood', '#6b4c33', p.x, gy + 2.28, p.z, 2.3, 0.13, 0.15, wyaw);
        this.props.add('wood', '#6b4c33', p.x, gy + 1.55, p.z, 1.9, 0.08, 0.08, wyaw);
        this.props.add('woodCyl', '#5f4632', p.x + c * 0.05, gy + 1.35, p.z - s * 0.05, 0.03, 0.75, 0.03, 0);
        // roof: ridge along local X (posts are on local X)
        this.props.add('wood', '#8a4a36', wAt(0, 0.36).x, gy + 2.76, wAt(0, 0.36).z, 2.85, 0.09, 0.86, wyaw, 0.6, 0);
        this.props.add('wood', '#8a4a36', wAt(0, -0.36).x, gy + 2.76, wAt(0, -0.36).z, 2.85, 0.09, 0.86, wyaw, -0.6, 0);
        this.props.add('wood', '#6d3b2b', wAt(0, 0).x, gy + 3.03, wAt(0, 0).z, 2.98, 0.12, 0.16, wyaw);
        // bucket on the rim
        const bk = wAt(0.45, 0.72);
        this.props.add('woodCyl', '#8a6847', bk.x, gy + 1.1, bk.z, 0.32, 0.36, 0.32, 0);
        this.props.add('iron', '#3c3a37', bk.x, gy + 1.29, bk.z, 0.34, 0.05, 0.34, 0);
      }
      this.collision.addCircle(wx, wz, 1.16, 'prop', { tag: 'well' });
      this.exclusions.push({ x: wx, z: wz, r: 1.35 });
      this.wells.push({ village: v.id, x: wx, z: wz, r: 1.16, y: gy });
      this.propPoints.push({ x: wx, z: wz, r: 1.7, kind: 'well' });
      this.propList.push({ kind: 'well', x: wx, z: wz, r: 1.16, village: v.id });

      // --- Two market stalls ---
      let made = 0;
      for (let k = 0; k < 28 && made < 2; k++) {
        const ang = baseAng + 0.9 + k * ((Math.PI * 2) / 28);
        const rr = 9.0 + (k % 2) * 1.1;
        const sx = v.x + Math.cos(ang) * rr;
        const sz = v.z + Math.sin(ang) * rr;
        // Stall faces the square centre; its counter is 2.9 wide and 1.0 deep.
        const yaw = yawToFace(v.x - sx, v.z - sz);
        if (!this.freeSpot(sx, sz, 1.75, 1.4)) continue;
        const info = nearestRoadInfo(sx, sz, 1);
        if (info.dist < info.half + 2.0) continue;
        const gyS = walkHeightAt(sx, sz) + 0.04;
        const theme = stallThemes[themeI % stallThemes.length];
        themeI++;
        const at = (lx: number, lz: number) => pointInPoly(yaw, sx, sz, lx, lz);
        const addAt = (kind: PropKind, hex: string, lx: number, ly: number, lz: number, px: number, py: number, pz: number, ry = 0, rx = 0, rz = 0) => {
          const p0 = at(lx, lz);
          this.props.add(kind, hex, p0.x, gyS + ly, p0.z, px, py, pz, yaw + ry, rx, rz);
        };
        // counter + top
        addAt('wood', '#7f6042', 0, 0.46, 0, 2.8, 0.92, 0.78);
        addAt('wood', '#a07a52', 0, 0.96, 0.02, 2.98, 0.1, 0.94);
        addAt('wood', '#6e5238', 0, 0.24, 0.42, 2.5, 0.07, 0.06);
        // four posts
        for (const px of [-1.32, 1.32]) {
          for (const pz of [-0.46, 0.46]) addAt('wood', '#74553a', px, 1.28, pz, 0.12, 2.56, 0.12);
        }
        // striped canopy (two sloped cloth panels)
        addAt('cloth', theme, 0, 2.7, 0.44, 3.08, 0.06, 0.98, 0, 0.44, 0);
        addAt('cloth', theme, 0, 2.7, -0.44, 3.08, 0.06, 0.98, 0, -0.44, 0);
        addAt('wood', '#6b4d34', 0, 2.96, 0, 3.16, 0.09, 0.12);
        // goods: crates and colourful produce on the counter
        const produce = ['#e2573f', '#f0a33a', '#8fb64a', '#f2cf4a', '#9a5fc0', '#e57b86'];
        for (let g = 0; g < 6; g++) {
          addAt('produce', produce[(g + themeI) % produce.length], -0.95 + g * 0.38, 1.1, 0.05, 0.27, 0.27, 0.27);
          if (g % 2 === 0) addAt('produce', produce[(g + themeI + 2) % produce.length], -0.95 + g * 0.38 + 0.14, 1.1, -0.16, 0.25, 0.25, 0.25);
        }
        addAt('wood', '#9b7a52', -0.9, 1.16, 0.02, 0.46, 0.3, 0.42);
        addAt('wood', '#8c6c46', 0.95, 1.16, 0.0, 0.44, 0.3, 0.4);
        addAt('produce', '#8fb64a', -0.9, 1.37, 0.02, 0.18, 0.18, 0.18);
        addAt('produce', '#e2573f', 0.9, 1.37, 0.0, 0.18, 0.18, 0.18);
        // colliders: counter + 4 posts
        const cw = at(0, 0);
        this.collision.addBox(cw.x, cw.z, 1.46, 0.5, yaw, 'prop', { tag: 'stall-counter' });
        for (const px of [-1.32, 1.32]) {
          for (const pz of [-0.46, 0.46]) {
            const pp = at(px, pz);
            this.collision.addCircle(pp.x, pp.z, 0.11, 'prop', { tag: 'stall-post' });
          }
        }
        this.exclusions.push({ x: sx, z: sz, r: 2.1 });
        this.stalls.push({ village: v.id, x: sx, z: sz, yaw, theme });
        this.propPoints.push({ x: sx, z: sz, r: 2.1, kind: 'stall' });
        this.propList.push({ kind: 'stall', x: sx, z: sz, yaw, village: v.id });
        made++;
      }
    }
    void stallCount;
  }

  // ---------- Benches ----------

  private placeBenches(): void {
    for (const v of VILLAGES) {
      let made = 0;
      for (let k = 0; k < 40 && made < 3; k++) {
        const ang = 0.5 + k * ((Math.PI * 2) / 40);
        const rr = 10.9 + (k % 2) * 0.7;
        const x = v.x + Math.cos(ang) * rr;
        const z = v.z + Math.sin(ang) * rr;
        const yaw = yawToFace(v.x - x, v.z - z);
        if (!this.freeSpot(x, z, 1.0, 1.3)) continue;
        const info = nearestRoadInfo(x, z, 1);
        if (info.dist < info.half + 1.35) continue;
        const gy = walkHeightAt(x, z) + 0.05;
        const at = (lx: number, lz: number) => pointInPoly(yaw, x, z, lx, lz);
        // seat + back + legs
        this.props.add('wood', '#8f6b47', x, gy + 0.47, z, 1.82, 0.11, 0.54, yaw);
        this.props.add('wood', '#987650', x, gy + 0.48, z, 1.82, 0.02, 0.12, yaw);
        const back = at(0, -0.245);
        this.props.add('wood', '#866340', back.x, gy + 0.84, back.z, 1.82, 0.52, 0.1, yaw, -0.16, 0);
        for (const sx of [-0.74, 0.74]) {
          const leg = at(sx, 0.02);
          this.props.add('iron', '#3c3e41', leg.x, gy + 0.23, leg.z, 0.11, 0.46, 0.5, yaw);
          const bp = at(sx, -0.25);
          this.props.add('iron', '#3c3e41', bp.x, gy + 0.68, bp.z, 0.08, 0.56, 0.08, yaw);
        }
        this.collision.addBox(x, z, 0.94, 0.34, yaw, 'prop', { tag: 'bench' });
        this.exclusions.push({ x, z, r: 1.05 });
        this.benches.push({ village: v.id, x, z, yaw });
        this.propPoints.push({ x, z, r: 1.15, kind: 'bench' });
        this.propList.push({ kind: 'bench', x, z, yaw, village: v.id });
        made++;
      }
    }
  }

  // ---------- Lamp posts ----------

  private placeLamps(): void {
    const lampHex = '#2e3237';
    const lamps: Array<{ x: number; z: number; yaw: number }> = [];
    for (const road of getRoads()) {
      const half = road.def.width / 2;
      const ss = road.samples;
      let n = 0;
      for (let i = 2; i < ss.length; i += 9) {
        const sm = ss[i];
        const nv = nearestVillage(sm.x, sm.z);
        const inVillage = nv.dist < nv.def.radius - 2;
        const inOuter = nv.dist > nv.def.radius + 12 && nv.dist < nv.def.radius + 70;
        if (!inVillage && !(inOuter && road.def.kind !== 'lane')) continue;
        if (inVillage && nv.dist < SQUARE_RADIUS + 3.2) continue;
        const side = n % 2 === 0 ? 1 : -1;
        n++;
        const nx = -sm.tz;
        const nz = sm.tx;
        const off = half + 0.62;
        const x = sm.x + nx * side * off;
        const z = sm.z + nz * side * off;
                 if (streamDistance(x, z) < 4.2 || riverDistance(x, z) < 4.8 || onBridge(x, z, -1.2) || onRiverBridge(x, z, -1.2)) continue;
        if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 24) continue;
        if (collision_has(this.collision, x, z, 0.36)) continue;
        const info = nearestRoadInfo(x, z, 1);
        if (info.dist < info.half + 0.35) continue;
        if (nearestVillage(x, z).dist < SQUARE_RADIUS + 1.5) continue;
        // Keep clear of doors, fences and other props.
        let nearHouse = false;
        for (const h of this.houses) {
          if (Math.hypot(h.x - x, h.z - z) > 16) continue;
          if (Math.hypot(h.doorOutsideWorld.x - x, h.doorOutsideWorld.z - z) < 2.6) {
            nearHouse = true;
            break;
          }
        }
        if (nearHouse) continue;
        let taken = false;
        for (const l of lamps) {
          if (Math.hypot(l.x - x, l.z - z) < 9) {
            taken = true;
            break;
          }
        }
        for (const p of this.propPoints) {
          if (Math.hypot(p.x - x, p.z - z) < p.r + 0.7) {
            taken = true;
            break;
          }
        }
        if (taken) continue;
        const gy = walkHeightAt(x, z);
        // Arm points toward the road centre.
        const dirX = -nx * side;
        const dirZ = -nz * side;
        const yaw = Math.atan2(-dirZ, dirX);
        this.props.add('ironCyl', '#2d3136', x, gy + 0.18, z, 0.42, 0.36, 0.42, 0, 0, 0, 1);
        this.props.add('ironCyl', lampHex, x, gy + 1.75, z, 0.16, 3.2, 0.16);
        this.props.add('ironCyl', lampHex, x, gy + 3.31, z, 0.24, 0.14, 0.24);
        this.props.add('iron', lampHex, x + dirX * 0.36, gy + 3.26, z + dirZ * 0.36, 0.78, 0.075, 0.075, yaw);
        const lx = x + dirX * 0.7;
        const lz = z + dirZ * 0.7;
        this.props.add('iron', lampHex, lx, gy + 3.12, lz, 0.3, 0.06, 0.3, yaw);
        this.props.add('lamp', '#ffe2a0', lx, gy + 2.85, lz, 0.24, 0.46, 0.24, yaw);
        this.props.add('iron', lampHex, lx, gy + 2.58, lz, 0.32, 0.08, 0.32, yaw);
        this.props.add('ironCyl', lampHex, lx, gy + 3.38, lz, 0.36, 0.16, 0.36);
        this.collision.addCircle(x, z, 0.2, 'prop', { tag: 'lamp' });
        this.exclusions.push({ x, z, r: 0.36 });
        this.lamps.push({ x, z, r: 0.2, village: inVillage ? nv.def.id : 'country' });
        this.propPoints.push({ x, z, r: 0.45, kind: 'lamp' });
        this.propList.push({ kind: 'lamp', x, z, r: 0.2, yaw, village: inVillage ? nv.def.id : 'country' });
        lamps.push({ x, z, yaw });
      }
    }
  }

  // ---------- Yard fences with gates ----------

  private placeYardFences(): void {
    const woodHex = ['#9b7950', '#8b6a45', '#a5835b', '#90714c'][Math.floor(mulberry32(0xfe4ce)() * 4)];
    const postHex = '#7d5e3e';
    let idx = 0;
    for (const h of this.houses) {
      idx++;
      if (h.village === 'outskirts') continue;
      if (idx % 3 !== 0) continue;
      const d = h.plan.dims;
      const fzLocal = d.D / 2 + Math.max(d.porchW > 0 ? d.porchD + 0.64 : 0, 2.9);
      const span = d.W / 2 - 0.15;
      const gateHalf = 0.95;
      const segLen = span - gateHalf;
      if (segLen < 0.7) continue;
      // Fence line must stay off the road.
      const mid = pointInPoly(h.yaw, h.x, h.z, 0, fzLocal);
      const info = nearestRoadInfo(mid.x, mid.z, 1);
      if (info.dist < info.half + 0.55) continue;
      // Don't run a fence into a neighbour, wall or prop.
      let blocked = false;
      for (const t of [-1, -0.55, 0, 0.55, 1]) {
        for (const sx of [-1, 1]) {
          const p = pointInPoly(h.yaw, h.x, h.z, sx * (gateHalf + segLen * (t * 0.5 + 0.5)), fzLocal);
          if (collision_has(this.collision, p.x, p.z, 0.34)) {
            blocked = true;
            break;
          }
          if (streamDistance(p.x, p.z) < 2.8 || riverDistance(p.x, p.z) < 3.2) {
            blocked = true;
            break;
          }
        }
        if (blocked) break;
      }
      if (blocked) continue;
      const gy = heightAt(mid.x, mid.z);
      if (Math.abs(heightAt(h.x, h.z) - gy) > 1.2) continue;
      void gy;
      // Build both fence sides with posts and two rails.
      const makeSide = (sgn: number) => {
        const x0 = sgn * gateHalf;
        const x1 = sgn * span;
        const len = Math.abs(x1 - x0);
        const cx = (x0 + x1) / 2;
        const nPosts = Math.max(2, Math.round(len / 1.35) + 1);
        for (let i = 0; i < nPosts; i++) {
          const lx = x0 + ((x1 - x0) * i) / (nPosts - 1);
          const p = pointInPoly(h.yaw, h.x, h.z, lx, fzLocal);
          const py = heightAt(p.x, p.z);
          this.props.add('wood', postHex, p.x, py + 0.56, p.z, 0.13, 1.12, 0.13, h.yaw);
          this.props.add('wood', woodHex, p.x, py + 1.14, p.z, 0.17, 0.07, 0.17, h.yaw);
          this.collision.addCircle(p.x, p.z, 0.085, 'fence', { tag: 'fence-post', houseId: h.id });
        }
        // rails (slightly stepped to follow slope)
        const nSeg = nPosts - 1;
        for (let i = 0; i < nSeg; i++) {
          const lxA = x0 + ((x1 - x0) * i) / nSeg;
          const lxB = x0 + ((x1 - x0) * (i + 1)) / nSeg;
          const pA = pointInPoly(h.yaw, h.x, h.z, lxA, fzLocal);
          const pB = pointInPoly(h.yaw, h.x, h.z, lxB, fzLocal);
          const yA = heightAt(pA.x, pA.z);
          const yB = heightAt(pB.x, pB.z);
          const mx = (pA.x + pB.x) / 2;
          const mz = (pA.z + pB.z) / 2;
          const my = (yA + yB) / 2;
          const tilt = Math.atan2(yB - yA, Math.hypot(pB.x - pA.x, pB.z - pA.z));
          const segLen3 = Math.hypot(pB.x - pA.x, pB.z - pA.z, yB - yA);
          const railYaw = Math.atan2(-(pB.z - pA.z), pB.x - pA.x);
          // local X of the part runs along the fence; vertical tilt uses rz
          this.props.add('wood', woodHex, mx, my + 0.42, mz, segLen3 + 0.02, 0.085, 0.085, railYaw, 0, tilt);
          this.props.add('wood', woodHex, mx, my + 0.86, mz, segLen3 + 0.02, 0.085, 0.085, railYaw, 0, tilt);
        }
        this.collision.addBox(
          pointInPoly(h.yaw, h.x, h.z, cx, fzLocal).x,
          pointInPoly(h.yaw, h.x, h.z, cx, fzLocal).z,
          len / 2,
          0.085,
          h.yaw,
          'fence',
          { tag: 'yard-fence', houseId: h.id },
        );
      };
      makeSide(-1);
      makeSide(1);
      this.fences.push({ village: h.village, houseId: h.id, x: h.x, z: h.z, yaw: h.yaw, leftLen: segLen, rightLen: segLen, gateHalf, zLocal: fzLocal, houseW: d.W });
      this.propList.push({ kind: 'fence', x: h.x, z: h.z, yaw: h.yaw, village: h.village, houseId: h.id, extra: { gateHalf, zLocal: fzLocal } });
    }
  }

  // ---------- Low stone walls along country roads ----------

  private placeCountryWalls(): void {
    const stoneHex = ['#9a9486', '#a39b8a', '#918d84', '#a8a08e'];
    const capHex = ['#b9b2a0', '#c1baa8', '#aea794'];
    const rng = mulberry32(0x57011e);
    for (const road of getRoads()) {
      if (road.def.kind !== 'country') continue;
      const half = road.def.width / 2;
      const ss = road.samples;
      let side = rng() < 0.5 ? -1 : 1;
      let i = 2;
      while (i < ss.length - 2) {
        const runSamples = 5 + Math.floor(rng() * 2); // 12-14 m of wall, then a gap
        const gapSamples = 2;
        if (i + runSamples >= ss.length) break;
        const sm0 = ss[i];
        const nv = nearestVillage(sm0.x, sm0.z);
        const nearVillage = nv.dist < nv.def.radius + 9;
        const nearBridge = Math.abs(bridgeLocal(sm0.x, sm0.z).lx) < BRIDGE.length / 2 + 5 && Math.abs(bridgeLocal(sm0.x, sm0.z).lz) < BRIDGE.width / 2 + 4;
        if (nearVillage || nearBridge) {
          i += 2;
          side = -side;
          continue;
        }
        let ok = true;
        for (let k = 0; k < runSamples && ok; k++) {
          const sm = ss[i + k];
          const nx = -sm.tz;
          const nz = sm.tx;
          const x = sm.x + nx * side * (half + 1.38);
          const z = sm.z + nz * side * (half + 1.38);
          if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 30) ok = false;
          if (streamDistance(x, z) < 5.2 || riverDistance(x, z) < 5.8) ok = false;
          if (heightAt(x, z) < 2.3) ok = false;
          if (collision_has(this.collision, x, z, 0.55)) ok = false;
          if (nearestVillage(x, z).dist < nearestVillage(x, z).def.radius + 8) ok = false;
          const info = nearestRoadInfo(x, z, 1);
          if (info.dist < info.half + 0.85) ok = false; // another road here
        }
        if (!ok) {
          i += 2;
          side = -side;
          continue;
        }
        // Build short straight chunks along the run.
        for (let k = 0; k < runSamples - 1; k++) {
          const a = ss[i + k];
          const b = ss[i + k + 1];
          const nA = { x: -a.tz, z: a.tx };
          const nB = { x: -b.tz, z: b.tx };
          const ax = a.x + nA.x * side * (half + 1.38);
          const az = a.z + nA.z * side * (half + 1.38);
          const bx = b.x + nB.x * side * (half + 1.38);
          const bz = b.z + nB.z * side * (half + 1.38);
          const mx = (ax + bx) / 2;
          const mz = (az + bz) / 2;
          const len = Math.hypot(bx - ax, bz - az) + 0.16;
          const yaw = Math.atan2(-(bz - az), bx - ax);
          const yA = heightAt(ax, az);
          const yB = heightAt(bx, bz);
          const gy = (yA + yB) / 2 - 0.08;
          const hgt = 0.56 + rng() * 0.12;
          const sc = stoneHex[Math.floor(rng() * stoneHex.length)];
          const cc = capHex[Math.floor(rng() * capHex.length)];
          this.props.add('stone', sc, mx, gy + hgt / 2, mz, len, hgt, 0.4, yaw);
          this.props.add('stone', cc, mx, gy + hgt + 0.045, mz, len + 0.02, 0.09, 0.52, yaw);
          // a cap stone joint block every other chunk
          if (k % 2 === 0) this.props.add('stone', cc, mx - (bx - ax) * 0.3, gy + hgt + 0.1, mz - (bz - az) * 0.3, 0.28, 0.08, 0.56, yaw, 0, 0, 0.9);
          this.collision.addBox(mx, mz, len / 2, 0.2, yaw, 'wall', { tag: 'low-wall' });
          this.exclusions.push({ x: mx, z: mz, r: 0.5 });
          this.lowWalls.push({ x: mx, z: mz, yaw, len, roadId: road.def.id });
          this.propList.push({ kind: 'low-wall', x: mx, z: mz, yaw, extra: { len, half } });
        }
        i += runSamples + gapSamples;
        side = rng() < 0.6 ? -side : side;
      }
    }
  }

  // ---------- Ornamental trees on the greens ----------

  private placeOrnamentalTrees(): void {
    const variants = [0, 1, 2, 4, 3, 5];
    for (const v of VILLAGES) {
      let made = 0;
      for (let k = 0; k < 36 && made < 2; k++) {
        const ang = 0.35 + k * ((Math.PI * 2) / 36);
        const rr = 15.6 + (k % 3) * 1.0;
        const x = v.x + Math.cos(ang) * rr;
        const z = v.z + Math.sin(ang) * rr;
        const info = nearestRoadInfo(x, z, 1);
        if (info.dist < info.half + 2.7) continue;
        if (collision_has(this.collision, x, z, 1.5)) continue;
        if (streamDistance(x, z) < 6 || riverDistance(x, z) < 6.6) continue;
        let near = false;
        for (const p of this.propPoints) {
          if (Math.hypot(p.x - x, p.z - z) < p.r + 2.0) {
            near = true;
            break;
          }
        }
        for (const t of this.treeSpots) {
          if (Math.hypot(t.x - x, t.z - z) < 12) near = true;
        }
        if (near) continue;
        for (const h of this.houses) {
          if (Math.hypot(h.x - x, h.z - z) < h.plan.dims.radius + 2.8) {
            near = true;
            break;
          }
        }
        if (near) continue;
        this.treeSpots.push({
          x, z,
          variant: variants[(k + Math.abs(Math.floor(v.x))) % variants.length],
          scale: 0.78 + ((k * 7) % 5) * 0.035,
          yaw: k * 1.37,
          village: v.id,
        });
        made++;
      }
    }
  }

  // ---------- Runtime ----------

  setQuality(q: QualitySettings): void {
    this.quality = q;
    this.renderer.setQuality(q);
    this.renderer.update(0, 0, 0, 0, true);
  }

  update(camX: number, camY: number, camZ: number, yaw: number, force = false): void {
    this.renderer.update(camX, camY, camZ, yaw, force);
  }

  /** Lightweight snapshot for the debug overlay and tests. */
  getSummary(): Record<string, unknown> {
    return {
      houses: this.stats.houses,
      housesByVillage: this.stats.housesByVillage,
      outliers: this.stats.outliers,
      villages: this.villages,
      lamps: this.stats.lamps,
      lowWalls: this.stats.lowWalls,
      fences: this.stats.fences,
      wells: this.stats.wells,
      stalls: this.stats.stalls,
      benches: this.stats.benches,
      nearParts: this.stats.nearParts,
      farParts: this.stats.farParts,
      lod: { ...this.renderer.stats },
      bridge: { ...this.bridge },
      treeSpots: this.treeSpots.length,
      dbg: { ...this.dbg },
    };
  }

  getHousesForApi(): Array<Record<string, unknown>> {
    return this.houses.map((h) => ({
      id: h.id,
      village: h.village,
      x: h.x,
      y: h.y,
      z: h.z,
      yaw: h.yaw,
      traits: h.plan.traits,
      doorOpen: h.doorOpen,
      doorWidth: h.doorWidth,
      dims: {
        W: h.plan.dims.W, D: h.plan.dims.D, storeys: h.plan.dims.storeys, wallH: h.plan.dims.wallH, roofH: h.plan.dims.roofH,
        porchW: h.plan.dims.porchW, porchD: h.plan.dims.porchD, wing: h.plan.dims.wing, tower: h.plan.dims.tower, radius: h.plan.dims.radius,
      },
      doorWorld: h.doorWorld,
      doorInsideWorld: h.doorInsideWorld,
      doorOutsideWorld: h.doorOutsideWorld,
      interiorMinZLocal: h.interiorMinZLocal,
      nearParts: h.near.length,
      farParts: h.far.length,
    }));
  }

  getPropsForApi(): Record<string, unknown> {
    return {
      wells: this.wells,
      stalls: this.stalls,
      benches: this.benches,
      fences: this.fences,
      lamps: this.lamps,
      lowWalls: this.lowWalls,
      bridge: {
        ...this.bridge,
        yaw: getBridgeFrame().yaw,
        ax: getBridgeFrame().ax,
        az: getBridgeFrame().az,
        bx: getBridgeFrame().bx,
        bz: getBridgeFrame().bz,
        ends: [-1, 1].map((e) => {
          const f = getBridgeFrame();
          const x = f.x + f.ax * e * (f.length / 2 - 0.6);
          const z = f.z + f.az * e * (f.length / 2 - 0.6);
          return { x, z, y: walkHeightAt(x, z) };
        }),
      },
    };
  }
}

function collision_has(collision: CollisionWorld, x: number, z: number, r: number): boolean {
  return collision.overlaps(x, z, r);
}

void ROADS;
void distanceToRoads;
void isExcluded;
void isStreamBlocked;
void smoothstep;
void clamp;
