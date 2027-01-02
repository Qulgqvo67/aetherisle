// Graphics tiers, device detection and adaptive resolution.

export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualitySettings {
  level: QualityLevel;
  dprCap: number;
  antialias: boolean;
  bloom: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  shadowMapSize: number;
  shadowRange: number;
  grassBudget: number;
  grassRadius: number;
  grassNearRadius: number;
  grassMidRadius: number;
  grassDensityNear: number;
  grassDensityMid: number;
  grassDensityFar: number;
  grassCandidateRes: number;
  flowerBudget: number;
  flowerRadius: number;
  nearTreeDistance: number;
  farTreeDistance: number;
  /** Houses closer than this use the detailed part set. */
  houseNearDistance: number;
  /** Houses beyond this distance are not drawn. */
  houseFarDistance: number;
  fogDensityScale: number;
}

export const QUALITY: Record<QualityLevel, QualitySettings> = {
  low: {
    level: 'low',
    dprCap: 1.25,
    antialias: true,
    bloom: false,
    bloomStrength: 0,
    bloomRadius: 0.6,
    bloomThreshold: 0.85,
    shadowMapSize: 512,
    shadowRange: 20,
    grassBudget: 24000,
    grassRadius: 120,
    grassNearRadius: 10,
    grassMidRadius: 30,
    grassDensityNear: 7,
    grassDensityMid: 2.2,
    grassDensityFar: 0.18,
    grassCandidateRes: 72,
    flowerBudget: 700,
    flowerRadius: 25,
    nearTreeDistance: 30,
    farTreeDistance: 160,
    houseNearDistance: 36,
    houseFarDistance: 180,
    fogDensityScale: 1.08,
  },
  medium: {
    level: 'medium',
    dprCap: 1.6,
    antialias: false,
    bloom: true,
    bloomStrength: 0.2,
    bloomRadius: 0.5,
    bloomThreshold: 0.9,
    shadowMapSize: 1024,
    shadowRange: 32,
    grassBudget: 60000,
    grassRadius: 200,
    grassNearRadius: 12,
    grassMidRadius: 40,
    grassDensityNear: 9.5,
    grassDensityMid: 2.8,
    grassDensityFar: 0.24,
    grassCandidateRes: 84,
    flowerBudget: 1800,
    flowerRadius: 34,
    nearTreeDistance: 42,
    farTreeDistance: 210,
    houseNearDistance: 58,
    houseFarDistance: 280,
    fogDensityScale: 1.02,
  },
  high: {
    level: 'high',
    antialias: false,
    dprCap: 2,
    bloom: true,
    bloomStrength: 0.26,
    bloomRadius: 0.55,
    bloomThreshold: 0.88,
    shadowMapSize: 1536,
    shadowRange: 50,
    grassBudget: 140000,
    grassRadius: 300,
    grassNearRadius: 18,
    grassMidRadius: 54,
    grassDensityNear: 12,
    grassDensityMid: 3.2,
    grassDensityFar: 0.32,
    grassCandidateRes: 96,
    flowerBudget: 3200,
    flowerRadius: 44,
    nearTreeDistance: 60,
    farTreeDistance: 280,
    houseNearDistance: 90,
    houseFarDistance: 380,
    fogDensityScale: 1,
  },
};

const ORDER: QualityLevel[] = ['low', 'medium', 'high'];

export interface AutoQualityResult {
  level: QualityLevel;
  reason: string;
  touch: boolean;
}

export function detectQuality(): AutoQualityResult {
  const params = new URLSearchParams(window.location.search);
  const forced = params.get('quality');
  const touch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const mem = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 8;
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 8;
  if (forced && (ORDER as string[]).includes(forced)) {
    return { level: forced as QualityLevel, reason: 'link setting', touch };
  }
  if (touch) {
    if (mem >= 8 && cores >= 8) return { level: 'medium', reason: 'modern phone profile', touch };
    return { level: 'low', reason: 'phone profile', touch };
  }
  if (mem >= 8 && cores >= 8) return { level: 'high', reason: 'desktop profile', touch };
  return { level: 'medium', reason: 'balanced device profile', touch };
}

/** Smoothly lowers or raises render resolution so frame time stays in a comfortable band. */
export class AdaptiveResolution {
  scale = 1;
  private ema = 16.7;
  private timer = 0;
  private warmup = 2.2;
  min = 0.6;

  reset(initialScale = 1): void {
    this.scale = initialScale;
    this.ema = 16.7;
    this.timer = 0;
    this.warmup = 2.2;
  }

  update(dt: number): boolean {
    // Ignore huge hitches from tab switches and asset warmup.
    const ms = Math.min(dt * 1000, 80);
    this.ema += (ms - this.ema) * 0.055;
    if (this.warmup > 0) {
      this.warmup -= dt;
      return false;
    }
    this.timer += dt;
    if (this.timer < 1.35) return false;
    this.timer = 0;
    const before = this.scale;
    if (this.ema > 23.5 && this.scale > this.min) {
      this.scale = Math.max(this.min, this.scale - 0.08);
    } else if (this.ema < 17.2 && this.scale < 1) {
      this.scale = Math.min(1, this.scale + 0.05);
    }
    return this.scale !== before;
  }
}

/**
 * Auto tier governor. Watches frame time while the player walks and steps the
 * tier down (high -> medium -> low) when the frame rate stays low. It never
 * steps up, so a tier change happens at most twice and never loops.
 */
export class AutoGovernor {
  private ema = 16.7;
  private slowFor = 0;
  private cooldown = 3.5;
  private warmup = 3;

  reset(): void {
    this.ema = 16.7;
    this.slowFor = 0;
    this.cooldown = 3.5;
    this.warmup = 3;
  }

  /** Returns the next lower tier when the frame rate has been low for a while, else null. */
  update(dt: number, level: QualityLevel, moving: boolean): QualityLevel | null {
    const ms = Math.min(dt * 1000, 80);
    this.ema += (ms - this.ema) * 0.06;
    if (this.warmup > 0) {
      this.warmup -= dt;
      return null;
    }
    if (this.cooldown > 0) {
      this.cooldown -= dt;
      return null;
    }
    // Only judge while the player is moving, so a still camera does not change the tier.
    if (!moving) {
      this.slowFor = Math.max(0, this.slowFor - dt * 0.5);
      return null;
    }
    if (this.ema > 27) this.slowFor += dt;
    else this.slowFor = Math.max(0, this.slowFor - dt);
    if (this.slowFor < 2.6) return null;
    this.slowFor = 0;
    this.cooldown = 6;
    this.warmup = 1.5;
    if (level === 'high') return 'medium';
    if (level === 'medium') return 'low';
    return null;
  }
}
