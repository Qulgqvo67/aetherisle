import * as THREE from 'three';
import { clamp, fbm2, gaussian, hashInt, lerp, mulberry32, smoothstep } from './noise';
import { CollisionWorld } from './collision';
import { isExcluded, type Exclusion } from './grass';
import type { QualitySettings } from './quality';
import { SPAWN, gradientAt, heightAt } from './terrain';

type RGB = [number, number, number];

function hex(h: string): RGB {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
}

const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

interface Palette {
  dark: RGB;
  mid: RGB;
  light: RGB;
  accent: RGB;
  accentAmount: number;
  barkDark: RGB;
  barkLight: RGB;
}

const PALETTES: Record<string, Palette> = {
  green: {
    dark: hex('#214f2f'),
    mid: hex('#3b7c3b'),
    light: hex('#78aa40'),
    accent: hex('#c9c95d'),
    accentAmount: 0.36,
    barkDark: hex('#443125'),
    barkLight: hex('#8c6b4d'),
  },
  lush: {
    dark: hex('#1d4b34'),
    mid: hex('#347f48'),
    light: hex('#6cae56'),
    accent: hex('#ced678'),
    accentAmount: 0.3,
    barkDark: hex('#40322a'),
    barkLight: hex('#80654e'),
  },
  golden: {
    dark: hex('#586327'),
    mid: hex('#9a9a33'),
    light: hex('#d0ac3f'),
    accent: hex('#efcf64'),
    accentAmount: 0.52,
    barkDark: hex('#48362a'),
    barkLight: hex('#987756'),
  },
  goldgreen: {
    dark: hex('#365a2c'),
    mid: hex('#79993b'),
    light: hex('#bcb446'),
    accent: hex('#e8d168'),
    accentAmount: 0.46,
    barkDark: hex('#443429'),
    barkLight: hex('#8b6c4f'),
  },
  emerald: {
    dark: hex('#1e4c35'),
    mid: hex('#39814a'),
    light: hex('#73ad51'),
    accent: hex('#c9ce6d'),
    accentAmount: 0.27,
    barkDark: hex('#45342a'),
    barkLight: hex('#8c6b50'),
  },
  olive: {
    dark: hex('#2d4e32'),
    mid: hex('#5c8241'),
    light: hex('#99a94e'),
    accent: hex('#dccb69'),
    accentAmount: 0.36,
    barkDark: hex('#49372b'),
    barkLight: hex('#947350'),
  },
};

interface TreeVariant {
  id: string;
  seed: number;
  trunkH: number;
  baseR: number;
  leanX: number;
  leanZ: number;
  spread: number;
  mainLen: number;
  limbCount: number;
  lowerCount: number;
  paletteKey: string;
  blobScale: number;
}

const VARIANTS: TreeVariant[] = [
  {
    id: 'broad-green',
    seed: 11,
    trunkH: 2.85,
    baseR: 0.46,
    leanX: 0.35,
    leanZ: -0.12,
    spread: 1.0,
    mainLen: 2.15,
    limbCount: 5,
    lowerCount: 1,
    paletteKey: 'green',
    blobScale: 1.0,
  },
  {
    id: 'broad-lush',
    seed: 23,
    trunkH: 3.0,
    baseR: 0.5,
    leanX: -0.3,
    leanZ: 0.15,
    spread: 1.06,
    mainLen: 2.25,
    limbCount: 5,
    lowerCount: 2,
    paletteKey: 'lush',
    blobScale: 0.98,
  },
  {
    id: 'golden',
    seed: 37,
    trunkH: 2.8,
    baseR: 0.43,
    leanX: 0.25,
    leanZ: 0.3,
    spread: 1.0,
    mainLen: 2.05,
    limbCount: 5,
    lowerCount: 1,
    paletteKey: 'golden',
    blobScale: 1.03,
  },
  {
    id: 'goldgreen',
    seed: 41,
    trunkH: 2.95,
    baseR: 0.44,
    leanX: -0.4,
    leanZ: -0.1,
    spread: 0.96,
    mainLen: 2.05,
    limbCount: 4,
    lowerCount: 2,
    paletteKey: 'goldgreen',
    blobScale: 1.0,
  },
  {
    id: 'tall',
    seed: 53,
    trunkH: 3.7,
    baseR: 0.5,
    leanX: 0.2,
    leanZ: -0.25,
    spread: 0.8,
    mainLen: 2.25,
    limbCount: 4,
    lowerCount: 1,
    paletteKey: 'emerald',
    blobScale: 0.92,
  },
  {
    id: 'leaning',
    seed: 67,
    trunkH: 3.05,
    baseR: 0.5,
    leanX: 1.35,
    leanZ: 0.45,
    spread: 1.05,
    mainLen: 2.15,
    limbCount: 5,
    lowerCount: 2,
    paletteKey: 'olive',
    blobScale: 1.03,
  },
  {
    id: 'young',
    seed: 71,
    trunkH: 1.85,
    baseR: 0.29,
    leanX: 0.15,
    leanZ: 0.08,
    spread: 0.9,
    mainLen: 1.55,
    limbCount: 3,
    lowerCount: 0,
    paletteKey: 'green',
    blobScale: 0.85,
  },
  {
    id: 'round-olive',
    seed: 83,
    trunkH: 2.9,
    baseR: 0.46,
    leanX: 0.3,
    leanZ: 0.25,
    spread: 1.1,
    mainLen: 2.1,
    limbCount: 5,
    lowerCount: 1,
    paletteKey: 'olive',
    blobScale: 1.0,
  },
];

