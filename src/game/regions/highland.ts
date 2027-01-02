import type { RegionSpec } from './types';

// Second region: a cool highland plateau in the north-east. Blue-grey stone,
// dense pines, heather flowers, cold mist and the hamlet of Frosthollow.
export const highland: RegionSpec = {
  id: 'highland',
  name: 'Frostpine Highlands',
  centre: [430, -350],
  radius: 250,
  terrain: {
    lift: 24,
    roughness: 7,
    tint: [0.86, 0.93, 1.02],
    rockBias: 0.45,
    note: 'High cool plateau with blue-grey rock and pine forest.',
  },
  grass: {
    density: 0.82,
    height: 0.84,
    tint: [0.8, 0.94, 1.06],
  },
  trees: {
    density: 0.85,
    pineBias: 0.92,
    tint: [0.88, 0.96, 1.02],
  },
  flowers: {
    density: 0.62,
    mix: { poppy: 0.04, daisy: 0.1, blue: 0.42, purple: 0.44 },
  },
  fog: {
    color: '#c2d2ee',
    density: 0.0026,
  },
  light: {
    sun: '#fff0d4',
    sunIntensity: 2.25,
    hemiSky: '#a9cdff',
    hemiGround: '#7d98a0',
    hemiIntensity: 0.9,
    exposure: 0.98,
  },
  buildings: [{ village: 'frosthollow', name: 'Frosthollow' }],
  landmarks: [
    { kind: 'stone-circle', id: 'skyring', x: 472, z: -318, count: 12, ringRadius: 11, stone: '#9fb0c4' },
    {
      kind: 'watchtower',
      id: 'frostspire',
      x: 392,
      z: -398,
      radius: 3.0,
      height: 22,
      stone: '#93a1b2',
      flag: '#3f7fe0',
    },
  ],
};
