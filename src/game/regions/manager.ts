import * as THREE from 'three';
import { REGIONS, regionBlendAt } from './index';
import type { RegionSpec } from './types';
import type { LandmarkSystem } from '../landmarks';
import type { Exclusion } from '../grass';

export interface RegionAtmosphereRefs {
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  renderer: THREE.WebGLRenderer;
  water: { setAtmosphere(color: THREE.Color, density: number): void };
  sky?: { material: THREE.ShaderMaterial };
}

interface ParsedAtmosphere {
  fog: THREE.Color;
  density: number;
  sun: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  exposure: number;
}

/** Load a region's landmark group when the player is this close to its rim. */
const LOAD_PAD = 130;
/** Unload it again when the player is this far beyond the rim (hysteresis). */
const UNLOAD_PAD = 240;

/**
 * Streams regions in and out by distance and blends their atmosphere.
 * The region with the strongest weight is the active one; neighbours within
 * range load their landmark groups, and anything farther away is removed from
 * the scene. Fog colour and density, sun and sky light, exposure, water haze
 * and the sky horizon all follow the active mix.
 */
export class RegionManager {
  readonly loadedIds: string[] = [];
  active: RegionSpec = REGIONS[0];
  fogScale = 1;
  /** Blended snow cover and flurry strength (0..1) for the active area. */
  snow = 0;

  private readonly groups = new Map<string, THREE.Group>();
  private readonly parsed: ParsedAtmosphere[];
  private readonly refs: RegionAtmosphereRefs;
  private readonly landmarks: LandmarkSystem;
  private readonly fogColor = new THREE.Color();
  private readonly hemiSky = new THREE.Color();
  private readonly hemiGround = new THREE.Color();

  constructor(landmarks: LandmarkSystem, refs: RegionAtmosphereRefs) {
    this.landmarks = landmarks;
    this.refs = refs;
    this.parsed = REGIONS.map((r) => ({
      fog: new THREE.Color(r.fog.color),
      density: r.fog.density,
      sun: new THREE.Color(r.light.sun),
      sunIntensity: r.light.sunIntensity,
      hemiSky: new THREE.Color(r.light.hemiSky),
      hemiGround: new THREE.Color(r.light.hemiGround),
      hemiIntensity: r.light.hemiIntensity,
      exposure: r.light.exposure,
    }));
  }

  /** Keep trees, flowers, grass, boulders and houses clear of landmark sites before those systems generate. */
  reserveSites(exclusions: Exclusion[]): void {
    for (const r of REGIONS) {
      for (const lm of r.landmarks) {
        const add = (x: number, z: number, rad: number): void => {
          exclusions.push({ x, z, r: rad, hard: true });
        };
        if (lm.kind === 'castle') {
          add(lm.x, lm.z, 6.5);
          const ox = lm.x - 6;
          const oz = lm.z + 130;
          for (const [px, pz] of [[-10, -137], [22, -137], [-10, -121], [22, -121]]) {
            add(px + ox, pz + oz, 3.8);
          }
        } else if (lm.kind === 'banner-tower') {
          add(lm.x, lm.z, 4.4);
        } else if (lm.kind === 'watchtower') {
          add(lm.x, lm.z, (lm.radius ?? 2.8) * 2.8);
        } else if (lm.kind === 'stone-circle') {
          add(lm.x, lm.z, (lm.ringRadius ?? 9) + 3.4);
        } else if (lm.kind === 'clock-hall') {
          add(lm.x, lm.z, 10.5);
        } else if (lm.kind === 'harbour') {
          const w = lm.width ?? 60;
          for (let dx = -w / 2 + 6; dx <= w / 2 - 6; dx += 10) add(lm.x + dx, lm.z, 8.5);
        } else if (lm.kind === 'windmill') {
          add(lm.x, lm.z, 5.6);
        } else if (lm.kind === 'chapel') {
          add(lm.x, lm.z, 7.2);
        } else if (lm.kind === 'barn') {
          add(lm.x, lm.z, 9.2);
        } else if (lm.kind === 'orchard') {
          const n = Math.max(lm.cols ?? 4, lm.rows ?? 3) * (lm.spacing ?? 4.2) * 0.5 + 2.2;
          add(lm.x, lm.z, n);
        } else if (lm.kind === 'wheatfield') {
          const n = Math.max(lm.width ?? 26, lm.depth ?? 14) * 0.5 + 1.6;
          add(lm.x, lm.z, n);
        } else if (lm.kind === 'watermill') {
          const n = (lm.radius ?? 6.5) + 5.6;
          add(lm.x, lm.z, n);
        } else if (lm.kind === 'keep') {
          add(lm.x, lm.z, 12);
        } else if (lm.kind === 'frozen-pond') {
          add(lm.x, lm.z, (lm.radius ?? 8.5) + 1.8);
        }
      }
    }
  }

