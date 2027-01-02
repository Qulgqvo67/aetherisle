import type { RegionSpec } from './types';

// Western lowland region: Willowmere village by the southern river, soft green
// with misty mornings and an old ring of standing stones.
export const willowmere: RegionSpec = {
  id: 'willowmere',
  name: 'Willowmere Lowlands',
  centre: [-380, 140],
  radius: 250,
  terrain: {
    lift: 0,
    roughness: 0,
    tint: [0.95, 1.03, 0.97],
    rockBias: 0,
    note: 'Soft green lowland beside the wide southern river.',
  },
  grass: {
    density: 1.08,
    height: 1.06,
    tint: [0.94, 1.04, 0.93],
  },
  trees: {
    density: 1.16,
    pineBias: 0.04,
    tint: [0.96, 1.03, 0.92],
  },
  flowers: {
    density: 1.0,
    mix: { poppy: 0.2, daisy: 0.36, blue: 0.2, purple: 0.24 },
  },
  fog: {
    color: '#c9d8f4',
    density: 0.0024,
  },
  light: {
    sun: '#ffe9bc',
    sunIntensity: 2.4,
    hemiSky: '#c0e0ff',
    hemiGround: '#8bad74',
    hemiIntensity: 0.9,
    exposure: 1.0,
  },
  buildings: [{ village: 'willowmere', name: 'Willowmere' }],
  landmarks: [
    { kind: 'stone-circle', id: 'willow-stones', x: -470, z: 205, count: 9, ringRadius: 9, stone: '#b9c0c6' },
  ],
};
