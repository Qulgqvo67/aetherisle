import * as THREE from 'three';
import { clamp, fbm2, gaussian, hashInt, lerp, mulberry32, smoothstep } from './noise';
import { CollisionWorld } from './collision';
import { isExcluded, type Exclusion } from './grass';
import type { QualitySettings } from './quality';
import { SPAWN, gradientAt, heightAt } from './terrain';
import { regionBlendAt } from './regions';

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

// Saturated storybook greens: deep cool green inside the canopy, bright yellow-green on the sunlit top.
const PALETTES: Record<string, Palette> = {
  green: {
    dark: hex('#266b3e'),
    mid: hex('#4fa342'),
    light: hex('#a3d850'),
    accent: hex('#e8e46c'),
    accentAmount: 0.42,
    barkDark: hex('#3a2a1e'),
    barkLight: hex('#7a5c42'),
  },
  lush: {
    dark: hex('#236842'),
    mid: hex('#43a04a'),
    light: hex('#92d858'),
    accent: hex('#ebef88'),
    accentAmount: 0.36,
    barkDark: hex('#382a20'),
    barkLight: hex('#765a44'),
  },
  golden: {
    dark: hex('#6a7a2c'),
    mid: hex('#b2b83c'),
    light: hex('#e6c84e'),
    accent: hex('#ffe37a'),
    accentAmount: 0.55,
    barkDark: hex('#3f3023'),
    barkLight: hex('#886a4a'),
  },
  goldgreen: {
    dark: hex('#34733a'),
    mid: hex('#74b246'),
    light: hex('#c6e052'),
    accent: hex('#f4e47e'),
    accentAmount: 0.5,
    barkDark: hex('#3a2c21'),
    barkLight: hex('#7c6044'),
  },
  emerald: {
    dark: hex('#236a48'),
    mid: hex('#3f9a52'),
    light: hex('#8bd062'),
    accent: hex('#e2e274'),
    accentAmount: 0.34,
    barkDark: hex('#3b2c22'),
    barkLight: hex('#7c6046'),
  },
  olive: {
    dark: hex('#2e5f3c'),
    mid: hex('#6a9e48'),
    light: hex('#b4c95a'),
    accent: hex('#f0e074'),
    accentAmount: 0.42,
    barkDark: hex('#3f3025'),
    barkLight: hex('#846648'),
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
      const n2 = fbm2(
        lx * 4.2 + blobSeed * 0.17 - ly * 0.9,
        lz * 4.2 + ly * 2.3 + blobSeed * 0.29,
        2,
        2.0,
        0.5,
        700 + (blobSeed % 89),
      );
      const wob = 1 + (n - 0.5) * 0.64 + (n2 - 0.5) * 0.26;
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

  /** A drooping conifer tier: jagged bottom skirt, mid ring and a pointed top. */
  addCone(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    height: number,
    sides: number,
    cBot: RGB,
    cMid: RGB,
    cTop: RGB,
    swayBot: number,
    swayTop: number,
    seed: number,
  ): void {
    const base = this.count;
    const shadeAt = (th: number) => 0.84 + 0.26 * (0.5 + 0.5 * Math.cos(th - 0.7));
    for (let k = 0; k < sides; k++) {
      const th = (k / sides) * Math.PI * 2;
      const jag = 0.82 + 0.36 * hashInt(k, Math.round(seed * 31), 411);
      const droop = (k % 2 === 0 ? 0.05 : -0.1) * height;
      const sh = shadeAt(th);
      this.pos.push(cx + Math.cos(th) * radius * jag, cy + droop, cz + Math.sin(th) * radius * jag);
      this.nor.push(Math.cos(th) * 0.6, 0.8, Math.sin(th) * 0.6);
      this.col.push(cBot[0] * sh, cBot[1] * sh, cBot[2] * sh);
      this.sway.push(swayBot);
    }
    for (let k = 0; k < sides; k++) {
      const th = (k / sides) * Math.PI * 2;
      const sh = shadeAt(th);
      this.pos.push(cx + Math.cos(th) * radius * 0.56, cy + height * 0.52, cz + Math.sin(th) * radius * 0.56);
      this.nor.push(Math.cos(th) * 0.7, 0.7, Math.sin(th) * 0.7);
      this.col.push(cMid[0] * sh, cMid[1] * sh, cMid[2] * sh);
      this.sway.push(swayBot + (swayTop - swayBot) * 0.55);
    }
    const apex = base + sides * 2;
    this.pos.push(cx, cy + height, cz);
    this.nor.push(0, 1, 0);
    this.col.push(cTop[0], cTop[1], cTop[2]);
    this.sway.push(swayTop);
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      const b0 = base + k;
      const b1 = base + k1;
      const m0 = base + sides + k;
      const m1 = base + sides + k1;
      this.idx.push(b0, b1, m0, b1, m1, m0);
      this.idx.push(m0, m1, apex);
    }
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

  // Slightly larger, rounder canopies for the big puffy storybook look.
  const canopyScale = 1.16;
  const anchors = near ? skeleton.nearAnchors : skeleton.farAnchors;
  const rng = mulberry32(v.seed * 104729 + (near ? 7 : 79));
  const sphere = new THREE.SphereGeometry(1, near ? 9 : 6, near ? 6 : 4);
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
    const baseR = v.blobScale * canopyScale * (near ? 1.13 + rng() * 0.34 : 1.72 + rng() * 0.36);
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
  const crownCount = near ? 6 : 4;
  for (let j = 0; j < crownCount; j++) {
    const ang = rng() * Math.PI * 2;
    const rad = (0.5 + rng() * 1.05) * v.spread;
    const crownR = v.blobScale * canopyScale * (near ? 1.12 + rng() * 0.3 : 1.76 + rng() * 0.32);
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

// ---------- Pine geometry (dark hilltop silhouettes) ----------

function buildPineGeometry(near: boolean): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const barkPal: Palette = {
    dark: hex('#33261c'),
    mid: hex('#4a3527'),
    light: hex('#6b4d38'),
    accent: hex('#6b4d38'),
    accentAmount: 0,
    barkDark: hex('#2b2018'),
    barkLight: hex('#5c4432'),
  };
  const topY = 11.5;
  const trunk: Branch = {
    points: [new THREE.Vector3(0, -1.0, 0), new THREE.Vector3(0.1, 2.6, 0.06), new THREE.Vector3(-0.02, 5.2, -0.05), new THREE.Vector3(0.1, 8.0, 0.02)],
    rStart: 0.36,
    rEnd: 0.08,
    level: 0,
  };
  g.addTube(trunk, near ? 4 : 3, near ? 7 : 4, barkPal, topY);
  const tiers = near ? 5 : 4;
  const dusk = hex('#163b37');
  const midc = hex('#235a48');
  const lit = hex('#3f7c62');
  const sides = near ? 9 : 6;
  for (let i = 0; i < tiers; i++) {
    const f = i / (tiers - 1);
    const cy = 2.1 + f * 6.9;
    const rad = (2.35 - f * 1.85) * (0.9 + 0.18 * Math.sin(i * 2.3 + 0.4));
    const h = 2.9 - f * 1.0;
    g.addCone(Math.sin(i * 1.9) * 0.12, cy, Math.cos(i * 2.7) * 0.1, rad, h, sides, dusk, midc, lit, 0.09 + f * 0.09, 0.17 + f * 0.14, i + 1);
  }
  return g.build();
}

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

interface PineInstance {
  x: number;
  z: number;
  y: number;
  scale: number;
  yaw: number;
  tint: [number, number, number];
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
  pines: number;
}

export class TreeSystem {
  quality: QualitySettings;
  readonly group = new THREE.Group();
  readonly trees: TreeInstance[] = [];
  readonly pines: PineInstance[] = [];
  stats: TreeStats = { total: 0, near: 0, far: 0, pines: 0 };

  private readonly meshes: VariantMeshes[] = [];
  private pineNear: THREE.InstancedMesh | null = null;
  private pineFar: THREE.InstancedMesh | null = null;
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
      // A little green bounce keeps the shaded inside of the canopy saturated instead of black.
      emissive: new THREE.Color(0x1c3a1e),
      emissiveIntensity: 0.8,
    });
    applyTreeWind(barkMat, timeUniform, 0.82, 'aether-tree-bark-v1');
    applyTreeWind(foliageMat, timeUniform, 1.18, 'aether-tree-foliage-v1');

    // 1. Place curated trees near the start view, plus village green trees.
    const trees: TreeInstance[] = this.trees;
    for (const [x, z, variant, scale, yaw] of CURATED_TREES) {
      // Skip hero trees that would now stand on a new road, lot or the square.
      if (isExcluded(exclusions, x, z, 1.0)) continue;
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
    const target = 840;
    const ISLE = 700;
    while (trees.length < target && attempts < 90000) {
      attempts++;
      const x = -ISLE + rng() * ISLE * 2;
      const z = -ISLE + rng() * ISLE * 2;
      const h = heightAt(x, z);
      if (h < 2.15 || h > 80) continue;
      if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 12) continue;
      // Keep a wide open meadow between the first viewpoint and the ridge.
      const meadow = Math.max(gaussian(x, z, 22, 80, 86, 132), gaussian(x, z, 24, 106, 74, 72));
      if (rng() < meadow * 0.94) continue;
      // Region styles: overall tree density and how much a region prefers pines.
      const rb = regionBlendAt(x, z);
      const treeDensity = rb.treeDensity;
      const pineBias = rb.pineBias;
      const tr0 = rb.treeTint[0];
      const tr1 = rb.treeTint[1];
      const tr2 = rb.treeTint[2];
      if (rng() > treeDensity * (1 - Math.min(0.9, pineBias * 0.92))) continue;
      const grove = fbm2(x * 0.017 + 2.2, z * 0.017 - 4.1, 3, 2.05, 0.5, 301);
      if (rng() > 0.15 + 0.85 * smoothstep(0.44, 0.6, grove)) continue;
      if (h > 39 && rng() < (h - 39) / 14) continue;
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
      const ft = makeFoliageTint(trees.length);

      trees.push({
        x,
        z,
        y: h - 0.1,
        variant,
        scale,
        yaw: rng() * Math.PI * 2,
        tint: [ft[0] * tr0, ft[1] * tr1, ft[2] * tr2],
        barkTint: 0.92 + ((trees.length * 19) % 13) / 13 * 0.12,
      });
    }

    // 2b. Dark pine silhouettes on hilltops, the ridge and the highland forest.
    const pines = this.pines;
    const prng = mulberry32(0x91e55);
    let pAttempts = 0;
    const pineTarget = 420;
    while (pines.length < pineTarget && pAttempts < 90000) {
      pAttempts++;
      const x = -ISLE + prng() * ISLE * 2;
      const z = -ISLE + prng() * ISLE * 2;
      const h = heightAt(x, z);
      if (h < 20 || h > 84) continue;
      if (h < 27 && prng() > (h - 20) / 7) continue;
      if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 46) continue;
      const rb = regionBlendAt(x, z);
      const pineBias = rb.pineBias;
      const density = rb.treeDensity;
      const tr0 = rb.treeTint[0];
      const tr1 = rb.treeTint[1];
      const tr2 = rb.treeTint[2];
      if (prng() > density * (pineBias + Math.min(0.3, (h - 20) / 180))) continue;
      if (isExcluded(exclusions, x, z, 1.8)) continue;
      const g = gradientAt(x, z, 1.5);
      if (Math.hypot(g.x, g.z) > 0.85) continue;
      let nearest = 1e9;
      for (const t of trees) {
        const dx = x - t.x;
        const dz = z - t.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < nearest) nearest = d2;
      }
      for (const p of pines) {
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < nearest) nearest = d2;
      }
      const minSp = 5.2 - 0.95 * Math.min(1, pineBias);
      if (nearest < minSp * minSp) continue;
      const pBase = 0.95 + prng() * 0.42;
      pines.push({
        x,
        z,
        y: h - 0.15,
        scale: (0.95 + prng() * 0.8) * (0.9 + 0.18 * Math.min(1, pineBias)),
        yaw: prng() * Math.PI * 2,
        tint: [(0.92 + prng() * 0.16) * tr0 * pBase / 1.1, (0.96 + prng() * 0.1) * tr1 * pBase / 1.1, (0.94 + prng() * 0.14) * tr2 * pBase / 1.1],
      });
    }

    // 3. Colliders at the visible trunk and small exclusions for grass.
    for (const t of trees) {
      const r = VARIANTS[t.variant].baseR * t.scale * 1.02;
      collision.addCircle(t.x, t.z, r, 'tree');
      exclusions.push({ x: t.x, z: t.z, r: r + 0.2 });
    }
    for (const p of pines) {
      const r = 0.42 * p.scale;
      collision.addCircle(p.x, p.z, r, 'tree');
      exclusions.push({ x: p.x, z: p.z, r: r + 0.35 });
    }
    this.stats.pines = pines.length;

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

    // 5. Pines: one instanced near set and one far set.
    if (pines.length > 0) {
      const pineNearGeo = buildPineGeometry(true);
      const pineFarGeo = buildPineGeometry(false);
      this.pineNear = new THREE.InstancedMesh(pineNearGeo, foliageMat, pines.length);
      this.pineFar = new THREE.InstancedMesh(pineFarGeo, foliageMat, pines.length);
      for (const m of [this.pineNear, this.pineFar]) {
        m.count = 0;
        m.visible = false;
        m.frustumCulled = false;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
        m.castShadow = false;
        m.receiveShadow = false;
        this.group.add(m);
      }
      this.pineNear.name = 'pines-near';
      this.pineFar.name = 'pines-far';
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

    if (this.pineNear && this.pineFar) {
      const pNear: ActiveBatch = { mats: [], tints: [], barkTints: [] };
      const pFar: ActiveBatch = { mats: [], tints: [], barkTints: [] };
      for (const p of this.pines) {
        const dx = p.x - cameraPos.x;
        const dz = p.z - cameraPos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > q.farTreeDistance * q.farTreeDistance) continue;
        const isNear = d2 < q.nearTreeDistance * q.nearTreeDistance;
        const batch = isNear ? pNear : pFar;
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        batch.mats.push(dummy.matrix.clone());
        batch.tints.push(p.tint);
        batch.barkTints.push(1);
      }
      apply(this.pineNear, pNear, false, true);
      apply(this.pineFar, pFar, false, true);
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