  private load(index: number): void {
    const r = REGIONS[index];
    if (this.groups.has(r.id)) return;
    const group = this.landmarks.buildRegion(r);
    group.visible = true;
    this.refs.scene.add(group);
    this.groups.set(r.id, group);
    this.loadedIds.push(r.id);
  }

  private unload(index: number): void {
    const r = REGIONS[index];
    const g = this.groups.get(r.id);
    if (!g) return;
    this.refs.scene.remove(g);
    this.groups.delete(r.id);
    const at = this.loadedIds.indexOf(r.id);
    if (at >= 0) this.loadedIds.splice(at, 1);
  }

  update(x: number, z: number): void {
    const blend = regionBlendAt(x, z);
    const w = blend.w;

    // Active region: strongest weight.
    let ai = 0;
    for (let i = 1; i < REGIONS.length; i++) if (w[i] > w[ai]) ai = i;
    this.active = REGIONS[ai];

    // Blend atmosphere values.
    let fr = 0, fg = 0, fb = 0, dens = 0;
    let sr = 0, sg = 0, sb = 0, sunI = 0;
    let hr = 0, hg = 0, hb = 0, gr = 0, gg = 0, gb = 0, hemiI = 0, exp = 0, snow = 0;
    for (let i = 0; i < REGIONS.length; i++) {
      const k = w[i];
      if (k <= 0) continue;
      const a = this.parsed[i];
      fr += a.fog.r * k; fg += a.fog.g * k; fb += a.fog.b * k;
      dens += a.density * k;
      sr += a.sun.r * k; sg += a.sun.g * k; sb += a.sun.b * k;
      sunI += a.sunIntensity * k;
      hr += a.hemiSky.r * k; hg += a.hemiSky.g * k; hb += a.hemiSky.b * k;
      gr += a.hemiGround.r * k; gg += a.hemiGround.g * k; gb += a.hemiGround.b * k;
      hemiI += a.hemiIntensity * k;
      exp += a.exposure * k;
      snow += (REGIONS[i].snow ?? 0) * k;
    }
    this.snow = snow;

    const { scene, sun, hemi, renderer, water, sky } = this.refs;
    const density = dens * this.fogScale;
    this.fogColor.setRGB(fr, fg, fb);
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(this.fogColor);
      scene.fog.density = density;
    }
    if (scene.background instanceof THREE.Color) scene.background.copy(this.fogColor);
    if (sky) sky.material.uniforms.uHorizon.value.copy(this.fogColor);
    sun.color.setRGB(sr, sg, sb);
    sun.intensity = sunI;
    this.hemiSky.setRGB(hr, hg, hb);
    this.hemiGround.setRGB(gr, gg, gb);
    hemi.color.copy(this.hemiSky);
    hemi.groundColor.copy(this.hemiGround);
    hemi.intensity = hemiI;
    renderer.toneMappingExposure = exp;
    water.setAtmosphere(this.fogColor, density);

    // Distance loading with hysteresis.
    for (let i = 0; i < REGIONS.length; i++) {
      const r = REGIONS[i];
      const d = Math.hypot(x - r.centre[0], z - r.centre[1]);
      const loaded = this.groups.has(r.id);
      if (loaded) {
        if (d > r.radius + UNLOAD_PAD) this.unload(i);
      } else if (d < r.radius + LOAD_PAD || w[i] > 0.01) {
        this.load(i);
      }
    }
  }

  getSummary(): { activeId: string; active: string; loaded: string[]; regions: number; snow: number } {
    return {
      activeId: this.active.id,
      active: this.active.name,
      loaded: [...this.loadedIds],
      regions: REGIONS.length,
      snow: Number(this.snow.toFixed(2)),
    };
  }
}
