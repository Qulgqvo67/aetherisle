import * as THREE from 'three';
import { Textures, applyTriplanar } from './textures';
import { heightAt } from './terrain';
import type { CollisionWorld, ColliderKind } from './collision';
import type { Exclusion } from './grass';
import { SPAWN } from './terrain';
import type { LandmarkSpec, RegionSpec } from './regions/types';
import { mulberry32 } from './noise';

type ClothMode = 'flag' | 'banner';

/** Copy the plane UVs into a dedicated attribute so the cloth shader does not depend on USE_UV. */
function addClothUv(geo: THREE.BufferGeometry): void {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  geo.setAttribute('aCloth', new THREE.BufferAttribute(new Float32Array(uv.array as ArrayLike<number>), 2));
}

/**
 * Storybook landmarks built from the region files: a grey stone castle with
 * curtain walls, a tall dark banner tower, standing stone rings and a stone
 * watchtower. Each region gets its own group, so RegionManager can add and
 * remove a region's landmarks by distance.
 */
export class LandmarkSystem {
  stats = { towers: 0, walls: 0, stones: 0, buildings: 0 };
  private readonly rotors: Array<{ obj: THREE.Object3D; speed: number; axis: 'x' | 'z' }> = [];
  private readonly plainCache = new Map<string, THREE.MeshStandardMaterial>();

  private readonly stoneMat: THREE.MeshStandardMaterial;
  private readonly darkStoneMat: THREE.MeshStandardMaterial;
  private readonly woodMat: THREE.MeshStandardMaterial;
  private readonly darkMat: THREE.MeshStandardMaterial;
  private readonly goldMat: THREE.MeshStandardMaterial;
  private readonly glowMat: THREE.MeshStandardMaterial;
  private readonly timeUniform: { value: number };
  private readonly unitBox = new THREE.BoxGeometry(1, 1, 1);
  private readonly unitCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
  private readonly unitSphere = new THREE.SphereGeometry(0.5, 10, 8);
  private readonly unitCone4 = new THREE.ConeGeometry(1, 1, 4);
  private readonly unitCone12 = new THREE.ConeGeometry(1, 1, 12);
  private readonly stoneMatCache = new Map<string, THREE.MeshStandardMaterial>();
  private readonly collision: CollisionWorld;
  private readonly exclusions: Exclusion[];

  constructor(collision: CollisionWorld, exclusions: Exclusion[], timeUniform: { value: number }) {
    this.timeUniform = timeUniform;
    this.collision = collision;
    this.exclusions = exclusions;

    this.stoneMat = new THREE.MeshStandardMaterial({ color: '#d9dfe6', roughness: 0.94, metalness: 0 });
    applyTriplanar(this.stoneMat, Textures.stoneBlocks(), 0.36);
    this.darkStoneMat = new THREE.MeshStandardMaterial({ color: '#6c7788', roughness: 0.95, metalness: 0 });
    applyTriplanar(this.darkStoneMat, Textures.stoneBlocks(), 0.42);
    this.woodMat = new THREE.MeshStandardMaterial({ color: '#5c4230', roughness: 0.9, metalness: 0 });
    applyTriplanar(this.woodMat, Textures.woodGrain(), 0.7);
    this.darkMat = new THREE.MeshStandardMaterial({ color: '#2a2c33', roughness: 0.85, metalness: 0 });
    this.goldMat = new THREE.MeshStandardMaterial({ color: '#c9a84a', roughness: 0.55, metalness: 0.35 });
    this.glowMat = new THREE.MeshStandardMaterial({
      color: '#dff4ff',
      emissive: '#7fc8ff',
      emissiveIntensity: 1.15,
      roughness: 0.35,
      metalness: 0.1,
    });
  }

