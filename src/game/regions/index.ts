import type { FlowerKind, RegionSpec, RGB } from './types';
import { meadows } from './meadows';
import { ridgefoot } from './ridgefoot';
import { willowmere } from './willowmere';
import { highland } from './highland';
import { southwark } from './southwark';
import { gildenfields } from './gildenfields';
import { northcrest } from './northcrest';

export type { RegionSpec } from './types';

/** All regions in the world. Add a new file and list it here to grow the map. */
export const REGIONS: RegionSpec[] = [meadows, ridgefoot, willowmere, highland, southwark, gildenfields, northcrest];

export const FLOWER_KINDS: FlowerKind[] = ['poppy', 'daisy', 'blue', 'purple'];

interface RegionFields {
  grassDensity: number;
  grassHeight: number;
  grassTint: RGB;
  treeDensity: number;
  pineBias: number;
  treeTint: RGB;
  flowerDensity: number;
  flowerMix: number[];
  terrainTint: RGB;
  rockBias: number;
  snow: number;
}

export interface RegionBlend extends RegionFields {
  /** Normalised weight per region (same order as REGIONS). */
  w: number[];
}

const blend: RegionBlend = {
  w: REGIONS.map(() => 0),
  grassDensity: 1,
  grassHeight: 1,
  grassTint: [1, 1, 1],
  treeDensity: 1,
  pineBias: 0,
  treeTint: [1, 1, 1],
  flowerDensity: 1,
  flowerMix: [0.25, 0.25, 0.25, 0.25],
  terrainTint: [1, 1, 1],
  rockBias: 0,
  snow: 0,
};

/**
 * Smooth weight of each region at a world point: 1 at the centre, 0 at the rim.
 * The quartic falloff keeps a region's style strong in its own town while
 * still blending softly across the shared land between neighbouring regions.
 */
function weightsAt(x: number, z: number, out: number[]): number {
  let sum = 0;
  for (let i = 0; i < REGIONS.length; i++) {
    const r = REGIONS[i];
    const dx = x - r.centre[0];
    const dz = z - r.centre[1];
    const d = Math.hypot(dx, dz);
    const t = 1 - Math.min(1, Math.max(0, d / r.radius));
    const w = t * t * t * t;
    out[i] = w;
    sum += w;
  }
  if (sum < 1e-4) {
    // Outside every core: snap to the nearest region so the world always has a style.
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < REGIONS.length; i++) {
      const r = REGIONS[i];
      const d = Math.hypot(x - r.centre[0], z - r.centre[1]) / r.radius;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    for (let i = 0; i < REGIONS.length; i++) out[i] = i === best ? 1 : 0;
    sum = 1;
  }
  return sum;
}

/**
 * Blended region style at a world point. Returns a shared object: read the
 * fields before calling again.
 */
export function regionBlendAt(x: number, z: number): RegionBlend {
  const w = blend.w;
  const sum = weightsAt(x, z, w);
  let gD = 0, gH = 0, gR = 0, gG = 0, gB = 0;
  let tD = 0, pB = 0, tR = 0, tG = 0, tB = 0;
  let fD = 0;
  const fMix = blend.flowerMix;
  for (let k = 0; k < 4; k++) fMix[k] = 0;
  let teR = 0, teG = 0, teB = 0, rB = 0, sn = 0;
  for (let i = 0; i < REGIONS.length; i++) {
    const wk = w[i] / sum;
    w[i] = wk;
    const r = REGIONS[i];
    gD += r.grass.density * wk;
    gH += r.grass.height * wk;
    gR += r.grass.tint[0] * wk;
    gG += r.grass.tint[1] * wk;
    gB += r.grass.tint[2] * wk;
    tD += r.trees.density * wk;
    pB += r.trees.pineBias * wk;
    tR += r.trees.tint[0] * wk;
    tG += r.trees.tint[1] * wk;
    tB += r.trees.tint[2] * wk;
    fD += r.flowers.density * wk;
    for (let k = 0; k < 4; k++) fMix[k] += (r.flowers.mix[FLOWER_KINDS[k]] ?? 0) * wk;
    teR += r.terrain.tint[0] * wk;
    teG += r.terrain.tint[1] * wk;
    teB += r.terrain.tint[2] * wk;
    rB += r.terrain.rockBias * wk;
    sn += (r.snow ?? 0) * wk;
  }
  blend.grassDensity = gD;
  blend.grassHeight = gH;
  blend.grassTint[0] = gR;
  blend.grassTint[1] = gG;
  blend.grassTint[2] = gB;
  blend.treeDensity = tD;
  blend.pineBias = pB;
  blend.treeTint[0] = tR;
  blend.treeTint[1] = tG;
  blend.treeTint[2] = tB;
  blend.flowerDensity = fD;
  blend.terrainTint[0] = teR;
  blend.terrainTint[1] = teG;
  blend.terrainTint[2] = teB;
  blend.rockBias = rB;
  blend.snow = sn;
  return blend;
}

/** The region with the strongest claim on a point (for labels and loading). */
export function regionAt(x: number, z: number): RegionSpec {
  let best = REGIONS[0];
  let bestScore = -Infinity;
  for (const r of REGIONS) {
    const d = Math.hypot(x - r.centre[0], z - r.centre[1]);
    const score = 1 - d / r.radius;
    if (score > bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return best;
}