interface Branch {
  points: THREE.Vector3[];
  rStart: number;
  rEnd: number;
  level: number;
}

interface Anchor {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
}

interface Skeleton {
  branches: Branch[];
  nearAnchors: Anchor[];
  farAnchors: Anchor[];
  topY: number;
  trunkH: number;
}

function generateSkeleton(v: TreeVariant): Skeleton {
  const rng = mulberry32(v.seed * 7919 + 13);
  const branches: Branch[] = [];
  const nearAnchors: Anchor[] = [];
  const farAnchors: Anchor[] = [];
  const V3 = THREE.Vector3;

  const w1 = (rng() - 0.5) * 0.45;
  const w2 = (rng() - 0.5) * 0.45;
  const p0 = new V3(0, -0.85, 0);
  const p1 = new V3(v.leanX * 0.16 + w1 * 0.28, v.trunkH * 0.3, v.leanZ * 0.14 + w2 * 0.28);
  const p2 = new V3(v.leanX * 0.6 + w1 * 0.36, v.trunkH * 0.66, v.leanZ * 0.58 + w2 * 0.36);
  const p3 = new V3(v.leanX, v.trunkH, v.leanZ);
  const trunkPts = [p0, p1, p2, p3];
  const topR = v.baseR * 0.68;
  branches.push({ points: trunkPts, rStart: v.baseR, rEnd: topR, level: 0 });

  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts, false, 'centripetal');
  const topDir = trunkCurve.getTangentAt(1).normalize();

  function grow(
    start: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    radius: number,
    depthLeft: number,
    level: number,
  ): void {
    const cp: THREE.Vector3[] = [start.clone()];
    let cur = start.clone();
    const d = dir.clone().normalize();
    const steps = 3;
    for (let s = 1; s <= steps; s++) {
      const bend = level === 1 ? 0.2 : 0.25;
      d.x += (rng() - 0.5) * bend;
      d.z += (rng() - 0.5) * bend;
      d.y += level === 1 ? 0.055 : level === 2 ? 0.005 : -0.07;
      d.normalize();
      cur = cur.clone().addScaledVector(d, length / steps);
      cp.push(cur.clone());
    }
    const endDir = d.clone();
    branches.push({
      points: cp,
      rStart: radius,
      rEnd: radius * (depthLeft > 0 ? 0.68 : 0.5),
      level,
    });

    if (depthLeft > 0) {
      // A mid-way anchor gives far trees a fuller silhouette without the finest twigs.
      if (depthLeft === 1) farAnchors.push({ pos: cur.clone(), dir: endDir.clone() });
      const nChildren =
        level === 1 ? (rng() < 0.3 ? 3 : 2) : rng() < 0.78 ? 2 : 1;
      const e1 = new THREE.Vector3()
        .crossVectors(d, Math.abs(d.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0))
        .normalize();
      const e2 = new THREE.Vector3().crossVectors(d, e1).normalize();
      const basePhi = rng() * Math.PI * 2;
      for (let c = 0; c < nChildren; c++) {
        const phi = basePhi + (c * Math.PI * 2) / nChildren + (rng() - 0.5) * 0.7;
        const angle = 0.5 + rng() * 0.3;
        const cd = d
          .clone()
          .multiplyScalar(Math.cos(angle))
          .addScaledVector(e1, Math.sin(angle) * Math.cos(phi))
          .addScaledVector(e2, Math.sin(angle) * Math.sin(phi));
        cd.y += level === 1 ? 0.12 : -0.025;
        cd.normalize();
        const childLen = length * (0.62 + rng() * 0.12);
        const childR = radius * (0.55 + rng() * 0.06);
        grow(
          cur.clone().addScaledVector(d, -0.03),
          cd,
          childLen,
          childR,
          depthLeft - 1,
          level + 1,
        );
      }
    } else {
      nearAnchors.push({ pos: cur.clone(), dir: endDir.clone() });
    }
  }

  // Central leader
  const leadDir = topDir.clone();
  leadDir.x += (rng() - 0.5) * 0.18;
  leadDir.z += (rng() - 0.5) * 0.18;
  leadDir.normalize();
  grow(p3.clone().addScaledVector(topDir, -0.07), leadDir, v.mainLen * 1.05, topR * 0.94, 2, 1);

  // Main upper limbs, fanned around the trunk top.
  for (let i = 0; i < v.limbCount; i++) {
    const az = (i / v.limbCount) * Math.PI * 2 + v.seed * 0.71 + (rng() - 0.5) * 0.35;
    const tilt = 0.78 + rng() * 0.26;
    const dir = new V3(
      Math.sin(tilt) * Math.cos(az) * v.spread,
      Math.cos(tilt),
      Math.sin(tilt) * Math.sin(az) * v.spread,
    ).normalize();
    grow(
      p3.clone().addScaledVector(topDir, 0.02),
      dir,
      v.mainLen * (0.86 + rng() * 0.24),
      topR * (0.6 + rng() * 0.08),
      2,
      1,
    );
  }

  // Lower limbs, for visible branching under the canopy.
  for (let i = 0; i < v.lowerCount; i++) {
    const t = 0.56 + rng() * 0.2;
    const pt = trunkCurve.getPointAt(t);
    const az = v.seed * 1.31 + i * 2.7 + rng() * 2.0;
    const tilt = 1.0 + rng() * 0.25;
    const dir = new V3(
      Math.sin(tilt) * Math.cos(az) * v.spread * 1.04,
      Math.cos(tilt) * 0.85,
      Math.sin(tilt) * Math.sin(az) * v.spread * 1.04,
    ).normalize();
    grow(pt, dir, v.mainLen * (0.68 + rng() * 0.16), topR * (0.48 + rng() * 0.06), 2, 1);
  }

  let topY = 0;
  for (const a of nearAnchors) topY = Math.max(topY, a.pos.y);
  topY += 1.25 * v.blobScale;
  return { branches, nearAnchors, farAnchors, topY, trunkH: v.trunkH };
}

