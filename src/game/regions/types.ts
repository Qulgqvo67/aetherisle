// Data-driven region and landmark description. Each region file exports one
// RegionSpec; the world reads these specs for terrain lift, colours, density,
// flowers, fog, light, settlements and landmarks.

export type FlowerKind = 'poppy' | 'daisy' | 'blue' | 'purple';
export type RGB = [number, number, number];
export type LandmarkKind =
  | 'castle'
  | 'banner-tower'
  | 'stone-circle'
  | 'watchtower'
  | 'clock-hall'
  | 'harbour'
  | 'windmill'
  | 'chapel'
  | 'barn'
  | 'orchard'
  | 'wheatfield'
  | 'watermill'
  | 'keep'
  | 'frozen-pond';

export interface LandmarkSpec {
  kind: LandmarkKind;
  id: string;
  x: number;
  z: number;
  /** Watchtower shaft radius (m). */
  radius?: number;
  /** Watchtower shaft height (m). */
  height?: number;
  /** Stone circle: number of standing stones and their ring radius (m). */
  count?: number;
  ringRadius?: number;
  /** Stone tint override. */
  stone?: string;
  /** Use the darker stone material (banner tower). */
  stoneDark?: boolean;
  /** Flag colour for towers. */
  flag?: string;
  /** Second flag colour (for example a cream counter-flag). */
  accent?: string;
  /** Hanging banner colour. */
  banner?: string;
  /** Banner facing (radians); defaults to facing the start meadow. */
  bannerFacing?: number;
  /** Yaw of the whole landmark in radians (local +Z is the front). */
  facing?: number;
  /** Width along local X (harbour quay, wheat field, hall). */
  width?: number;
  /** Depth along local Z (wheat field). */
  depth?: number;
  /** Orchard grid: columns along X, rows along Z and metre spacing. */
  cols?: number;
  rows?: number;
  spacing?: number;
}

export interface SettlementSpec {
  /** Matches a village id in layout.ts. */
  village: string;
  name: string;
}

export interface RegionSpec {
  id: string;
  name: string;
  /** World centre and radius of the region. */
  centre: readonly [number, number];
  radius: number;
  terrain: {
    /** Metres of extra elevation lifted smoothly inside the region. */
    lift: number;
    /** Metres of ridged roughness added on top of the lift. */
    roughness: number;
    /** Multiplier tint for the ground colours. */
    tint: RGB;
    /** Extra rock on top of the normal slope/high rules (0..1). */
    rockBias: number;
    note: string;
  };
  grass: {
    density: number;
    height: number;
    tint: RGB;
  };
  trees: {
    density: number;
    pineBias: number;
    tint: RGB;
  };
  flowers: {
    density: number;
    mix: Record<FlowerKind, number>;
  };
  fog: {
    color: string;
    density: number;
  };
  light: {
    sun: string;
    sunIntensity: number;
    hemiSky: string;
    hemiGround: string;
    hemiIntensity: number;
    exposure: number;
  };
  /** Snow cover on the ground and roofs (0..1) and light snow flurries. */
  snow?: number;
  buildings: SettlementSpec[];
  landmarks: LandmarkSpec[];
}
