import type { RegionSpec } from './types';

// Northern ridge region: the grey stone castle, Ridgefoot village and open
// foothills with pines on the higher ground.
export const ridgefoot: RegionSpec = {
  id: 'ridgefoot',
  name: 'Ridgefoot Foothills',
  centre: [10, -260],
  radius: 280,
  terrain: {
    lift: 0,
    roughness: 0,
    tint: [0.98, 1.0, 1.04],
    rockBias: 0.22,
    note: 'Long rocky ridge, castle crest and rolling foothills.',
  },
  grass: {
    density: 0.95,
    height: 0.96,
    tint: [0.98, 1.0, 0.98],
  },
  trees: {
    density: 1.02,
    pineBias: 0.28,
    tint: [0.97, 1.0, 0.98],
  },
  flowers: {
    density: 0.92,
    mix: { poppy: 0.16, daisy: 0.2, blue: 0.34, purple: 0.3 },
  },
  fog: {
    color: '#c4d3f0',
    density: 0.0021,
  },
  light: {
    sun: '#ffe4ae',
    sunIntensity: 2.45,
    hemiSky: '#b4d9ff',
    hemiGround: '#84a56c',
    hemiIntensity: 0.84,
    exposure: 1.0,
  },
  buildings: [{ village: 'ridgefoot', name: 'Ridgefoot' }],
  landmarks: [
    { kind: 'castle', id: 'ridge-castle', x: 26, z: -138 },
    { kind: 'banner-tower', id: 'east-banner', x: 150, z: -112 },
  ],
};