class GeoBuilder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly sway: number[] = [];
  readonly idx: number[] = [];

  get count(): number {
    return this.pos.length / 3;
  }

  addTube(branch: Branch, segments: number, sides: number, palette: Palette, topY: number): void {
    const curve = new THREE.CatmullRomCurve3(branch.points, false, 'centripetal');
    const pts = curve.getSpacedPoints(segments);
    const base = this.count;
    const seed = branch.level * 3.7 + branch.rStart * 17.1;

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const p = pts[i];
      const tan = curve.getTangentAt(t).normalize();
      const ref = Math.abs(tan.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const side = new THREE.Vector3().crossVectors(ref, tan).normalize();
      const n2 = new THREE.Vector3().crossVectors(tan, side).normalize();
      const r = lerp(branch.rStart, branch.rEnd, Math.pow(t, 0.9));
      const sway =
        0.008 + branch.level * 0.02 + Math.pow(clamp(p.y / topY, 0, 1), 1.5) * 0.072;

      for (let k = 0; k < sides; k++) {
        const th = (k / sides) * Math.PI * 2;
        const cs = Math.cos(th);
        const sn = Math.sin(th);
        const rx = side.x * cs + n2.x * sn;
        const ry = side.y * cs + n2.y * sn;
        const rz = side.z * cs + n2.z * sn;

        this.pos.push(p.x + rx * r, p.y + ry * r, p.z + rz * r);
        this.nor.push(rx, ry, rz);

        const vary = fbm2(t * 5.0 + seed, cs * 1.3 + seed * 0.3, 2, 2.0, 0.5, 510 + Math.round(branch.level * 7));
        const barkMix = clamp(0.3 + 0.44 * t + (vary - 0.5) * 0.35, 0, 1);
        const sh = 0.95 + 0.14 * (0.5 + 0.5 * Math.sin(th - 0.8 + seed));
        const c = mix(palette.barkDark, palette.barkLight, barkMix);
        this.col.push(c[0] * sh, c[1] * sh, c[2] * sh);
        this.sway.push(sway);
      }
    }

    for (let i = 0; i < segments; i++) {
      for (let k = 0; k < sides; k++) {
        const k1 = (k + 1) % sides;
        const a = base + i * sides + k;
        const b = base + i * sides + k1;
        const c = a + sides;
        const d = b + sides;
        this.idx.push(a, b, c, b, d, c);
      }
    }

    // Small end cap.
    const endP = pts[segments];
    const endTan = curve.getTangentAt(1).normalize();
    const endR = branch.rEnd;
    const capCenter = this.count;
    this.pos.push(endP.x + endTan.x * endR * 0.25, endP.y + endTan.y * endR * 0.25, endP.z + endTan.z * endR * 0.25);
    this.nor.push(endTan.x, endTan.y, endTan.z);
    const capCol = mix(palette.barkDark, palette.barkLight, 0.55);
    this.col.push(capCol[0], capCol[1], capCol[2]);
    this.sway.push(0.02 + branch.level * 0.02 + Math.pow(clamp(endP.y / topY, 0, 1), 1.5) * 0.072);
    const lastRing = base + segments * sides;
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      this.idx.push(capCenter, lastRing + k, lastRing + k1);
    }
  }

  addBlob(
    sphere: THREE.BufferGeometry,
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
    rotY: number,
    palette: Palette,
    blobSeed: number,
    sway: number,
    heightFrac: number,
    shade: number,
  ): void {
    const sp = sphere.attributes.position as THREE.BufferAttribute;
    const sidx = sphere.index as THREE.BufferAttribute;
    const base = this.count;
    const cs = Math.cos(rotY);
    const sn = Math.sin(rotY);
    const invX = 1 / rx;
    const invY = 1 / ry;
    const invZ = 1 / rz;

    for (let i = 0; i < sp.count; i++) {
      const lx = sp.getX(i);
      const ly = sp.getY(i);
      const lz = sp.getZ(i);
      const n = fbm2(
        lx * 1.9 + blobSeed * 0.37 + ly * 0.4,
        lz * 1.9 - ly * 1.1 + blobSeed * 0.11,
        2,
        2.03,
        0.5,
        600 + (blobSeed % 97),
      );
      const wob = 1 + (n - 0.5) * 0.56;
      const px = lx * wob * rx;
      const py = ly * wob * ry;
      const pz = lz * wob * rz;
      this.pos.push(cx + px * cs - pz * sn, cy + py, cz + px * sn + pz * cs);

      // Ellipsoid normal (lx/rx, ly/ry, lz/rz), then rotated with the blob.
      let nx = lx * invX;
      let ny = ly * invY;
      let nz = lz * invZ;
      const nl = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= nl;
      ny *= nl;
      nz *= nl;
      this.nor.push(nx * cs - nz * sn, ny, nx * sn + nz * cs);

      const upMix = clamp((ly + 1) * 0.5 + (n - 0.5) * 0.5 + heightFrac * 0.16, 0, 1);
      let c = mix(palette.dark, palette.mid, smoothstep(0.08, 0.52, upMix));
      c = mix(c, palette.light, smoothstep(0.48, 0.92, upMix));
      const accentW =
        smoothstep(0.56, 0.82, n + heightFrac * 0.1) *
        smoothstep(0.55, 0.92, upMix) *
        palette.accentAmount;
      c = mix(c, palette.accent, accentW);
      const ao = 0.82 + 0.22 * smoothstep(-0.85, 0.45, ly);
      const bright = shade * ao;
      this.col.push(c[0] * bright, c[1] * bright, c[2] * bright);
      this.sway.push(sway);
    }

    for (let i = 0; i < sidx.count; i++) this.idx.push(base + sidx.getX(i));
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('aSway', new THREE.Float32BufferAttribute(this.sway, 1));
    geo.setIndex(this.idx);
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}

