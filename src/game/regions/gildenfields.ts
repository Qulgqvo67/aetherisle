import type { RegionSpec } from './types';

// Golden farmland town on the open west land between Willowmere and the south.
// Late-summer gold and amber grass, soft light, wheat fields, an orchard, a
// windmill, barns, a mill pond and a small chapel on the town square.
export const gildenfields: RegionSpec = {
  id: 'gildenfields',
  name: 'Gildenfields',
  centre: [-290, 210],
  radius: 140,
  terrain: {
    lift: 3,
    roughness: 1.4,
    tint: [1.68, 1.1, 0.52],
    rockBias: 0.02,
    note: 'Golden open farmland with soft rolling ground below Willowmere.',
  },
  grass: {
    density: 1.05,
    height: 1.02,
    tint: [2.4, 1.02, 0.32],
  },
  trees: {
    density: 0.95,
    pineBias: 0.02,
    tint: [1.5, 1.05, 0.6],
  },
  flowers: {
    density: 0.95,
    mix: { poppy: 0.34, daisy: 0.4, blue: 0.1, purple: 0.16 },
  },
  fog: {
    color: '#edd2a0',
    density: 0.0022,
  },
  light: {
    sun: '#ffdf9e',
    sunIntensity: 2.5,
    hemiSky: '#d9e6f2',
    hemiGround: '#c7a54f',
    hemiIntensity: 1.0,
    exposure: 1.06,
  },
  buildings: [{ village: 'gildenfields', name: 'Gildenfields' }],
  landmarks: [
    { kind: 'windmill', id: 'gilden-windmill', x: -346, z: 242, facing: Math.PI / 2 },
    { kind: 'watermill', id: 'gilden-mill', x: -308, z: 256, radius: 6.5, facing: -Math.PI / 2 },
    { kind: 'chapel', id: 'gilden-chapel', x: -290, z: 249, facing: Math.PI },
    { kind: 'barn', id: 'gilden-barn-east', x: -250, z: 192, facing: -0.66 },
    { kind: 'barn', id: 'gilden-barn-north', x: -270, z: 166, facing: -0.43 },
    { kind: 'orchard', id: 'gilden-orchard', x: -248, z: 232, cols: 4, rows: 3, spacing: 4.4, facing: 0.2 },
    { kind: 'wheatfield', id: 'gilden-field-west', x: -356, z: 220, width: 32, depth: 18, facing: 0.25 },
    { kind: 'wheatfield', id: 'gilden-field-east', x: -230, z: 196, width: 26, depth: 14, facing: -0.2 },
  ],
};