  /** Block-textured stone material in a given tint. */
  private stoneMaterial(hex: string): THREE.MeshStandardMaterial {
    if (hex === '#d9dfe6') return this.stoneMat;
    let mat = this.stoneMatCache.get(hex);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.94, metalness: 0 });
      applyTriplanar(mat, Textures.stoneBlocks(), 0.38);
      this.stoneMatCache.set(hex, mat);
    }
    return mat;
  }

  /** Build the landmark group for one region (colliders and exclusions are added once). */
  buildRegion(region: RegionSpec): THREE.Group {
    const group = new THREE.Group();
    group.name = `landmarks-${region.id}`;
    for (const lm of region.landmarks) this.buildLandmark(group, lm);
    return group;
  }

  private buildLandmark(group: THREE.Group, lm: LandmarkSpec): void {
    switch (lm.kind) {
      case 'castle':
        this.buildCastle(group, lm.x, lm.z);
        break;
      case 'banner-tower':
        this.buildBannerTower(group, lm);
        break;
      case 'watchtower':
        this.buildWatchtower(group, lm);
        break;
      case 'stone-circle':
        this.buildStoneCircle(group, lm);
        break;
      case 'clock-hall':
        this.buildClockHall(group, lm);
        break;
      case 'harbour':
        this.buildHarbour(group, lm);
        break;
      case 'windmill':
        this.buildWindmill(group, lm);
        break;
      case 'chapel':
        this.buildChapel(group, lm);
        break;
      case 'barn':
        this.buildBarn(group, lm);
        break;
      case 'orchard':
        this.buildOrchard(group, lm);
        break;
      case 'wheatfield':
        this.buildWheatfield(group, lm);
        break;
      case 'watermill':
        this.buildWatermill(group, lm);
        break;
      case 'keep':
        this.buildKeep(group, lm);
        break;
      case 'frozen-pond':
        this.buildFrozenPond(group, lm);
        break;
    }
  }

  /** Advance turning sails and mill wheels (called every frame). */
  update(elapsed: number): void {
    for (const r of this.rotors) {
      if (r.axis === 'z') r.obj.rotation.z = elapsed * r.speed;
      else r.obj.rotation.x = elapsed * r.speed;
    }
  }

  private clothMaterial(colorHex: string, mode: ClothMode, emblem = false): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({ color: colorHex, side: THREE.DoubleSide, roughness: 0.88, metalness: 0 });
    const timeUniform = this.timeUniform;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = timeUniform;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;\nattribute vec2 aCloth;' + (emblem ? '\nvarying vec2 vClothUv;' : ''),
      );
      if (emblem) {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n\tvClothUv = aCloth;',
        );
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vClothUv;')
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            // Gold border and a simple gold sun disc in the middle of the banner.
            float edge = min(min(vClothUv.x, 1.0 - vClothUv.x), min(vClothUv.y, 1.0 - vClothUv.y));
            float border = 1.0 - smoothstep(0.055, 0.085, edge);
            vec2 d = (vClothUv - vec2(0.5, 0.62)) * vec2(1.0, 1.6);
            float disc = 1.0 - smoothstep(0.16, 0.2, length(d));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.66, 0.28), clamp(border + disc, 0.0, 1.0) * 0.9);`,
          );
      }
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float cu = aCloth.x;
          float cv = aCloth.y;
          ${
            mode === 'flag'
              ? 'transformed.z += sin(cu * 6.2 - uTime * 5.2 + cv * 2.2) * 0.26 * cu;\n          transformed.y += sin(cu * 4.0 - uTime * 4.1 + cv * 1.5) * 0.08 * cu;'
              : 'transformed.z += sin(cv * 5.5 - uTime * 2.6 + cu * 1.6) * 0.3 * (1.0 - cv);\n          transformed.x += sin(cv * 3.0 - uTime * 1.9 + cu) * 0.12 * (1.0 - cv);'
          }`,
        );
    };
    mat.customProgramCacheKey = () => `aether-landmark-cloth-${mode}-${emblem ? 'e' : 'p'}`;
    return mat;
  }

  private addRoundTower(
    group: THREE.Group,
    x: number,
    z: number,
    radius: number,
    height: number,
    mat: THREE.Material,
    opts: { flag?: string; banner?: string; bannerFacing?: number; collider?: boolean } = {},
  ): number {
    const groundY = heightAt(x, z) - 0.4;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.08, radius * 1.2, 2.2, 20), mat);
    base.position.set(x, groundY + 0.5, z);
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.93, radius, height, 20), mat);
    shaft.position.set(x, groundY - 1.0 + height / 2, z);
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    group.add(shaft);
    const topY = groundY - 1.0 + height;

    // Corbelled gallery under the battlements.
    const corbel = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.2, radius * 0.98, 1.05, 20), mat);
    corbel.position.set(x, topY - 0.42, z);
    corbel.castShadow = true;
    corbel.receiveShadow = true;
    group.add(corbel);

    // Crenellated battlements: a ring of merlons sitting on the gallery.
    const battY = topY + 0.12;
    const merlonCount = Math.max(8, Math.round(radius * 3.4));
    const merlons = new THREE.InstancedMesh(this.unitBox, mat, merlonCount);
    merlons.name = 'landmark-merlons';
    merlons.castShadow = true;
    merlons.receiveShadow = true;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < merlonCount; i++) {
      const a = (i / merlonCount) * Math.PI * 2;
      dummy.position.set(x + Math.cos(a) * radius * 1.06, battY + 0.48, z + Math.sin(a) * radius * 1.06);
      dummy.rotation.set(0, -(a + Math.PI / 2), 0);
      dummy.scale.set(radius * 0.55, 0.96, 0.42);
      dummy.updateMatrix();
      merlons.setMatrixAt(i, dummy.matrix);
    }
    merlons.instanceMatrix.needsUpdate = true;
    merlons.frustumCulled = false;
    group.add(merlons);

    // Dark window slits on the side that faces the start meadow.
    const slits = new THREE.InstancedMesh(this.unitBox, this.darkMat, 6);
    slits.name = 'landmark-slits';
    let si = 0;
    for (const [a, fy] of [[-0.32, 0.52], [0.3, 0.52], [-0.55, 0.78], [0.5, 0.78], [0, 0.66], [-0.12, 0.86]] as Array<[number, number]>) {
      dummy.position.set(x + Math.sin(a) * radius * 0.965, groundY + height * fy, z + Math.cos(a) * radius * 0.965);
      dummy.rotation.set(0, a, 0);
      dummy.scale.set(Math.max(0.24, radius * 0.13), Math.max(0.9, radius * 0.36), 0.22);
      dummy.updateMatrix();
      slits.setMatrixAt(si++, dummy.matrix);
    }
    slits.instanceMatrix.needsUpdate = true;
    slits.frustumCulled = false;
    group.add(slits);

    // Wooden door at the base facing the meadow (+Z).
    const door = new THREE.Mesh(this.unitBox, this.woodMat);
    door.position.set(x, groundY + 1.25, z + radius * 0.94);
    door.scale.set(Math.max(1.1, radius * 0.5), 2.3, 0.45);
    door.castShadow = false;
    group.add(door);

    if (opts.flag) {
      const poleH = 5.6;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, poleH, 8), this.woodMat);
      pole.position.set(x, battY + poleH / 2, z);
      pole.castShadow = false;
      group.add(pole);
      const flagGeo = new THREE.PlaneGeometry(2.9, 1.75, 12, 4);
      flagGeo.translate(1.45, 0, 0);
      addClothUv(flagGeo);
      const flag = new THREE.Mesh(flagGeo, this.clothMaterial(opts.flag, 'flag'));
      flag.position.set(x + 0.06, battY + poleH - 1.1, z);
      flag.rotation.y = -0.45;
      flag.frustumCulled = false;
      group.add(flag);
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), this.goldMat);
      finial.position.set(x, battY + poleH + 0.1, z);
      group.add(finial);
    }

    if (opts.banner) {
      const facing = opts.bannerFacing ?? 0;
      const bw = Math.max(2.0, radius * 0.85);
      const bh = Math.min(9.5, height * 0.36);
      const bannerGeo = new THREE.PlaneGeometry(bw, bh, 4, 14);
      bannerGeo.translate(0, -bh / 2, 0);
      addClothUv(bannerGeo);
      const banner = new THREE.Mesh(bannerGeo, this.clothMaterial(opts.banner, 'banner', true));
      banner.position.set(x + Math.sin(facing) * radius * 1.02, topY - 0.3, z + Math.cos(facing) * radius * 1.02);
      banner.rotation.y = facing;
      banner.frustumCulled = false;
      group.add(banner);
      // Cross pole the banner hangs from.
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, bw + 0.6, 6), this.woodMat);
      bar.rotation.z = Math.PI / 2;
      bar.rotation.y = facing;
      bar.position.set(x + Math.sin(facing) * radius * 1.1, topY + 0.05, z + Math.cos(facing) * radius * 1.1);
      group.add(bar);
    }

    if (opts.collider !== false) {
      this.collision.addCircle(x, z, radius * 1.05, 'wall', { tag: 'landmark-tower' });
      this.exclusions.push({ x, z, r: radius + 0.9 });
    }
    this.stats.towers++;
    return topY;
  }

  private addWallRuns(
    group: THREE.Group,
    runs: Array<[number, number, number, number, number]>,
    mat: THREE.Material,
  ): void {
    // runs: [x1, z1, x2, z2, gateGapHalf] – gap is centered at the midpoint when > 0.
    interface Seg { x: number; z: number; y: number; len: number; ry: number }
    const segs: Seg[] = [];
    for (const [x1, z1, x2, z2, gap] of runs) {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const total = Math.hypot(dx, dz);
      if (total < 0.5) continue;
      const ux = dx / total;
      const uz = dz / total;
      const ry = Math.atan2(-dz, dx);
      const cuts: Array<[number, number]> = gap > 0 ? [[0, total / 2 - gap], [total / 2 + gap, total]] : [[0, total]];
      for (const [s0, s1] of cuts) {
        const runLen = s1 - s0;
        if (runLen < 0.8) continue;
        const n = Math.max(1, Math.round(runLen / 3.4));
        for (let i = 0; i < n; i++) {
          const a = s0 + (runLen * i) / n;
          const b = s0 + (runLen * (i + 1)) / n;
          const mx = x1 + ux * (a + b) * 0.5;
          const mz = z1 + uz * (a + b) * 0.5;
          const segLen = b - a;
          const gy = heightAt(mx, mz);
          segs.push({ x: mx, z: mz, y: gy + 1.05, len: segLen + 0.04, ry });
          this.collision.addBox(mx, mz, segLen * 0.5, 0.62, ry, 'wall', { tag: 'castle-wall' });
          this.exclusions.push({ x: mx, z: mz, r: segLen * 0.5 + 1.1 });
        }
      }
    }
    if (segs.length === 0) return;
    const wallMesh = new THREE.InstancedMesh(this.unitBox, mat, segs.length);
    wallMesh.name = 'castle-walls';
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    const wallH = 3.3;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.ry, 0);
      dummy.scale.set(s.len, wallH, 1.05);
      dummy.updateMatrix();
      wallMesh.setMatrixAt(i, dummy.matrix);
    }
    wallMesh.instanceMatrix.needsUpdate = true;
    wallMesh.frustumCulled = false;
    group.add(wallMesh);

    // Merlons along the top of each wall segment (two per segment).
    const merlons = new THREE.InstancedMesh(this.unitBox, mat, segs.length * 2);
    merlons.name = 'castle-wall-merlons';
    merlons.castShadow = true;
    let mi = 0;
    for (const s of segs) {
      const ux = Math.cos(s.ry);
      const uz = -Math.sin(s.ry);
      for (const off of [-s.len * 0.24, s.len * 0.24]) {
        dummy.position.set(s.x + ux * off, s.y + wallH * 0.5 + 0.36, s.z + uz * off);
        dummy.rotation.set(0, s.ry, 0);
        dummy.scale.set(0.8, 0.72, 1.1);
        dummy.updateMatrix();
        merlons.setMatrixAt(mi++, dummy.matrix);
      }
    }
    merlons.instanceMatrix.needsUpdate = true;
    merlons.frustumCulled = false;
    group.add(merlons);
    this.stats.walls += segs.length;
  }

  private buildCastle(group: THREE.Group, cx: number, cz: number): void {
    // Round keep on the ridge crest with a red flag.
    this.addRoundTower(group, cx, cz, 3.7, 16.5, this.stoneMat, { flag: '#d83a2e' });

    // Corner towers of the bailey (offsets from the keep).
    const ox = cx - 6;
    const oz = cz + 130;
    const corners: Array<[number, number, number, number]> = [
      [-10 + ox, -137 + oz, 2.0, 9.0],
      [22 + ox, -137 + oz, 2.0, 9.0],
      [-10 + ox, -121 + oz, 1.9, 8.6],
      [22 + ox, -121 + oz, 1.9, 8.6],
    ];
    for (const [x, z, r, h] of corners) {
      this.addRoundTower(group, x, z, r, h, this.stoneMat);
    }
    // Curtain walls; the south wall has a gate gap facing the meadow.
    this.addWallRuns(
      group,
      [
        [-10 + ox, -137 + oz, 22 + ox, -137 + oz, 0],
        [22 + ox, -137 + oz, 22 + ox, -121 + oz, 0],
        [-10 + ox, -137 + oz, -10 + ox, -121 + oz, 0],
        [-10 + ox, -121 + oz, 22 + ox, -121 + oz, 3.2],
      ],
      this.stoneMat,
    );
  }

  private buildBannerTower(group: THREE.Group, lm: LandmarkSpec): void {
    const facing = lm.bannerFacing ?? Math.atan2(SPAWN.x - lm.x, SPAWN.z - lm.z);
    this.addRoundTower(group, lm.x, lm.z, lm.radius ?? 3.0, lm.height ?? 30, lm.stoneDark === false ? this.stoneMat : this.darkStoneMat, {
      banner: lm.banner ?? '#2f2d5e',
      bannerFacing: facing,
    });
  }

  private buildWatchtower(group: THREE.Group, lm: LandmarkSpec): void {
    const mat = this.stoneMaterial(lm.stone ?? '#93a1b2');
    const radius = lm.radius ?? 2.8;
    const height = lm.height ?? 22;
    const topY = this.addRoundTower(group, lm.x, lm.z, radius, height, mat, { flag: lm.flag ?? '#3f7fe0' });
    // A low stone plinth and two short flanking walls anchor the tower on the plateau.
    const gy = heightAt(lm.x, lm.z);
    const plinth = new THREE.Mesh(this.unitBox, mat);
    plinth.position.set(lm.x, gy + 0.2, lm.z);
    plinth.scale.set(radius * 4.2, 1.2, radius * 4.2);
    plinth.rotation.y = 0.4;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    group.add(plinth);
    // Warm brazier glow in the gallery so the tower reads at dusk and haze.
    const brazier = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), this.glowMat);
    brazier.position.set(lm.x, topY + 1.1, lm.z);
    brazier.scale.set(1, 1.35, 1);
    group.add(brazier);
  }

  private buildStoneCircle(group: THREE.Group, lm: LandmarkSpec): void {
    const count = lm.count ?? 10;
    const ring = lm.ringRadius ?? 9;
    const mat = this.stoneMaterial(lm.stone ?? '#9fb0c4');
    const rng = mulberry32(0x510e + Math.round(lm.x * 7 + lm.z * 13));

    // Rough-hewn standing stones as leaning, tapering slabs.
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.12;
      const r = ring + (rng() - 0.5) * 1.6;
      const x = lm.x + Math.cos(a) * r;
      const z = lm.z + Math.sin(a) * r;
      const h = 2.3 + rng() * 1.5;
      const w = 1.05 + rng() * 0.5;
      const d = 0.62 + rng() * 0.22;
      const gy = heightAt(x, z);
      const stone = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.38, w * 0.5, h, 6, 2), mat);
      stone.position.set(x, gy + h * 0.42, z);
      stone.rotation.set((rng() - 0.5) * 0.16, rng() * Math.PI, (rng() - 0.5) * 0.16);
      stone.scale.set(1, 1, d / w * 1.25);
      stone.castShadow = true;
      stone.receiveShadow = true;
      group.add(stone);
      this.collision.addCircle(x, z, Math.max(0.62, w * 0.5), 'rock', { tag: 'landmark-stone' });
      this.exclusions.push({ x, z, r: w * 0.62 + 0.5 });
      this.stats.stones++;
    }

    // Central waystone with a softly glowing crystal on top.
    const cy = heightAt(lm.x, lm.z);
    const altar = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.35, 1.0, 7, 1), mat);
    altar.position.set(lm.x, cy + 0.35, lm.z);
    altar.rotation.y = 0.3;
    altar.castShadow = true;
    altar.receiveShadow = true;
    group.add(altar);
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.78, 3.4, 6, 1), mat);
    pillar.position.set(lm.x, cy + 2.4, lm.z);
    pillar.rotation.y = 0.5;
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    group.add(pillar);
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.62, 0), this.glowMat);
    crystal.position.set(lm.x, cy + 4.65, lm.z);
    crystal.scale.set(0.85, 1.25, 0.85);
    group.add(crystal);
    this.collision.addCircle(lm.x, lm.z, 1.35, 'rock', { tag: 'landmark-stone' });
    this.exclusions.push({ x, lm.x, z: lm.z, r: 2.1 });

    // A few recumbent stones between the pillars.
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.6;
      const x = lm.x + Math.cos(a) * (ring * 0.45);
      const z = lm.z + Math.sin(a) * (ring * 0.45);
      const gy = heightAt(x, z);
      const low = new THREE.Mesh(this.unitBox, mat);
      low.position.set(x, gy + 0.22, z);
      low.rotation.y = a + Math.PI / 2;
      low.scale.set(1.5, 0.5, 0.72);
      low.castShadow = true;
      low.receiveShadow = true;
      group.add(low);
    }
  }

  // ---------- City and town landmarks ----------

  private plainMat(hex: string, roughness = 0.9, metalness = 0): THREE.MeshStandardMaterial {
    const key = `${hex}|${roughness}|${metalness}`;
    let m = this.plainCache.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: hex, roughness, metalness });
      this.plainCache.set(key, m);
    }
    return m;
  }

  private addMesh(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = 1,
    sz = 1,
    ry = 0,
    rx = 0,
    rz = 0,
  ): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private worldPoint(x: number, z: number, facing: number, lx: number, lz: number): { x: number; z: number } {
    const c = Math.cos(facing);
    const s = Math.sin(facing);
    return { x: x + c * lx + s * lz, z: z - s * lx + c * lz };
  }

  private localCollider(
    x: number,
    z: number,
    facing: number,
    lx: number,
    lz: number,
    hx: number,
    hz: number,
    kind: ColliderKind,
    tag: string,
  ): void {
    const p = this.worldPoint(x, z, facing, lx, lz);
    this.collision.addBox(p.x, p.z, hx, hz, facing, kind, { tag });
  }

  private addFlag(parent: THREE.Object3D, color: string, x: number, y: number, z: number, poleH = 4.6, fw = 2.0, fh = 1.25): void {
    this.addMesh(parent, this.unitCyl, this.woodMat, x, y + poleH / 2, z, 0.14, poleH, 0.14);
    const geo = new THREE.PlaneGeometry(fw, fh, 10, 3);
    geo.translate(fw / 2, 0, 0);
    addClothUv(geo);
    const flag = new THREE.Mesh(geo, this.clothMaterial(color, 'flag'));
    flag.position.set(x + 0.05, y + poleH - fh / 2 - 0.18, z);
    flag.rotation.y = -0.45;
    flag.frustumCulled = false;
    parent.add(flag);
    this.addMesh(parent, this.unitSphere, this.goldMat, x, y + poleH + 0.05, z, 0.22, 0.22, 0.22);
  }

  private localGroup(group: THREE.Group, lm: LandmarkSpec): THREE.Group {
    const g = new THREE.Group();
    g.position.set(lm.x, heightAt(lm.x, lm.z), lm.z);
    g.rotation.y = lm.facing ?? 0;
    group.add(g);
    return g;
  }

  /** Southwark mayor's hall with a tall clock tower and red and cream flags. */
  private buildClockHall(group: THREE.Group, lm: LandmarkSpec): void {
    const f = lm.facing ?? 0;
    const g = this.localGroup(group, lm);
    const wallMat = this.stoneMaterial('#eadcc0');
    const trimMat = this.stoneMaterial('#f6ecd6');
    const baseMat = this.stoneMaterial('#b9ad97');
    const roofMat = this.plainMat('#b24a34', 0.9);
    const handMat = this.darkMat;

    // Stone plinth and the two-storey hall body.
    this.addMesh(g, this.unitBox, baseMat, 0, 0.26, 0, 12.4, 0.52, 16.0);
    this.addMesh(g, this.unitBox, wallMat, 0, 3.7, 0, 10, 7, 13.6);
    // Corner pilasters give the facade some rhythm.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addMesh(g, this.unitBox, trimMat, sx * 4.75, 3.7, sz * 6.55, 0.6, 7.1, 0.6);
      }
    }
    // Deep terracotta roof (four-sided hip).
    const roof = this.addMesh(g, this.unitCone4, roofMat, 0, 8.95, 0, 8.6, 3.5, 11.2, Math.PI / 4);
    roof.castShadow = true;

    // Clock tower rising from the front of the hall.
    this.addMesh(g, this.unitBox, wallMat, 0, 7.4, 5.2, 4.1, 14.8, 4.1);
    this.addMesh(g, this.unitBox, trimMat, 0, 9.3, 5.2, 4.32, 0.35, 4.32);
    this.addMesh(g, this.unitBox, trimMat, 0, 14.5, 5.2, 4.5, 0.4, 4.5);
    const spire = this.addMesh(g, this.unitCone4, roofMat, 0, 16.9, 5.2, 3.1, 4.4, 3.1, Math.PI / 4);
    spire.castShadow = true;
    this.addMesh(g, this.unitSphere, this.goldMat, 0, 19.2, 5.2, 0.4, 0.4, 0.4);
    this.addFlag(g, '#b5382e', -0.55, 19.1, 5.2, 4.6, 2.3, 1.4);

    // Clock faces: cream dials with dark rims and gold hands.
    const dialMat = this.plainMat('#fbf3df', 0.7);
    const face = (px: number, py: number, pz: number, ry: number): void => {
      const nx = Math.sin(ry);
      const nz = Math.cos(ry);
      this.addMesh(g, this.unitCyl, this.darkMat, px, py, pz, 3.0, 0.16, 3.0, ry, Math.PI / 2);
      this.addMesh(g, this.unitCyl, dialMat, px + nx * 0.12, py, pz + nz * 0.12, 2.55, 0.12, 2.55, ry, Math.PI / 2);
      // Hands sit just proud of the dial on the outward face.
      const hx = px + nx * 0.22;
      const hz = pz + nz * 0.22;
      this.addMesh(g, this.unitBox, this.goldMat, hx, py + 0.32, hz, 0.14, 1.05, 0.08, ry);
      this.addMesh(g, this.unitBox, this.goldMat, hx + 0.26 * Math.cos(ry), py - 0.05, hz - 0.26 * Math.sin(ry), 0.7, 0.14, 0.08, ry);
    };
    face(0, 12.1, 7.3, 0);
    face(0, 12.1, 3.1, Math.PI);
    face(2.13, 12.1, 5.2, Math.PI / 2);
    face(-2.13, 12.1, 5.2, -Math.PI / 2);

    // Arched timber door with stone steps, and rows of tall windows either side.
    this.addMesh(g, this.unitBox, this.woodMat, 0, 1.75, 7.27, 2.1, 3.0, 0.24);
    this.addMesh(g, this.unitBox, trimMat, 0, 3.42, 7.3, 2.7, 0.34, 0.3);
    this.addMesh(g, this.unitBox, baseMat, 0, 0.5, 8.15, 4.0, 0.5, 1.5);
    for (const sx of [-1, 1]) {
      for (const wy of [2.5, 5.3]) {
        this.addMesh(g, this.unitBox, this.darkMat, sx * 3.2, wy, 6.83, 1.05, 2.0, 0.16);
        this.addMesh(g, this.unitBox, trimMat, sx * 3.2, wy - 1.12, 6.86, 1.35, 0.18, 0.22);
        this.addMesh(g, this.unitBox, trimMat, sx * 3.2, wy + 1.1, 6.86, 1.35, 0.18, 0.22);
      }
      for (const wz of [-3.6, 0, 3.6]) {
        for (const wy of [2.5, 5.3]) {
          this.addMesh(g, this.unitBox, this.darkMat, sx * 5.03, wy, wz, 0.14, 2.0, 1.05);
        }
      }
    }

    // Two more flags at the front corners: red and cream for the port city.
    this.addFlag(g, '#b5382e', -4.6, 0, 7.2, 6.2, 2.3, 1.4);
    this.addFlag(g, '#f2e4c4', 4.6, 0, 7.2, 6.2, 2.3, 1.4);

    this.localCollider(lm.x, lm.z, f, 0, 0, 5.5, 7.1, 'wall', 'landmark-hall');
    this.stats.buildings++;
  }

  /** Southwark stone quay with timber piers, bollards, boats and flags. */
  private buildHarbour(group: THREE.Group, lm: LandmarkSpec): void {
    const width = lm.width ?? 60;
    const cx = lm.x;
    const zEdge = lm.z;
    const gy = heightAt(cx, zEdge + 6);
    const waterY = heightAt(cx, zEdge - 8) + 0.46;
    const stoneMat = this.stoneMaterial('#b7ad98');
    const darkStone = this.stoneMaterial('#9b9280');
    const dockWood = this.plainMat('#6b4c34', 0.92);
    const deckWood = this.plainMat('#937049', 0.9);
    const hullMat = this.plainMat('#5a3d28', 0.88);
    const creamMat = this.plainMat('#f2e7cf', 0.86);
    const redMat = this.plainMat('#b5382e', 0.86);

    // Raised stone quay deck along the south bank.
    this.addMesh(group, this.unitBox, stoneMat, cx, gy - 0.27, zEdge + 4.0, width, 0.66, 8.6);
    this.addMesh(group, this.unitBox, darkStone, cx, gy - 1.15, zEdge - 0.35, width, 2.6, 0.95);
    this.addMesh(group, this.unitBox, this.stoneMaterial('#cbc1ab'), cx, gy + 0.02, zEdge + 8.4, width, 0.14, 0.5);

    // Stone bollards on the quay edge.
    for (let dx = -width / 2 + 4; dx <= width / 2 - 4; dx += 8) {
      this.addMesh(group, this.unitCyl, darkStone, cx + dx, gy + 0.36, zEdge + 0.35, 0.62, 0.6, 0.62);
      this.addMesh(group, this.unitSphere, darkStone, cx + dx, gy + 0.68, zEdge + 0.35, 0.62, 0.32, 0.62);
      this.collision.addCircle(cx + dx, zEdge + 0.35, 0.32, 'prop', { tag: 'dock-post' });
    }

    // Two timber piers reaching out into the river.
    for (const px of [cx - 17, cx + 17] as const) {
      const pierLen = 17.0;
      const pz = zEdge - pierLen / 2;
      this.addMesh(group, this.unitBox, dockWood, px, gy - 0.56, pz, 3.3, 0.18, pierLen);
      for (let k = 0; k < 6; k++) {
        this.addMesh(group, this.unitBox, deckWood, px, gy - 0.46, zEdge - 1.5 - k * 2.8, 3.36, 0.07, 0.28);
      }
      for (let k = 0; k < 5; k++) {
        const zz = zEdge - 2.0 - k * 3.75;
        for (const side of [-1, 1] as const) {
          this.addMesh(group, this.unitCyl, dockWood, px + side * 1.72, gy - 1.55, zz, 0.36, 4.2, 0.36);
          this.addMesh(group, this.unitCyl, this.stoneMaterial('#8c8474'), px + side * 1.72, gy + 0.12, zz, 0.44, 0.45, 0.44);
          this.collision.addCircle(px + side * 1.72, zz, 0.22, 'prop', { tag: 'dock-post' });
        }
      }
    }

    // Moored boats: timber hulls, masts and cream or red sails.
    const boat = (bx: number, bz: number, yaw: number, sail: 'cream' | 'red'): void => {
      const bg = new THREE.Group();
      bg.position.set(bx, waterY, bz);
      bg.rotation.y = yaw;
      group.add(bg);
      this.addMesh(bg, this.unitBox, hullMat, 0, 0.28, 0, 5.4, 0.85, 2.1);
      this.addMesh(bg, this.unitBox, deckWood, 0, 0.6, 0, 4.7, 0.2, 1.65);
      this.addMesh(bg, this.unitBox, hullMat, 2.75, 0.46, 0, 1.2, 0.5, 0.9, 0, 0, 0.35);
      this.addMesh(bg, this.unitBox, hullMat, -2.6, 0.44, 0, 0.9, 0.42, 1.2);
      this.addMesh(bg, this.unitCyl, dockWood, 0.2, 3.05, 0, 0.22, 5.0, 0.22);
      const sailGeo = new THREE.PlaneGeometry(2.7, 3.4);
      const sailMesh = new THREE.Mesh(sailGeo, sail === 'red' ? redMat : creamMat);
      sailMesh.material.side = THREE.DoubleSide;
      sailMesh.position.set(-0.55, 3.3, 0.06);
      sailMesh.rotation.y = -0.12;
      sailMesh.castShadow = true;
      bg.add(sailMesh);
      this.addMesh(bg, this.unitBox, dockWood, 0.2, 4.95, 0, 2.9, 0.12, 0.12);
      this.collision.addCircle(bx, bz, 2.5, 'prop', { tag: 'boat' });
    };
    boat(cx - 25, zEdge - 10.5, 0.18, 'cream');
    boat(cx + 10.5, zEdge - 13, -0.1, 'red');
    boat(cx + 25, zEdge - 7, 1.15, 'cream');

    // Red and cream flags along the quay front.
    this.addFlag(group, '#b5382e', cx - width * 0.42, gy + 0.04, zEdge + 1.2, 5.6, 2.4, 1.5);
    this.addFlag(group, '#f2e4c4', cx + width * 0.42, gy + 0.04, zEdge + 1.2, 5.6, 2.4, 1.5);
    this.addFlag(group, '#b5382e', cx + 4, gy + 0.04, zEdge + 6.6, 5.2, 2.2, 1.35);
    this.stats.buildings++;
  }

  /** Gildenfields windmill with turning sails. */
  private buildWindmill(group: THREE.Group, lm: LandmarkSpec): void {
    const f = lm.facing ?? 0;
    const g = this.localGroup(group, lm);
    const wallMat = this.stoneMaterial('#ecdfc4');
    const capMat = this.plainMat('#6b4a33', 0.92);
    const sailMat = this.plainMat('#f3ead4', 0.88);

    const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 3.15, 10.2, 14, 1), wallMat);
    tower.position.set(0, 5.1, 0);
    tower.castShadow = true;
    tower.receiveShadow = true;
    g.add(tower);
    this.addMesh(g, this.unitCyl, this.plainMat('#7b5a3c', 0.9), 0, 9.9, 0, 5.3, 0.42, 5.3);
    this.addMesh(g, this.unitCone12, capMat, 0, 11.45, 0, 5.6, 2.9, 5.6);
    // Base ring and door.
    this.addMesh(g, this.unitCyl, this.stoneMaterial('#b8ad99'), 0, 0.35, 0, 6.7, 0.7, 6.7);
    this.addMesh(g, this.unitBox, this.woodMat, 0, 1.45, 2.95, 1.25, 2.5, 0.32);
    for (const [wy, wx] of [[5.2, 0], [7.8, 0.5]] as const) {
      this.addMesh(g, this.unitBox, this.darkMat, wx, wy, 2.78, 0.6, 0.85, 0.2);
    }

    // Turning sails: four arms with cream canvas panels and red tips.
    const rotor = new THREE.Group();
    rotor.position.set(0, 12.15, 3.05);
    g.add(rotor);
    this.addMesh(rotor, this.unitCyl, this.woodMat, 0, 0, 0.1, 0.95, 1.15, 0.95, 0, Math.PI / 2);
    for (let k = 0; k < 4; k++) {
      const arm = new THREE.Group();
      arm.rotation.z = (k * Math.PI) / 2;
      rotor.add(arm);
      this.addMesh(arm, this.unitBox, this.woodMat, 0, 4.25, 0, 0.32, 8.5, 0.22);
      this.addMesh(arm, this.unitBox, sailMat, 0.78, 4.95, 0.04, 1.35, 4.7, 0.1);
      this.addMesh(arm, this.unitBox, this.plainMat('#b5382e', 0.88), 0.78, 7.25, 0.06, 1.4, 0.42, 0.13);
      this.addMesh(arm, this.unitBox, this.woodMat, 0, 1.1, 0.08, 0.24, 2.2, 0.16);
    }
    this.rotors.push({ obj: rotor, speed: 0.55, axis: 'z' });

    this.collision.addCircle(lm.x, lm.z, 3.5, 'prop', { tag: 'windmill' });
    this.stats.buildings++;
    void f;
  }

  /** Gildenfields chapel with a little bell steeple. */
  private buildChapel(group: THREE.Group, lm: LandmarkSpec): void {
    const f = lm.facing ?? 0;
    const g = this.localGroup(group, lm);
    const wallMat = this.stoneMaterial('#efe6d2');
    const trimMat = this.stoneMaterial('#f8f0de');
    const roofMat = this.plainMat('#5c6470', 0.88);
    this.addMesh(g, this.unitBox, this.stoneMaterial('#b8ad99'), 0, 0.2, 0, 7.0, 0.4, 11.4);
    this.addMesh(g, this.unitBox, wallMat, 0, 2.7, -0.5, 5.6, 5.2, 10.0);
    this.addMesh(g, this.unitCone4, roofMat, 0, 6.85, -0.5, 4.9, 3.5, 8.4, Math.PI / 4);
    // Front steeple and pointed spire.
    this.addMesh(g, this.unitBox, wallMat, 0, 4.4, 4.85, 2.7, 8.8, 2.7);
    this.addMesh(g, this.unitCone4, roofMat, 0, 10.9, 4.85, 2.4, 4.2, 2.4, Math.PI / 4);
    this.addMesh(g, this.unitBox, this.goldMat, 0, 13.45, 4.85, 0.13, 1.15, 0.13);
    this.addMesh(g, this.unitBox, this.goldMat, 0, 13.6, 4.85, 0.62, 0.13, 0.13);
    // Door, rose window and side windows.
    this.addMesh(g, this.unitBox, this.woodMat, 0, 1.85, 6.24, 1.5, 2.6, 0.2);
    this.addMesh(g, this.unitBox, trimMat, 0, 3.2, 6.26, 2.0, 0.26, 0.24);
    this.addMesh(g, this.unitCyl, this.darkMat, 0, 5.55, 6.23, 1.45, 0.14, 1.45, 0, Math.PI / 2);
    this.addMesh(g, this.unitCyl, this.goldMat, 0, 5.55, 6.18, 1.05, 0.14, 1.05, 0, Math.PI / 2);
    for (const sz of [-3.4, -0.6, 2.2]) {
      for (const sx of [-1, 1]) {
        this.addMesh(g, this.unitBox, this.darkMat, sx * 2.83, 3.1, sz, 0.14, 1.9, 0.72);
      }
    }
    this.localCollider(lm.x, lm.z, f, 0, 0.2, 3.1, 5.8, 'wall', 'chapel');
    this.stats.buildings++;
  }

  /** Gildenfields barn: big red timber walls and a deep roof. */
  private buildBarn(group: THREE.Group, lm: LandmarkSpec): void {
    const f = lm.facing ?? 0;
    const g = this.localGroup(group, lm);
    const wallMat = this.plainMat('#a8442f', 0.92);
    const trimMat = this.plainMat('#efe3c8', 0.9);
    const roofMat = this.plainMat('#6e5d52', 0.9);
    const doorMat = this.plainMat('#7a4a33', 0.9);
    this.addMesh(g, this.unitBox, this.stoneMaterial('#b0a692'), 0, 0.25, 0, 10.0, 0.5, 13.4);
    this.addMesh(g, this.unitBox, wallMat, 0, 2.85, 0, 9.2, 5.2, 12.6);
    this.addMesh(g, this.unitCone4, roofMat, 0, 7.05, 0, 7.9, 3.9, 10.5, Math.PI / 4);
    // Cream trim strips and the big double door.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addMesh(g, this.unitBox, trimMat, sx * 4.55, 2.85, sz * 6.25, 0.22, 5.2, 0.22);
      }
    }
    this.addMesh(g, this.unitBox, trimMat, 0, 2.35, 6.34, 4.5, 4.4, 0.16);
    this.addMesh(g, this.unitBox, doorMat, 0, 2.25, 6.42, 3.8, 3.9, 0.18);
    this.addMesh(g, this.unitBox, trimMat, 0, 2.25, 6.5, 0.18, 3.9, 0.14);
    for (const sx of [-1, 1]) {
      this.addMesh(g, this.unitBox, trimMat, sx * 0.95, 2.25, 6.52, 3.6, 0.14, 0.12, 0, 0, sx * 0.75);
    }
    this.addMesh(g, this.unitBox, trimMat, 0, 5.95, 6.0, 1.5, 1.5, 0.2);
    this.addMesh(g, this.unitBox, this.darkMat, 0, 5.95, 6.1, 1.0, 1.0, 0.18);
    this.addMesh(g, this.unitBox, trimMat, 0, 8.35, 0, 0.25, 1.1, 13.0);
    this.localCollider(lm.x, lm.z, f, 0, 0, 4.9, 6.7, 'wall', 'barn');
    this.stats.buildings++;
  }

  /** Gildenfields orchard: rows of round fruit trees (instanced). */
  private buildOrchard(group: THREE.Group, lm: LandmarkSpec): void {
    const facing = lm.facing ?? 0;
    const cols = lm.cols ?? 4;
    const rows = lm.rows ?? 3;
    const sp = lm.spacing ?? 4.2;
    const count = cols * rows;
    const rng = mulberry32(0x0ac4a + Math.round(lm.x * 11 + lm.z * 7));
    const trunkMat = this.plainMat('#6f5038', 0.92);
    const canopyMat = this.plainMat('#5f9a3e', 0.9);
    const fruitMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0 });
    const trunks = new THREE.InstancedMesh(this.unitCyl, trunkMat, count);
    const canopies = new THREE.InstancedMesh(this.unitSphere, canopyMat, count);
    const fruits = new THREE.InstancedMesh(this.unitSphere, fruitMat, count * 5);
    trunks.castShadow = true;
    trunks.receiveShadow = true;
    canopies.castShadow = true;
    canopies.receiveShadow = true;
    trunks.frustumCulled = false;
    canopies.frustumCulled = false;
    fruits.frustumCulled = false;
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    let ti = 0;
    let fi = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const lx = (c - (cols - 1) / 2) * sp;
        const lz = (r - (rows - 1) / 2) * sp;
        const p = this.worldPoint(lm.x, lm.z, facing, lx, lz);
        const gy = heightAt(p.x, p.z);
        const scale = 0.9 + rng() * 0.18;
        dummy.position.set(p.x, gy + 1.0 * scale, p.z);
        dummy.rotation.set(0, rng() * 6.28, 0);
        dummy.scale.set(0.56 * scale, 2.0 * scale, 0.56 * scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(ti, dummy.matrix);
        dummy.position.set(p.x, gy + (2.0 + 1.55) * scale, p.z);
        dummy.rotation.set(0, rng() * 6.28, 0);
        dummy.scale.set(3.5 * scale, 3.2 * scale, 3.5 * scale);
        dummy.updateMatrix();
        canopies.setMatrixAt(ti, dummy.matrix);
        ti++;
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2 + rng();
          const ry = 2.0 + 1.55 + Math.sin(rng() * 2.2 - 0.4) * 0.85;
          dummy.position.set(p.x + Math.cos(a) * 1.5 * scale, gy + ry * scale, p.z + Math.sin(a) * 1.5 * scale);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(0.36, 0.36, 0.36);
          dummy.updateMatrix();
          fruits.setMatrixAt(fi, dummy.matrix);
          col.set(k % 2 === 0 ? '#d8553a' : '#e8a13a');
          fruits.setColorAt(fi, col);
          fi++;
        }
        this.collision.addCircle(p.x, p.z, 0.36, 'tree', { tag: 'orchard-tree' });
        this.exclusions.push({ x: p.x, z: p.z, r: 0.9, hard: true });
      }
    }
    trunks.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    fruits.instanceMatrix.needsUpdate = true;
    if (fruits.instanceColor) fruits.instanceColor.needsUpdate = true;
    group.add(trunks, canopies, fruits);
    this.stats.buildings++;
  }

  /** Gildenfields wheat field: golden sheaves in tidy rows (one instanced draw). */
  private buildWheatfield(group: THREE.Group, lm: LandmarkSpec): void {
    const facing = lm.facing ?? 0;
    const w = lm.width ?? 26;
    const d = lm.depth ?? 14;
    const rng = mulberry32(0x4ea7 + Math.round(lm.x * 13 + lm.z * 5));
    const rowGap = 1.05;
    const colGap = 0.62;
    const nz = Math.max(1, Math.floor(d / rowGap));
    const nx = Math.max(1, Math.floor(w / colGap));
    const count = nx * nz;
    const geo = new THREE.ConeGeometry(0.31, 1.15, 5, 1);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.name = `wheat-${lm.id}`;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const cA = new THREE.Color('#d8a536');
    const cB = new THREE.Color('#f3d36c');
    let i = 0;
    for (let r = 0; r < nz; r++) {
      for (let c = 0; c < nx; c++) {
        const lx = -w / 2 + (c + 0.5 + (r % 2) * 0.5) * colGap;
        const lz = -d / 2 + (r + 0.5) * rowGap;
        const p = this.worldPoint(lm.x, lm.z, facing, lx, lz);
        const gy = heightAt(p.x, p.z);
        const sc = 0.82 + rng() * 0.34;
        dummy.position.set(p.x, gy + 0.5 * sc, p.z);
        dummy.rotation.set((rng() - 0.5) * 0.1, rng() * 6.28, (rng() - 0.5) * 0.1);
        dummy.scale.set(0.9 + rng() * 0.3, sc, 0.9 + rng() * 0.3);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        col.copy(cA).lerp(cB, rng());
        mesh.setColorAt(i, col);
        i++;
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
    this.stats.buildings++;
  }

  /** Gildenfields mill beside a mill pond. */
  private buildWatermill(group: THREE.Group, lm: LandmarkSpec): void {
    const r = lm.radius ?? 6.5;
    const px = lm.x;
    const pz = lm.z;
    const py = heightAt(px, pz) + 0.12;
    const pondMat = new THREE.MeshStandardMaterial({ color: '#5fa3bd', roughness: 0.18, metalness: 0.12, transparent: true, opacity: 0.92 });
    const pond = new THREE.Mesh(new THREE.CircleGeometry(r, 30), pondMat);
    pond.rotation.x = -Math.PI / 2;
    pond.position.set(px, py, pz);
    pond.receiveShadow = true;
    group.add(pond);
    // Ring of pale bank stones and reeds around the pond.
    const rimMat = this.plainMat('#b7b0a0', 0.92);
    const rim = new THREE.InstancedMesh(this.unitSphere, rimMat, 18);
    rim.frustumCulled = false;
    rim.castShadow = true;
    rim.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const rng = mulberry32(0x9a11 + Math.round(px * 7 + pz * 3));
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + rng() * 0.12;
      const rr = r + 0.35 + rng() * 0.35;
      const x = px + Math.cos(a) * rr;
      const z = pz + Math.sin(a) * rr;
      dummy.position.set(x, heightAt(x, z) + 0.12, z);
      dummy.rotation.set(rng() * 0.3, rng() * 6.28, rng() * 0.3);
      dummy.scale.set(1.0 + rng() * 0.7, 0.5 + rng() * 0.3, 0.8 + rng() * 0.5);
      dummy.updateMatrix();
      rim.setMatrixAt(i, dummy.matrix);
    }
    rim.instanceMatrix.needsUpdate = true;
    group.add(rim);
    // Reed tufts at the pond edge.
    const reedMat = this.plainMat('#7f9a4a', 0.9);
    const reeds = new THREE.InstancedMesh(this.unitCone12, reedMat, 20);
    reeds.frustumCulled = false;
    for (let i = 0; i < 20; i++) {
      const a = rng() * Math.PI * 2;
      const rr = r - 0.5 - rng() * 0.7;
      const x = px + Math.cos(a) * rr;
      const z = pz + Math.sin(a) * rr;
      dummy.position.set(x, py + 0.45, z);
      dummy.rotation.set((rng() - 0.5) * 0.2, rng() * 6.28, (rng() - 0.5) * 0.2);
      dummy.scale.set(0.45, 0.9 + rng() * 0.5, 0.45);
      dummy.updateMatrix();
      reeds.setMatrixAt(i, dummy.matrix);
    }
    reeds.instanceMatrix.needsUpdate = true;
    group.add(reeds);

    // Timber mill on the east bank with a turning water wheel.
    const facing = lm.facing ?? -Math.PI / 2;
    const mx = px + r + 3.4;
    const mz = pz + 0.4;
    const mg = new THREE.Group();
    mg.position.set(mx, heightAt(mx, mz), mz);
    mg.rotation.y = facing;
    group.add(mg);
    const wallMat = this.stoneMaterial('#e8d7b4');
    const roofMat = this.plainMat('#6b4a33', 0.92);
    this.addMesh(mg, this.unitBox, this.stoneMaterial('#b0a692'), 0, 0.25, 0, 5.2, 0.5, 5.8);
    this.addMesh(mg, this.unitBox, wallMat, 0, 2.55, 0, 4.6, 4.4, 5.2);
    this.addMesh(mg, this.unitCone4, roofMat, 0, 6.05, 0, 4.1, 2.7, 4.5, Math.PI / 4);
    for (const sx of [-1, 1]) {
      this.addMesh(mg, this.unitBox, this.woodMat, sx * 2.33, 2.55, 0, 0.16, 4.4, 5.2);
    }
    this.addMesh(mg, this.unitBox, this.woodMat, 0, 2.55, 2.63, 4.7, 0.18, 0.16);
    this.addMesh(mg, this.unitBox, this.woodMat, 0, 1.55, 2.64, 1.3, 2.3, 0.18);
    this.addMesh(mg, this.unitBox, this.darkMat, 0, 4.2, 2.63, 0.85, 0.9, 0.16);
    // Wheel sits on the local front (+Z = west, over the pond edge).
    const wheel = new THREE.Group();
    wheel.position.set(0, 1.35, 2.95);
    mg.add(wheel);
    const rimGeo = new THREE.TorusGeometry(1.7, 0.16, 6, 16);
    const wheelMat = this.plainMat('#6d5037', 0.9);
    this.addMesh(wheel, rimGeo, wheelMat, 0, 0, 0, 1, 1, 1, Math.PI / 2, 0, 0);
    for (let s = 0; s < 6; s++) {
      const arm = new THREE.Group();
      arm.rotation.x = (s * Math.PI) / 3;
      wheel.add(arm);
      this.addMesh(arm, this.unitBox, wheelMat, 0, 0, 0, 0.14, 3.3, 0.14);
      this.addMesh(arm, this.unitBox, this.plainMat('#a17a52', 0.9), 0, 1.75, 0, 0.7, 0.55, 0.12);
    }
    this.rotors.push({ obj: wheel, speed: 0.5, axis: 'x' });
    this.localCollider(mx, mz, facing, 0, 0, 2.5, 2.85, 'wall', 'watermill');
    this.collision.addCircle(px, pz, r - 1.2, 'prop', { tag: 'millpond' });
    this.stats.buildings++;
  }

  /** Northcrest stone gatehouse keep with two round towers and a passable arch. */
  private buildKeep(group: THREE.Group, lm: LandmarkSpec): void {
    const f = lm.facing ?? 0;
    const g = this.localGroup(group, lm);
    const stoneMat = this.stoneMaterial(lm.stone ?? '#aeb9c4');
    const snowMat = this.plainMat('#eef3f9', 0.86);
    const darkStone = this.stoneMaterial('#8f9aa8');
    const towerGeo = new THREE.CylinderGeometry(2.1, 2.4, 10.6, 16, 1);
    for (const sx of [-1, 1]) {
      const tw = new THREE.Mesh(towerGeo, stoneMat);
      tw.position.set(sx * 3.95, 5.3, 0);
      tw.castShadow = true;
      tw.receiveShadow = true;
      g.add(tw);
      this.addMesh(g, this.unitCyl, darkStone, sx * 3.95, 10.65, 0, 5.4, 0.5, 5.4);
      this.addMesh(g, this.unitCyl, snowMat, sx * 3.95, 11.05, 0, 5.1, 0.3, 5.1);
      const p = this.worldPoint(lm.x, lm.z, f, sx * 3.95, 0);
      this.collision.addCircle(p.x, p.z, 2.65, 'rock', { tag: 'keep-tower' });
      // Narrow window slits facing the town.
      this.addMesh(g, this.unitBox, this.darkMat, sx * 3.95, 6.8, 2.28, 0.34, 1.2, 0.16);
      this.addMesh(g, this.unitBox, this.darkMat, sx * 3.95, 8.9, 2.2, 0.32, 1.0, 0.16);
    }
    // Gatehouse wall with an open arch below.
    this.addMesh(g, this.unitBox, stoneMat, 0, 6.55, 0, 9.6, 3.5, 1.95);
    this.addMesh(g, this.unitBox, snowMat, 0, 8.47, 0, 9.8, 0.28, 2.15);
    for (const sx of [-1, 1]) {
      this.addMesh(g, this.unitBox, stoneMat, sx * 1.95, 8.95, 0, 0.95, 0.8, 2.05);
      this.addMesh(g, this.unitBox, snowMat, sx * 1.95, 9.4, 0, 1.05, 0.16, 2.15);
      this.localCollider(lm.x, lm.z, f, sx * 3.2, 0, 1.6, 1.05, 'wall', 'keep-wall');
    }
    // Keep block behind the gate.
    this.addMesh(g, this.unitBox, stoneMat, 0, 7.4, -8.6, 6.4, 14.8, 6.4);
    this.addMesh(g, this.unitBox, darkStone, 0, 14.86, -8.6, 6.9, 0.36, 6.9);
    this.addMesh(g, this.unitBox, snowMat, 0, 15.2, -8.6, 6.7, 0.3, 6.7);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addMesh(g, this.unitBox, stoneMat, sx * 2.8, 15.8, -8.6 + sz * 2.8, 1.1, 1.0, 1.1);
        this.addMesh(g, this.unitBox, snowMat, sx * 2.8, 16.36, -8.6 + sz * 2.8, 1.22, 0.16, 1.22);
      }
    }
    for (const wy of [8.6, 11.4]) {
      for (const wx of [-1.4, 0.2, 1.6]) {
        this.addMesh(g, this.unitBox, this.darkMat, wx, wy, -5.36, 0.42, 1.35, 0.18);
      }
    }
    // Curtain walls link the gatehouse towers to the keep.
    for (const sx of [-1, 1]) {
      this.addMesh(g, this.unitBox, stoneMat, sx * 4.75, 3.1, -4.3, 0.95, 6.0, 8.6);
      this.addMesh(g, this.unitBox, snowMat, sx * 4.75, 6.18, -4.3, 1.12, 0.24, 8.8);
      this.localCollider(lm.x, lm.z, f, sx * 4.75, -4.3, 0.58, 4.4, 'wall', 'keep-wall');
    }
    // Blue and snow-white flags on the keep roof.
    this.addFlag(g, lm.flag ?? '#3f6fb5', -2.2, 15.4, -8.6, 5.4, 2.2, 1.3);
    this.addFlag(g, lm.accent ?? '#f2f6fb', 2.2, 15.4, -8.6, 5.4, 2.2, 1.3);
    this.localCollider(lm.x, lm.z, f, 0, -8.6, 3.4, 3.4, 'wall', 'keep');
    this.stats.buildings++;
  }

  /** Northcrest frozen mountain pond with a snowy rim. */
  private buildFrozenPond(group: THREE.Group, lm: LandmarkSpec): void {
    const r = lm.radius ?? 8.5;
    const x = lm.x;
    const z = lm.z;
    const gy = heightAt(x, z);
    const iceMat = new THREE.MeshStandardMaterial({
      color: '#bfe0f0', roughness: 0.14, metalness: 0.3, transparent: true, opacity: 0.94, emissive: '#22424f', emissiveIntensity: 0.12,
    });
    const ice = new THREE.Mesh(new THREE.CircleGeometry(r, 32), iceMat);
    ice.rotation.x = -Math.PI / 2;
    ice.position.set(x, gy + 0.1, z);
    ice.receiveShadow = true;
    group.add(ice);
    const inner = new THREE.Mesh(new THREE.CircleGeometry(r * 0.55, 24), this.plainMat('#d7ecf5', 0.12, 0.2));
    inner.rotation.x = -Math.PI / 2;
    inner.position.set(x - 0.8, gy + 0.115, z - 0.5);
    inner.receiveShadow = true;
    group.add(inner);
    // Snow banks around the rim.
    const snowMat = this.plainMat('#eef4fb', 0.86);
    const snow = new THREE.InstancedMesh(this.unitSphere, snowMat, 26);
    snow.frustumCulled = false;
    snow.castShadow = true;
    snow.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const rng = mulberry32(0x50a3 + Math.round(x * 5 + z * 3));
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + rng() * 0.1;
      const rr = r + 0.3 + rng() * 0.9;
      const sx = x + Math.cos(a) * rr;
      const sz = z + Math.sin(a) * rr;
      dummy.position.set(sx, heightAt(sx, sz) + 0.12, sz);
      dummy.rotation.set(0, rng() * 6.28, 0);
      dummy.scale.set(1.4 + rng() * 1.1, 0.55 + rng() * 0.3, 1.0 + rng() * 0.8);
      dummy.updateMatrix();
      snow.setMatrixAt(i, dummy.matrix);
    }
    snow.instanceMatrix.needsUpdate = true;
    group.add(snow);
    // A few grey boulders on the shore.
    const rockMat = this.stoneMaterial('#9aa6b4');
    for (const [dx, dz, s] of [[-r - 1.6, 2.2, 1.3], [r * 0.5, r + 1.8, 1.0], [r * 0.72, -r - 1.5, 0.85]] as const) {
      this.addMesh(group, this.unitSphere, rockMat, x + dx, heightAt(x + dx, z + dz) + s * 0.25, z + dz, s * 1.5, s, s * 1.2);
      this.addMesh(group, this.unitSphere, snowMat, x + dx, heightAt(x + dx, z + dz) + s * 0.6, z + dz, s * 1.25, s * 0.4, s * 0.95);
      this.collision.addCircle(x + dx, z + dz, s * 0.8, 'rock', { tag: 'pond-rock' });
    }
    this.stats.buildings++;
  }
}