interface GeneratedTree {
  bark: THREE.BufferGeometry;
  foliage: THREE.BufferGeometry;
  baseRadius: number;
  topY: number;
}

function buildTreeGeometry(skeleton: Skeleton, v: TreeVariant, near: boolean): GeneratedTree {
  const palette = PALETTES[v.paletteKey];
  const bark = new GeoBuilder();
  const foliage = new GeoBuilder();

  const branchList = near ? skeleton.branches : skeleton.branches.filter((b) => b.level <= 2);
  for (const b of branchList) {
    const segments = near
      ? b.level === 0
        ? 8
        : b.level === 1
          ? 6
          : b.level === 2
            ? 4
            : 2
      : b.level === 0
        ? 4
        : b.level === 1
          ? 3
          : 2;
    const sides = near ? (b.level === 0 ? 8 : b.level === 1 ? 6 : 4) : b.level === 0 ? 5 : 4;
    bark.addTube(b, segments, sides, palette, skeleton.topY);
  }

  const anchors = near ? skeleton.nearAnchors : skeleton.farAnchors;
  const rng = mulberry32(v.seed * 104729 + (near ? 7 : 79));
  const sphere = new THREE.SphereGeometry(1, near ? 11 : 8, near ? 7 : 5);
  const denom = Math.max(1, skeleton.topY - v.trunkH * 0.5);

  const addClusterBlob = (
    cx: number,
    cy: number,
    cz: number,
    baseR: number,
    hf: number,
    salt: number,
    shadeMul: number,
  ): void => {
    const rx = baseR * (1.08 + rng() * 0.26);
    const ry = baseR * (0.6 + rng() * 0.17);
    const rz = baseR * (1.08 + rng() * 0.26);
    const sway = 0.13 + hf * 0.1 + rng() * 0.035;
    const shade = (0.8 + hf * 0.24 + (rng() - 0.5) * 0.08) * shadeMul;
    foliage.addBlob(
      sphere,
      cx,
      cy,
      cz,
      rx,
      ry,
      rz,
      rng() * Math.PI * 2,
      palette,
      1 + ((v.seed * 131 + salt * 17) % 997),
      sway,
      hf,
      shade,
    );
  };

  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    const hf = clamp((a.pos.y - v.trunkH * 0.5) / denom, 0, 1);
    const baseR = v.blobScale * (near ? 1.13 + rng() * 0.34 : 1.72 + rng() * 0.36);
    const c1 = a.pos.clone().addScaledVector(a.dir, baseR * 0.36);
    c1.y += baseR * 0.16 + (rng() - 0.5) * 0.14;
    addClusterBlob(c1.x, c1.y, c1.z, baseR, hf, i, 1.0);

    if (near) {
      // A second, overlapping lobe turns each tip into a soft layered pad instead of a ball.
      const sideR = baseR * (0.82 + rng() * 0.16);
      const ang = rng() * Math.PI * 2;
      const c2x = a.pos.x + a.dir.x * baseR * 0.12 + Math.cos(ang) * baseR * 0.68;
      const c2z = a.pos.z + a.dir.z * baseR * 0.12 + Math.sin(ang) * baseR * 0.68;
      const c2y = a.pos.y + sideR * 0.32 + 0.2;
      addClusterBlob(c2x, c2y, c2z, sideR, clamp(hf + 0.05, 0, 1), i + 41, 0.92 + rng() * 0.12);
    }
  }

  // Crown fillers tie the outer pads together into one broad, tiered canopy.
  const crownCount = near ? 5 : 4;
  for (let j = 0; j < crownCount; j++) {
    const ang = rng() * Math.PI * 2;
    const rad = (0.45 + rng() * 1.0) * v.spread;
    const crownR = v.blobScale * (near ? 1.12 + rng() * 0.3 : 1.76 + rng() * 0.32);
    const cy = lerp(v.trunkH, skeleton.topY - 0.35, 0.6 + rng() * 0.22) + (rng() - 0.5) * 0.4;
    const cx = v.leanX + Math.cos(ang) * rad;
    const cz = v.leanZ + Math.sin(ang) * rad;
    addClusterBlob(cx, cy, cz, crownR, 0.74 + rng() * 0.18, 120 + j, 0.94);
  }

  sphere.dispose();
  return {
    bark: bark.build(),
    foliage: foliage.build(),
    baseRadius: v.baseR,
    topY: skeleton.topY,
  };
}

