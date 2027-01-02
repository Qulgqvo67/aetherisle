import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, fbm2, gaussian, lerp, mulberry32, smoothstep } from './noise';
import { CollisionWorld } from './collision';
import { isExcluded, type Exclusion } from './grass';
import { SPAWN, gradientAt, heightAt } from './terrain';
import { regionBlendAt } from './regions';

type RGB = [number, number, number];

function hex(h: string): RGB {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
}

const STONE_DARK = hex('#6c706c');
const STONE_MID = hex('#938f85');
const STONE_LIGHT = hex('#b3ad9c');
const STONE_WARM = hex('#9a917d');
const MOSS_DARK = hex('#4d6b2f');
const MOSS_MID = hex('#738f3d');
const MOSS_LIGHT = hex('#9fb354');

const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

interface RockPlacement {
  x: number;
  z: number;
  y: number;
  yaw: number;
  sx: number;
  sy: number;
  sz: number;
  variant: number;
  moss: number;
  tone: RGB;
}

function createRockGeometry(seed: number, mossBias: number): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1, 3);
  const geo = mergeVertices(base, 1e-4);
  base.dispose();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const dx = pos.getX(i);
    const dy = pos.getY(i);
    const dz = pos.getZ(i);
    const n1 = fbm2(dx * 1.55 + seed * 1.37, dy * 1.55 + dz * 1.3 - seed * 0.71, 3, 2.05, 0.5, 200 + seed);
    const n2 = fbm2(dx * 3.2 + dz * 2.1 - seed, dy * 3.2 + seed * 0.63, 2, 2.0, 0.5, 240 + seed);
    const r = 1 + (n1 - 0.5) * 0.4 + (n2 - 0.5) * 0.15;
    const px = dx * r;
    const pz = dz * r;
    let py = dy * r * 0.79;
    // Soften and flatten the base so rocks sit in the ground naturally.
    if (py < -0.4) py = -0.4 + (py + 0.4) * 0.4;
    pos.setXYZ(i, px, py, pz);

    // Painted stone with a cool shade and a warm sunlit side.
    let stone = mix(STONE_DARK, STONE_MID, smoothstep(0.25, 0.6, n1 + dy * 0.12));
    stone = mix(stone, STONE_LIGHT, smoothstep(0.52, 0.86, n2 + dy * 0.15) * 0.72);
    stone = mix(stone, STONE_WARM, smoothstep(0.48, 0.8, n1) * 0.35);
    const crevice = 0.84 + 0.22 * n2;
    stone = [stone[0] * crevice, stone[1] * crevice, stone[2] * crevice];

    // Moss creeps over the upward-facing top.
    const top = smoothstep(0.1, 0.72, py + (n1 - 0.5) * 0.36);
    const mossW = clamp(smoothstep(0.3, 0.66, top + (n2 - 0.5) * 0.5 + mossBias) * 0.9, 0, 1);
    let moss = mix(MOSS_DARK, MOSS_MID, smoothstep(0.25, 0.65, n2 + (n1 - 0.5) * 0.3));
    moss = mix(moss, MOSS_LIGHT, smoothstep(0.55, 0.86, n1 + n2 * 0.3) * 0.7);
    const col = mix(stone, moss, mossW);

    colors[i * 3] = col[0];
    colors[i * 3 + 1] = col[1];
    colors[i * 3 + 2] = col[2];
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export class RockSystem {
  readonly group = new THREE.Group();
  readonly placements: RockPlacement[] = [];
  private readonly material: THREE.MeshStandardMaterial;

  constructor(collision: CollisionWorld, exclusions: Exclusion[]) {
    this.group.name = 'boulders';
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0,
      dithering: true,
      // A little bounce from the meadow keeps the shaded side of a boulder readable.
      emissive: 0x2c3526,
      emissiveIntensity: 0.34,
    });

    const variantSeeds = [3, 11, 23, 37];
    const variantMoss = [0.02, -0.03, 0.05, 0.0];

    // Curated foreground group: boulders frame the first view and one sits close for collisions.
    const curated: Array<[number, number, number, number, number, number, number]> = [
      // x, z, sx, sy, sz, variant, yaw
      [10.2, 112.6, 2.15, 1.75, 1.85, 0, 0.5],
      [7.0, 111.0, 1.1, 0.95, 1.15, 1, 1.4],
      [12.9, 110.3, 0.72, 0.6, 0.8, 2, 0.2],
      [44.8, 116.2, 1.1, 0.9, 1.0, 3, 0.7],
      [47.2, 114.8, 0.62, 0.5, 0.68, 0, 1.9],
      [67.5, 128.5, 1.85, 1.5, 1.7, 2, 0.4],
      [70.2, 126.9, 0.95, 0.8, 1.0, 1, 2.2],
      [-19.0, 114.0, 1.3, 1.05, 1.45, 3, 0.4],
      [-21.6, 116.2, 0.7, 0.55, 0.62, 0, 1.1],
      // Framed for the first view in both portrait and landscape.
      [20.2, 117.2, 1.22, 1.0, 1.12, 1, 0.85],
      [22.1, 116.1, 0.55, 0.46, 0.6, 0, 1.9],
      [31.8, 112.6, 0.95, 0.8, 0.9, 3, 0.35],
      [33.5, 113.9, 0.5, 0.42, 0.55, 2, 2.3],
    ];

    for (const [x, z, sx, sy, sz, variant, yaw] of curated) {
      this.placements.push({ x, z, y: heightAt(x, z) + sy * 0.38, yaw, sx, sy, sz, variant, moss: 0, tone: [1, 1, 1] });
    }

    // Scattered boulders across the whole island: shore stones, meadow outliers, ridge rocks and highland slabs.
    const rng = mulberry32(0xb01d3e5);
    let attempts = 0;
    const targetTotal = 330;
    const ISLE = 700;
    while (this.placements.length < targetTotal && attempts < 18000) {
      attempts++;
      const x = -ISLE + rng() * ISLE * 2;
      const z = -ISLE + rng() * ISLE * 2;
      const h = heightAt(x, z);
      if (h < 0.75 || h > 78) continue;
      const ds = Math.hypot(x - SPAWN.x, z - SPAWN.z);
      if (ds < 7.5) continue;
      const heroMeadow = gaussian(x, z, 26, 108, 68, 62);
      const rb = regionBlendAt(x, z);
      const rockBias = rb.rockBias;
      const tone: RGB = [
        lerp(1, rb.terrainTint[0] * 0.95, rockBias),
        lerp(1, rb.terrainTint[1], rockBias),
        lerp(1, rb.terrainTint[2] * 1.08, rockBias),
      ];
      if (rng() > 0.22 + (1 - heroMeadow) * 0.44 + clamp((h - 16) / 35, 0, 0.24) + rockBias * 0.34) continue;
      const g = gradientAt(x, z, 1.2);
      if (Math.hypot(g.x, g.z) > 0.92) continue;
      // Stay off village streets, lots and the stream when earlier systems have claimed them.
      if (isExcluded(exclusions, x, z, 1.4)) continue;

      const highland = clamp((h - 20) / 26, 0, 1);
      const baseS = 0.52 + Math.pow(rng(), 1.85) * 1.45 + highland * rng() * 1.35;
      const sx = baseS * (0.82 + rng() * 0.42);
      const sy = baseS * (0.62 + rng() * 0.44);
      const sz = baseS * (0.82 + rng() * 0.42);

      let ok = true;
      for (let i = 0; i < this.placements.length; i++) {
        const p = this.placements[i];
        const dx = x - p.x;
        const dz = z - p.z;
        const minD = Math.max(sx, sz) * 0.95 + Math.max(p.sx, p.sz) * 0.95 + 1.3;
        if (dx * dx + dz * dz < minD * minD) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;

      this.placements.push({
        x,
        z,
        y: h + sy * 0.38,
        yaw: rng() * Math.PI * 2,
        sx,
        sy,
        sz,
        variant: Math.floor(rng() * 4),
        moss: 0,
        tone,
      });
    }

    // Build one instanced mesh per rock variant.
    const buckets: RockPlacement[][] = [[], [], [], []];
    for (const p of this.placements) buckets[p.variant].push(p);
    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();

    for (let v = 0; v < 4; v++) {
      const list = buckets[v];
      if (list.length === 0) continue;
      const geo = createRockGeometry(variantSeeds[v], variantMoss[v]);
      const mesh = new THREE.InstancedMesh(geo, this.material, list.length);
      mesh.name = `rocks-variant-${v}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(p.sx, p.sy, p.sz);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        const b = 0.92 + ((i * 37) % 17) / 17 * 0.14;
        tint.setRGB(b * 0.99 * p.tone[0], b * p.tone[1], b * 0.96 * p.tone[2]);
        mesh.setColorAt(i, tint);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }

    // Colliders follow the rounded body of each boulder. Grass and flowers stay out of its footprint.
    for (const p of this.placements) {
      const maxS = Math.max(p.sx, p.sz);
      collision.addCircle(p.x, p.z, maxS * 0.84, 'rock');
      exclusions.push({ x: p.x, z: p.z, r: maxS * 0.98 });
    }
  }
}
