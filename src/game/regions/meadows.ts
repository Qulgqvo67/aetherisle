import type { RegionSpec } from './types';

// Home region around the start meadow and Meadowgate. Warm, open and flowery.
export const meadows: RegionSpec = {
  id: 'meadows',
  name: 'Verdant Meadows',
  centre: [80, 106],
  radius: 215,
  terrain: {
    lift: 0,
    roughness: 0,
    tint: [1.05, 1.04, 0.93],
    rockBias: 0,
    note: 'Rolling bright meadow with the quiet start hollow.',
  },
  grass: {
    density: 1.08,
    height: 1.04,
    tint: [1.06, 1.03, 0.88],
  },
  trees: {
    density: 0.88,
    pineBias: 0,
    tint: [1.04, 1.04, 0.9],
  },
  flowers: {
    density: 1.15,
    mix: { poppy: 0.3, daisy: 0.34, blue: 0.2, purple: 0.16 },
  },
  fog: {
    color: '#c8d6f2',
    density: 0.0021,
  },
  light: {
    sun: '#ffe7b4',
    sunIntensity: 2.5,
    hemiSky: '#bedfff',
    hemiGround: '#8fb070',
    hemiIntensity: 0.88,
    exposure: 1.02,
  },
  buildings: [{ village: 'meadowgate', name: 'Meadowgate' }],
  landmarks: [],
};