// ---------- Wind shader for branches and leaves ----------

const TREE_VERTEX_PROJECT = /* glsl */ `
  vec4 worldPosition = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    worldPosition = instanceMatrix * worldPosition;
  #endif
  worldPosition = modelMatrix * worldPosition;

  float tw = uTime;
  float tph = dot(worldPosition.xz, vec2(0.063, 0.047));
  float tgust = 0.55 + 0.45 * sin(tph * 1.3 - tw * 1.15 + sin(tph * 0.31 + tw * 0.23) * 1.1);
  tgust = tgust * tgust * (3.0 - 2.0 * tgust);
  float tosc = sin(tw * 1.5 + tph * 0.8 + worldPosition.y * 0.28) * 0.6
             + sin(tw * 2.55 + tph * 1.7 + 1.3) * 0.3;
  vec2 twd = vec2(0.84, 0.543);
  vec2 twl = vec2(-0.543, 0.84);
  float tamp = aSway * uFlutter;
  worldPosition.xz += twd * tamp * (tgust * 0.62 + tosc * (0.35 + 0.42 * tgust));
  worldPosition.xz += twl * tamp * 0.18 * sin(tw * 2.3 + tph * 1.4 + worldPosition.y * 0.7);
  worldPosition.y += tamp * 0.06 * sin(tw * 1.9 + tph);

  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
`;

