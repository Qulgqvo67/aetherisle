import type { RegionSpec } from './types';

// Snow-dusted mountain town on the far northern heights beyond Ridgefoot.
// Dark pines, grey snowy stone, steep snow roofs, a stone gatehouse keep, a
// lookout tower and a frozen mountain pond under cool pale light.
export const northcrest: RegionSpec = {
  id: 'northcrest',
  name: 'Northcrest',
  centre: [20, -505],
  radius: 140,
  terrain: {
    lift: 6,
    roughness: 2.0,
    tint: [0.86, 0.93, 1.04],
    rockBias: 0.5,
    note: 'High snow-dusted mountain shelf above Ridgefoot with grey rock and pines.',
  },
  grass: {
    density: 0.5,
    height: 0.56,
    tint: [0.76, 0.95, 1.12],
  },
  trees: {
    density: 1.0,
    pineBias: 0.95,
    tint: [0.8, 0.9, 1.0],
  },
  flowers: {
    density: 0.35,
    mix: { poppy: 0.02, daisy: 0.2, blue: 0.4, purple: 0.38 },
  },
  fog: {
    color: '#d6e2f2',
    density: 0.003,
  },
  light: {
    sun: '#e8f0ff',
    sunIntensity: 2.05,
    hemiSky: '#c6dcf6',
    hemiGround: '#a8b6c8',
    hemiIntensity: 1.0,
    exposure: 0.97,
  },
  snow: 0.95,
  buildings: [{ village: 'northcrest', name: 'Northcrest' }],
  landmarks: [
    { kind: 'keep', id: 'north-keep', x: -24, z: -506, facing: Math.PI / 2, stone: '#aeb9c4', flag: '#3f6fb5' },
    {
      kind: 'watchtower',
      id: 'crest-lookout',
      x: 50,
      z: -532,
      radius: 3.0,
      height: 24,
      stone: '#a6b2c0',
      flag: '#3f6fb5',
    },
    { kind: 'frozen-pond', id: 'crest-pond', x: 52, z: -480, radius: 8.5 },
  ],
};
