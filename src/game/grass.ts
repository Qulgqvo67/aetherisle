import * as THREE from 'three';
import { clamp, hashInt, lerp, mulberry32, smoothstep } from './noise';
import { gradientAt, heightAt } from './terrain';
import type { QualitySettings } from './quality';

export interface Exclusion {
  x: number;
  z: number;
  r: number;
}

export function isExcluded(exclusions: Exclusion[], x: number, z: number, pad = 0, soft = false): boolean {
  for (const e of exclusions) {
    const dx = x - e.x;
    const dz = z - e.z;
    if (dx * dx + dz * dz < (e.r + pad) * (e.r + pad)) return true;
  }
  return false;
}

// ---------- Wind material ----------

const GRASS_VERTEX_PROJECT = /* glsl */ `
  vec4 worldPosition = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    worldPosition = instanceMatrix * worldPosition;
  #endif
  worldPosition = modelMatrix * worldPosition;

  vec3 origin = modelMatrix[3].xyz;
  #ifdef USE_INSTANCING
    origin = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
  #endif

  float h = clamp(position.y / 1.0, 0.0, 1.0);
  float hb = h * h;
  float t = uTime;
  float ph = dot(worldPosition.xz, vec2(0.061, 0.047));
  float gust = 0.5 + 0.5 * sin(ph - t * 1.12 + sin(ph * 0.39 + t * 0.27) * 1.35);
  gust = gust * gust * (3.0 - 2.0 * gust);
  float wave = sin(t * 1.9 + worldPosition.x * 0.4 + worldPosition.z * 0.33 + instanceMatrix[3].x * 0.7);
  vec2 fwd = vec2(0.84, 0.543);
  vec2 lat = vec2(-0.543, 0.84);
  float str = 0.05 + gust * 0.145 + wave * (0.03 + 0.04 * gust);
  float flut = sin(t * 3.7 + instanceMatrix[3].z * 1.3 + position.y * 2.0) * 0.018 * (0.35 + gust);

  float nearFade = smoothstep(0.6, 1.4, distance(worldPosition.xz, cameraPosition.xz));
  vec2 rel = worldPosition.xz - origin.xz;
  worldPosition.xz = origin.xz + rel * mix(0.45, 1.0, nearFade);
  worldPosition.y = origin.y + (worldPosition.y - origin.y) * nearFade;
  worldPosition.xz += fwd * str * hb * nearFade;
  worldPosition.xz += lat * flut * hb * nearFade;
  worldPosition.y -= abs(str) * 0.42 * hb * nearFade;

  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
`;

function createGrassMaterial(timeUniform: { value: number }): THREE.MeshBasicMaterial {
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
      .replace('#include <project_vertex>', GRASS_VERTEX_PROJECT)
      .replace('#include <worldpos_vertex>', '');
  };
  mat.customProgramCacheKey = () => 'aether-grass-v1';
  return mat;
}

// ---------- Placement ----------

interface GrassCandidate {
  x: number;
  y: number;
  z: number;
  type: 0 | 1 | 2;
  scale: number;
  yaw: number;
  tiltX: number;
  tiltZ: number;
  tint: [number, number, number];
}

interface ActiveGrass {
  c: GrassCandidate;
  d2: number;
}

interface TypeMesh {
  mesh: THREE.InstancedMesh;
  capacity: number;
}

export interface GrassStats {
  candidates: number;
  visible: number;
}

export class GrassSystem {
  quality: QualitySettings;
  readonly group = new THREE.Group();
  stats: GrassStats = { candidates: 0, visible: 0 };

  private readonly material: THREE.MeshBasicMaterial;
  private readonly candidates: GrassCandidate[] = [];
  private readonly typeMeshes: TypeMesh[] = [];
  private readonly lastCam = new THREE.Vector3(1e9, 0, 1e9);
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private active: ActiveGrass[] = [];
  private needsRebuild = true;

  constructor(quality: QualitySettings, timeUniform: { value: number }, exclusions: Exclusion[]) {
    this.quality = quality;
    this.group.name = 'grass';
    this.material = createGrassMaterial(timeUniform);

    this.generateCandidates(exclusions);

    const counts = [0, 0, 0];
    for (const c of this.candidates) counts[c.type]++;
    for (let t = 0; t < 3; t++) {
      const geo = new THREE.BufferGeometry();
      const pos: number[] = [];
      const col: number[] = [];
      const push = (x: number, y: number, z: number, r: number, g: number, b: number) => {
        pos.push(x, y, z);
        col.push(r, g, b);
      };
      // Simple blade: two triangles forming a quad
      push(-0.05, 0, 0, 0.3, 0.5, 0.2);
      push(0.05, 0, 0, 0.3, 0.5, 0.2);
      push(0, 1, 0, 0.5, 0.7, 0.3);
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const mesh = new THREE.InstancedMesh(geo, this.material, Math.max(1, counts[t]));
      mesh.name = `grass-${t}`;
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
    const rng = mulberry32(0x9e3779b9);
    const typeRanges: [number, number][] = [[0, 0.5], [0.5, 0.8], [0.8, 1.0]];
    for (let i = 0; i < 4000; i++) {
      const x = -315 + rng() * 630;
      const z = -315 + rng() * 630;
      const h = heightAt(x, z);
      if (h < 1.8 || h > 30) continue;
      const g = gradientAt(x, z, 1.5);
      if (Math.hypot(g.x, g.z) > 0.7) continue;
      if (isExcluded(exclusions, x, z, 0.05)) continue;
      const type = (rng() < 0.5 ? 0 : rng() < 0.8 ? 1 : 2) as 0 | 1 | 2;
      const scale = 0.7 + rng() * 0.6;
      const b = 0.85 + rng() * 0.3;
      this.candidates.push({
        x,
        y: h - 0.02,
        z,
        type,
        scale,
        yaw: rng() * Math.PI * 2,
        tiltX: (rng() - 0.5) * 0.3,
        tiltZ: (rng() - 0.5) * 0.3,
        tint: [b * (0.95 + rng() * 0.1), b, b * (0.9 + rng() * 0.15)],
      });
    }
  }

  setQuality(q: QualitySettings): void {
    this.quality = q;
    this.needsRebuild = true;
  }

  private rebuild(cameraPos: THREE.Vector3): void {
    const q = this.quality;
    const radius = q.grassRadius;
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

    const counts = [0, 0, 0];
    let total = 0;
    const dummy = this.dummy;
    const budget = q.grassBudget;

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

    for (let t = 0; t < 3; t++) {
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