function applyTreeWind(material: THREE.Material, timeUniform: { value: number }, flutter: number, key: string): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.uniforms.uFlutter = { value: flutter };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uFlutter;\nattribute float aSway;')
      .replace('#include <project_vertex>', TREE_VERTEX_PROJECT)
      .replace('#include <worldpos_vertex>', '');
  };
  material.customProgramCacheKey = () => key;
}

// ---------- Placement ----------

interface TreeInstance {
  x: number;
  z: number;
  y: number;
  variant: number;
  scale: number;
  yaw: number;
  tint: [number, number, number];
  barkTint: number;
}

const CURATED_TREES: Array<[number, number, number, number, number]> = [
  // x, z, variant, scale, yaw
  [-11, 107, 0, 1.15, 0.4],
  [63, 99, 2, 1.12, 2.1],
  [92, 126, 4, 1.08, 1.3],
  [-43, 133, 5, 1.05, 0.8],
  [80, 147, 6, 1.05, 2.6],
  [-25, 147, 1, 1.02, 4.0],
  [36, 80, 1, 1.04, 5.2],
  [102, 101, 7, 1.0, 3.3],
  [-62, 99, 3, 1.06, 1.0],
  [8, 77, 0, 0.96, 2.0],
  [119, 139, 2, 0.94, 4.4],
  [-78, 142, 7, 0.96, 2.8],
  [56, 66, 4, 0.9, 0.2],
];

interface VariantMeshes {
  nearBark: THREE.InstancedMesh;
  nearFoliage: THREE.InstancedMesh;
  farBark: THREE.InstancedMesh;
  farFoliage: THREE.InstancedMesh;
}

interface ActiveBatch {
  mats: THREE.Matrix4[];
  tints: [number, number, number][];
  barkTints: number[];
}

export interface TreeStats {
  total: number;
  near: number;
  far: number;
}

export class TreeSystem {
  quality: QualitySettings;
  readonly group = new THREE.Group();
  readonly trees: TreeInstance[] = [];
  stats: TreeStats = { total: 0, near: 0, far: 0 };

