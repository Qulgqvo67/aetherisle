import type { RegionSpec } from './types';

// Southern river port city. Warm, sunlit and a little sandy: red and cream
// flags, a clock-tower mayor's hall, a stone quay with wooden docks and boats,
// and a busy market square.
export const southwark: RegionSpec = {
  id: 'southwark',
  name: 'Southwark',
  centre: [210, 360],
  radius: 150,
  terrain: {
    lift: 0,
    roughness: 0,
    tint: [1.17, 1.04, 0.85],
    rockBias: 0.04,
    note: 'Sandy river port on the wide southern river, warm and sunlit.',
  },
  grass: {
    density: 0.9,
    height: 0.9,
    tint: [1.3, 1.06, 0.7],
  },
  trees: {
    density: 0.72,
    pineBias: 0.03,
    tint: [1.08, 1.02, 0.85],
  },
  flowers: {
    density: 0.7,
    mix: { poppy: 0.34, daisy: 0.36, blue: 0.1, purple: 0.2 },
  },
  fog: {
    color: '#efdcc0',
    density: 0.0019,
  },
  light: {
    sun: '#ffe4b0',
    sunIntensity: 2.75,
    hemiSky: '#cfe6ff',
    hemiGround: '#c9a97a',
    hemiIntensity: 0.95,
    exposure: 1.08,
  },
  buildings: [{ village: 'southwark', name: 'Southwark' }],
  landmarks: [
    { kind: 'clock-hall', id: 'mayor-hall', x: 210, z: 419, facing: Math.PI },
    { kind: 'harbour', id: 'south-quay', x: 248, z: 307, width: 66 },
  ],
};