  private readonly meshes: VariantMeshes[] = [];
  private readonly lastCam = new THREE.Vector3(1e9, 0, 1e9);
  private needsRebuild = true;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor(
    quality: QualitySettings,
    timeUniform: { value: number },
    collision: CollisionWorld,
    exclusions: Exclusion[],
    extraTrees: Array<[number, number, number, number, number]> = [],
  ) {
    this.quality = quality;
    this.group.name = 'trees';

    const barkMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.93,
      metalness: 0,
      dithering: true,
    });
    const foliageMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      dithering: true,
    });
    applyTreeWind(barkMat, timeUniform, 0.82, 'aether-tree-bark-v1');
    applyTreeWind(foliageMat, timeUniform, 1.18, 'aether-tree-foliage-v1');

    // 1. Place curated trees near the start view, plus village green trees.
    const trees: TreeInstance[] = this.trees;
    for (const [x, z, variant, scale, yaw] of CURATED_TREES) {
      // Skip hero trees that would now stand on a new road, lot or the square.
      if (isExcluded(exclusions, x, z, 1.0, true)) continue;
      trees.push({
        x,
        z,
        y: heightAt(x, z) - 0.1,
        variant,
        scale,
        yaw,
        tint: makeFoliageTint(trees.length),
        barkTint: 0.92 + ((trees.length * 19) % 13) / 13 * 0.12,
      });
    }
    for (const [x, z, variant, scale, yaw] of extraTrees) {
      trees.push({
        x,
        z,
        y: heightAt(x, z) - 0.1,
        variant,
        scale,
        yaw,
        tint: makeFoliageTint(trees.length),
        barkTint: 0.92 + ((trees.length * 19) % 13) / 13 * 0.12,
      });
    }

    // 2. Scatter groves across the island, leaving the first meadow open.
    const rng = mulberry32(0x7ee51);
    let attempts = 0;
    const target = 204;
    while (trees.length < target && attempts < 18000) {
      attempts++;
      const x = -332 + rng() * 664;
      const z = -332 + rng() * 664;
      const h = heightAt(x, z);
      if (h < 2.15 || h > 43) continue;
      if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 12) continue;
      // Keep a wide open meadow between the first viewpoint and the ridge.
      const meadow = Math.max(gaussian(x, z, 22, 80, 86, 132), gaussian(x, z, 24, 106, 74, 72));
      if (rng() < meadow * 0.94) continue;
      const grove = fbm2(x * 0.017 + 2.2, z * 0.017 - 4.1, 3, 2.05, 0.5, 301);
      if (rng() > 0.15 + 0.85 * smoothstep(0.44, 0.6, grove)) continue;
      if (h > 39 && rng() < (h - 39) / 11) continue;
      const g = gradientAt(x, z, 1.5);
      if (Math.hypot(g.x, g.z) > 0.64) continue;

      if (isExcluded(exclusions, x, z, 1.9)) continue;

      let nearest = 1e9;
      for (let i = 0; i < trees.length; i++) {
        const t = trees[i];
        const dx = x - t.x;
        const dz = z - t.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < nearest) nearest = d2;
      }
      const minSpacing = 7.0 + (h > 26 ? 0.5 : 0);
      if (nearest < minSpacing * minSpacing) continue;

      const r = rng();
      let variant = h > 26
        ? r < 0.34 ? 4 : r < 0.58 ? 3 : r < 0.78 ? 5 : 7
        : r < 0.2 ? 0 : r < 0.38 ? 1 : r < 0.55 ? 2 : r < 0.68 ? 3 : r < 0.78 ? 4 : r < 0.88 ? 5 : 7;
      if (rng() < 0.16) variant = 6;
      let scale = variant === 6 ? 0.86 + rng() * 0.34 : 0.82 + rng() * 0.48;
      if (h > 33) scale *= 0.86;

      trees.push({
        x,
        z,
        y: h - 0.1,
        variant,
        scale,
        yaw: rng() * Math.PI * 2,
        tint: makeFoliageTint(trees.length),
        barkTint: 0.92 + ((trees.length * 19) % 13) / 13 * 0.12,
      });
    }

    // 3. Colliders at the visible trunk and small exclusions for grass.
    for (const t of trees) {
      const r = VARIANTS[t.variant].baseR * t.scale * 1.02;
      collision.addCircle(t.x, t.z, r, 'tree');
      exclusions.push({ x: t.x, z: t.z, r: r + 0.2 });
    }

    // 4. Build one near and one far geometry per variant, then instance them.
    const caps = new Array<number>(VARIANTS.length).fill(1);
    for (const t of trees) caps[t.variant]++;
    for (let v = 0; v < VARIANTS.length; v++) {
      const variant = VARIANTS[v];
      const skeleton = generateSkeleton(variant);
      const nearGeo = buildTreeGeometry(skeleton, variant, true);
      const farGeo = buildTreeGeometry(skeleton, variant, false);
      const cap = caps[v];
      const nearBark = new THREE.InstancedMesh(nearGeo.bark, barkMat, cap);
      const nearFoliage = new THREE.InstancedMesh(nearGeo.foliage, foliageMat, cap);
      const farBark = new THREE.InstancedMesh(farGeo.bark, barkMat, cap);
      const farFoliage = new THREE.InstancedMesh(farGeo.foliage, foliageMat, cap);
      nearBark.name = `${variant.id}-near-bark`;
      nearFoliage.name = `${variant.id}-near-leaves`;
      farBark.name = `${variant.id}-far-bark`;
      farFoliage.name = `${variant.id}-far-leaves`;
      nearBark.castShadow = true;
      nearFoliage.castShadow = true;
      nearBark.receiveShadow = true;
      nearFoliage.receiveShadow = true;
      farBark.castShadow = false;
      farFoliage.castShadow = false;
      farBark.receiveShadow = false;
      farFoliage.receiveShadow = false;
      for (const m of [nearBark, nearFoliage, farBark, farFoliage]) {
        m.count = 0;
        m.visible = false;
        m.frustumCulled = false;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
        this.group.add(m);
      }
      this.meshes.push({ nearBark, nearFoliage, farBark, farFoliage });
    }

    this.stats.total = trees.length;
    this.needsRebuild = true;
  }

  setQuality(q: QualitySettings): void {
    this.quality = q;
    this.needsRebuild = true;
  }

  private rebuild(cameraPos: THREE.Vector3): void {
    const n = VARIANTS.length;
    const near: ActiveBatch[] = Array.from({ length: n }, () => ({ mats: [], tints: [], barkTints: [] }));
    const far: ActiveBatch[] = Array.from({ length: n }, () => ({ mats: [], tints: [], barkTints: [] }));
    const q = this.quality;
    let nearCount = 0;
    let farCount = 0;
    const dummy = this.dummy;

    for (const t of this.trees) {
      const dx = t.x - cameraPos.x;
      const dz = t.z - cameraPos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > q.farTreeDistance * q.farTreeDistance) continue;
      const isNear = d2 < q.nearTreeDistance * q.nearTreeDistance;
      const batch = isNear ? near[t.variant] : far[t.variant];
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      batch.mats.push(dummy.matrix.clone());
      batch.tints.push(t.tint);
      batch.barkTints.push(t.barkTint);
      if (isNear) nearCount++;
      else farCount++;
    }

    const apply = (
      mesh: THREE.InstancedMesh,
      batch: ActiveBatch,
      useBarkTint: boolean,
      foliage: boolean,
    ): void => {
      const count = batch.mats.length;
      mesh.count = count;
      mesh.visible = count > 0;
      if (count === 0) return;
      for (let i = 0; i < count; i++) {
        mesh.setMatrixAt(i, batch.mats[i]);
        if (useBarkTint) {
          const b = batch.barkTints[i];
          this.tmpColor.setRGB(b, b * 0.98, b * 0.95);
        } else if (foliage) {
          const t = batch.tints[i];
          this.tmpColor.setRGB(t[0], t[1], t[2]);
        } else {
          this.tmpColor.setRGB(1, 1, 1);
        }
        mesh.setColorAt(i, this.tmpColor);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };

    for (let v = 0; v < n; v++) {
      const m = this.meshes[v];
      apply(m.nearBark, near[v], true, false);
      apply(m.nearFoliage, near[v], false, true);
      apply(m.farBark, far[v], true, false);
      apply(m.farFoliage, far[v], false, true);
    }

    this.stats.near = nearCount;
    this.stats.far = farCount;
    this.lastCam.copy(cameraPos);
    this.needsRebuild = false;
  }

  update(cameraPos: THREE.Vector3, force = false): void {
    const dx = cameraPos.x - this.lastCam.x;
    const dz = cameraPos.z - this.lastCam.z;
    if (force || this.needsRebuild || dx * dx + dz * dz > 100) {
      this.rebuild(cameraPos);
    }
  }
}

function makeFoliageTint(index: number): [number, number, number] {
  const a = hashInt(index, 3, 901);
  const b = hashInt(index, 5, 907);
  const c = hashInt(index, 7, 911);
  const base = 0.92 + a * 0.15;
  return [base * (0.95 + b * 0.1), base * (0.96 + c * 0.07), base * (0.9 + a * 0.08)];
}
