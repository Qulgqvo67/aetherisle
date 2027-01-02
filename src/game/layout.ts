// World layout: settlements, roads, stream, river and bridges.
// Pure data and curve helpers, so terrain, collisions, houses, regions and props all read the same plan.
// World scale: the island is 1536 m across; the four settlements sit in separate regions.

export interface VillageDef {
  id: string;
  name: string;
  x: number;
  z: number;
  radius: number;
  target: number;
  accent: string;
}

export const VILLAGES: readonly VillageDef[] = [
  { id: 'meadowgate', name: 'Meadowgate', x: 106, z: 120, radius: 46, target: 34, accent: '#d6a23c' },
  { id: 'ridgefoot', name: 'Ridgefoot', x: 46, z: -400, radius: 46, target: 30, accent: '#b7653f' },
  { id: 'willowmere', name: 'Willowmere', x: -380, z: 140, radius: 48, target: 30, accent: '#4f8a8c' },
  { id: 'frosthollow', name: 'Frosthollow', x: 360, z: -330, radius: 30, target: 13, accent: '#6f8fb8' },
  { id: 'southwark', name: 'Southwark', x: 210, z: 360, radius: 70, target: 52, accent: '#b23a30' },
  { id: 'gildenfields', name: 'Gildenfields', x: -290, z: 210, radius: 46, target: 26, accent: '#c9972f' },
  { id: 'northcrest', name: 'Northcrest', x: 20, z: -505, radius: 38, target: 24, accent: '#8fb4d8' },
] as const;

export const SQUARE_RADIUS = 13.2;

export interface RoadDef {
  id: string;
  name: string;
  width: number;
  pts: ReadonlyArray<readonly [number, number]>;
  /** Main streets get a wider gutter edge; lanes are narrow. */
  kind: 'street' | 'lane' | 'country';
  /** Closed ring street: the curve wraps from the last point back to the first. */
  loop?: boolean;
}

export const ROADS: readonly RoadDef[] = [
  {
    id: 'meadow-lane',
    name: 'Meadow Lane',
    width: 5.2,
    kind: 'street',
    pts: [[35, 124], [43, 131], [55, 136], [69, 136], [82, 130], [94, 125], [106, 120]],
  },
  {
    id: 'north-road',
    name: 'North Road',
    width: 5.0,
    kind: 'country',
    pts: [
      [33, 135], [35, 126], [36, 113], [35, 101], [30, 88], [26, 74], [30, 57], [36, 38], [36, 20],
      [33, 4], [28, -14], [22, -38], [16, -66], [10, -96], [9, -128], [12, -160], [18, -195],
      [26, -235], [32, -275], [38, -315], [43, -355], [46, -392], [46, -400],
    ],
  },
  {
    id: 'fernway',
    name: 'Fernway',
    width: 4.8,
    kind: 'country',
    pts: [
      [35, 101], [24, 100], [10, 100], [-6, 98], [-24, 101], [-42, 108], [-58, 119], [-72, 130],
      [-92, 134], [-120, 132], [-160, 126], [-200, 124], [-240, 128], [-280, 134], [-320, 138],
      [-356, 140], [-380, 140],
    ],
  },
  {
    id: 'south-lane',
    name: 'South Lane',
    width: 5.0,
    kind: 'country',
    pts: [
      [106, 120], [102, 132], [96, 146], [86, 159], [70, 169], [50, 179], [36, 184], [28.9, 186.5],
      [20, 188], [10, 188], [-8, 188], [-28, 183], [-46, 177], [-62, 168], [-78, 160], [-96, 154],
      [-126, 152], [-166, 150], [-206, 148], [-246, 144], [-286, 142], [-326, 144], [-360, 142], [-380, 140],
    ],
  },
  {
    id: 'east-ridge-way',
    name: 'East Ridge Way',
    width: 5.0,
    kind: 'country',
    pts: [
      [106, 120], [118, 108], [132, 92], [150, 72], [165, 48], [178, 22], [190, -8], [204, -44],
      [220, -82], [238, -122], [256, -164], [276, -206], [296, -246], [318, -282], [340, -312],
      [360, -330],
    ],
  },
  {
    id: 'ridge-highland',
    name: 'Highland Road',
    width: 5.0,
    kind: 'country',
    pts: [
      [60, -400], [88, -398], [118, -390], [152, -382], [188, -376], [224, -368], [258, -356],
      [290, -346], [320, -340], [344, -334], [360, -330],
    ],
  },
  {
    id: 'ridge-lane',
    name: 'Castle Way',
    width: 4.0,
    kind: 'lane',
    pts: [
      [46, -392], [40, -364], [34, -332], [28, -298], [22, -262], [16, -226], [12, -192], [8, -162],
      [6, -142], [6, -136], [6, -131],
    ],
  },
  {
    id: 'ridge-ring',
    name: 'Crown Street',
    width: 4.2,
    kind: 'lane',
    loop: true,
    pts: [
      [74, -400], [71.4, -414.3], [64, -427], [52, -434.3], [40, -434.3], [28, -427],
      [20.6, -414.3], [18, -400], [20.6, -385.7], [28, -373], [40, -365.7], [52, -365.7],
      [64, -373], [71.4, -385.7],
    ],
  },
  {
    id: 'ridge-croft',
    name: 'Croft Lane',
    width: 3.8,
    kind: 'lane',
    pts: [[28, -400], [40, -398], [52, -400], [64, -402]],
  },
  {
    id: 'meadow-ring',
    name: 'Orchard Ring',
    width: 4.2,
    kind: 'lane',
    loop: true,
    pts: [
      [149, 120], [143.7, 141.75], [128, 158.1], [106, 163], [84.5, 157.2], [69.6, 141],
      [63, 120], [69.6, 99], [84.5, 82.8], [106, 77], [127.5, 82.8], [143.7, 98.25],
    ],
  },
  {
    id: 'meadow-back',
    name: 'Orchard Lane',
    width: 4.2,
    kind: 'lane',
    pts: [[88, 126], [84, 116], [86, 106], [94, 98], [104, 94], [115, 94], [122, 102]],
  },
  {
    id: 'meadow-row',
    name: 'Honeysuckle Row',
    width: 3.8,
    kind: 'lane',
    pts: [[114, 113], [123, 115], [131, 121], [137, 128], [141, 134], [143.7, 141.75]],
  },
  {
    id: 'meadow-gardens',
    name: 'Garden Lane',
    width: 4.0,
    kind: 'lane',
    pts: [[82, 130], [80, 138], [83, 145], [88, 148], [94, 148]],
  },
  {
    id: 'willow-ring',
    name: 'Willow Ring',
    width: 4.2,
    kind: 'lane',
    loop: true,
    pts: [
      [-351, 140], [-354.9, 154.5], [-365.5, 165.1], [-380, 169], [-394.5, 165.1],
      [-405.1, 154.5], [-409, 140], [-405.1, 125.5], [-394.5, 114.9], [-380, 111],
      [-365.5, 114.9], [-354.9, 125.5],
    ],
  },
  {
    id: 'willow-high',
    name: 'North Row',
    width: 4.0,
    kind: 'lane',
    pts: [[-400, 130], [-410, 122], [-422, 128], [-426, 141], [-414, 149]],
  },
  {
    id: 'willow-low',
    name: 'Mill Lane',
    width: 3.8,
    kind: 'lane',
    pts: [[-362, 148], [-352, 156], [-340, 160], [-330, 150]],
  },
  {
    id: 'frost-ring',
    name: 'Frost Ring',
    width: 3.8,
    kind: 'lane',
    loop: true,
    pts: [
      [377, -330], [374.7, -321.5], [368.5, -315.3], [360, -313], [351.5, -315.3],
      [345.3, -321.5], [343, -330], [345.3, -338.5], [351.5, -344.7], [360, -347],
      [368.5, -344.7], [374.7, -338.5],
    ],
  },
  {
    id: 'frost-lane',
    name: 'Hearth Lane',
    width: 3.8,
    kind: 'lane',
    pts: [[344, -334], [352, -336], [360, -336], [368, -334], [376, -331]],
  },
  {
    id: 'southwark-way',
    name: 'Southwark Way',
    width: 5.4,
    kind: 'street',
    pts: [
      [106, 120], [116, 136], [130, 156], [146, 180], [164, 208], [182, 238], [196, 262],
      [204, 278], [208, 288], [210, 297], [210, 303], [210, 312], [210, 326], [210, 340],
      [210, 352], [210, 360],
    ],
  },
  {
    id: 'southwark-ring',
    name: 'Quay Ring',
    width: 4.4,
    kind: 'street',
    loop: true,
    pts: [
      [238, 360], [233.8, 374], [224.2, 384], [210, 388], [195.8, 384], [186.2, 374],
      [182, 360], [186.2, 346], [195.8, 336], [210, 332], [224.2, 336], [233.8, 346],
    ],
  },
  {
    id: 'southwark-outer',
    name: 'Harbour Ring',
    width: 4.4,
    kind: 'street',
    loop: true,
    pts: [
      [256, 360], [249.8, 383], [233, 399.8], [210, 406], [187, 399.8], [170.2, 383],
      [164, 360], [170.2, 337], [187, 320.2], [210, 314], [233, 320.2], [249.8, 337],
    ],
  },
  {
    id: 'quay-street',
    name: 'Quay Street',
    width: 4.6,
    kind: 'street',
    pts: [[166, 324], [182, 320], [198, 319], [210, 319], [224, 319], [240, 320], [256, 324]],
  },
  {
    id: 'hall-close',
    name: 'Hall Close',
    width: 4.2,
    kind: 'lane',
    pts: [[210, 388], [210, 394], [210, 400], [210, 406], [210, 411]],
  },
  {
    id: 'river-road',
    name: 'River Road',
    width: 5.0,
    kind: 'country',
    pts: [
      [-290, 210], [-268, 218], [-242, 225], [-212, 232], [-178, 239], [-142, 246], [-104, 252],
      [-64, 257], [-22, 260], [18, 262], [58, 264], [96, 268], [130, 273], [160, 279],
      [182, 281], [198, 282], [207, 282], [210, 289], [210, 300],
    ],
  },
  {
    id: 'gilden-way',
    name: 'Gilden Way',
    width: 4.8,
    kind: 'country',
    pts: [
      [-380, 140], [-372, 158], [-354, 176], [-332, 192], [-308, 203], [-290, 210],
    ],
  },
  {
    id: 'gilden-ring',
    name: 'Millstone Ring',
    width: 4.2,
    kind: 'lane',
    loop: true,
    pts: [
      [-264, 210], [-271.6, 191.6], [-290, 184], [-308.4, 191.6], [-316, 210],
      [-308.4, 228.4], [-290, 236], [-271.6, 228.4],
    ],
  },
  {
    id: 'mill-lane',
    name: 'Windmill Lane',
    width: 3.8,
    kind: 'lane',
    pts: [[-308.4, 228.4], [-314, 236], [-322, 242], [-330, 242], [-338, 241]],
  },
  {
    id: 'crest-road',
    name: 'Crest Road',
    width: 4.8,
    kind: 'country',
    pts: [
      [46, -434], [42, -444], [36, -455], [29, -466], [24, -476], [20, -485], [20, -496], [20, -505],
    ],
  },
  {
    id: 'northcrest-ring',
    name: 'Snow Ring',
    width: 4.2,
    kind: 'lane',
    loop: true,
    pts: [
      [44, -505], [37, -522], [20, -529], [3, -522], [-4, -505],
      [3, -488], [20, -481], [37, -488],
    ],
  },
  {
    id: 'keep-close',
    name: 'Keep Close',
    width: 4.0,
    kind: 'lane',
    pts: [[-4, -505], [-8, -505], [-13, -506]],
  },
] as const;

export interface PathSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
  s: number;
}

export interface RoadGeometry {
  def: RoadDef;
  samples: PathSample[];
  length: number;
}

function catmull(pts: ReadonlyArray<readonly [number, number]>, perSeg = 20, closed = false): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const n = pts.length;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[closed ? (i + 1) % n : i + 1];
    const p3 = pts[closed ? (i + 2) % n : Math.min(n - 1, i + 2)];
    for (let j = 0; j < perSeg; j++) {
      const t = j / perSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const z = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, z]);
    }
  }
  out.push([pts[closed ? 0 : n - 1][0], pts[closed ? 0 : n - 1][1]]);
  return out;
}

/** Resample a smooth curve at roughly uniform arc-length spacing. Closed loops repeat the first sample at the end. */
export function samplePath(pts: ReadonlyArray<readonly [number, number]>, spacing: number, closed = false): { samples: PathSample[]; length: number } {
  const raw = catmull(pts, 24, closed);
  const cum: number[] = [0];
  for (let i = 1; i < raw.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
  }
  const total = cum[cum.length - 1];
  const steps = closed ? Math.max(2, Math.round(total / spacing)) : Math.max(1, Math.ceil(total / spacing));
  const count = steps + 1;
  const samples: PathSample[] = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const s = (k / steps) * total;
    while (seg < raw.length - 2 && cum[seg + 1] < s) seg++;
    const span = cum[seg + 1] - cum[seg] || 1;
    const f = Math.min(1, Math.max(0, (s - cum[seg]) / span));
    const x = raw[seg][0] + (raw[seg + 1][0] - raw[seg][0]) * f;
    const z = raw[seg][1] + (raw[seg + 1][1] - raw[seg][1]) * f;
    const dx = raw[seg + 1][0] - raw[seg][0];
    const dz = raw[seg + 1][1] - raw[seg][1];
    const l = Math.hypot(dx, dz) || 1;
    samples.push({ x, z, tx: dx / l, tz: dz / l, s });
  }
  return { samples, length: total };
}

export interface StreamDef {
  pts: ReadonlyArray<readonly [number, number]>;
  /** Half-width of the carved bed. */
  half: number;
  /** Width of the soft bank blend. */
  bank: number;
  /** Depth of the cut at the centre line. */
  depth: number;
  /** Half-width the walker is kept out of (unless on the bridge). */
  blockHalf: number;
}

export const STREAM: StreamDef = {
  pts: [
    [19, 148], [20, 156], [22, 166], [25, 176], [28, 184], [32, 190], [38, 197], [46, 206],
    [54, 217], [60, 229], [64, 242], [66, 256], [68, 270], [70, 284],
  ],
  half: 1.9,
  bank: 4.3,
  depth: 1.05,
  blockHalf: 2.05,
};

// Wide river across the south of the island, joining the stream south of Meadowgate.
export const RIVER: StreamDef = {
  pts: [
    [-620, 238], [-520, 248], [-420, 262], [-320, 274], [-220, 282], [-120, 286], [-30, 280],
    [30, 276], [90, 280], [150, 290], [220, 300], [300, 310], [390, 316], [480, 312],
    [560, 300], [630, 282],
  ],
  half: 4.5,
  bank: 7.8,
  depth: 1.55,
  blockHalf: 4.9,
};

export interface BridgeDef {
  x: number;
  z: number;
  length: number;
  width: number;
  rise: number;
  roadId: string;
}

export const BRIDGE: BridgeDef = { x: 28.9, z: 186.5, length: 9.4, width: 5.6, rise: 0.34, roadId: 'south-lane' };
// Wide river bridge at Southwark, linking the port city to River Road on the north bank.
export const RIVER_BRIDGE: BridgeDef = { x: 210, z: 299.5, length: 18.0, width: 7.0, rise: 0.5, roadId: 'southwark-way' };

export interface BridgeFrame {
  x: number;
  z: number;
  yaw: number;
  c: number;
  s: number;
  length: number;
  width: number;
  rise: number;
  /** World direction of the bridge long axis (+local X) and its cross axis (+local Z). */
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

let roadCache: RoadGeometry[] | null = null;

export function getRoads(): RoadGeometry[] {
  if (!roadCache) {
    roadCache = ROADS.map((def) => {
      const { samples, length } = samplePath(def.pts, 2.4, def.loop === true);
      return { def, samples, length };
    });
  }
  return roadCache;
}

let bridgeFrameCache: BridgeFrame | null = null;

/** Bridge long axis follows South Lane at its closest sample. */
export function getBridgeFrame(): BridgeFrame {
  if (bridgeFrameCache) return bridgeFrameCache;
  const road = getRoads().find((r) => r.def.id === BRIDGE.roadId) ?? getRoads()[3];
  let best = road.samples[0];
  let bestD = Infinity;
  for (const sm of road.samples) {
    const d = (sm.x - BRIDGE.x) ** 2 + (sm.z - BRIDGE.z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = sm;
    }
  }
  // CollisionWorld boxes use local +X mapped to world (cos yaw, -sin yaw).
  const yaw = Math.atan2(-best.tz, best.tx);
  bridgeFrameCache = {
    x: BRIDGE.x,
    z: BRIDGE.z,
    yaw,
    c: Math.cos(yaw),
    s: Math.sin(yaw),
    length: BRIDGE.length,
    width: BRIDGE.width,
    rise: BRIDGE.rise,
    ax: Math.cos(yaw),
    az: -Math.sin(yaw),
    bx: Math.sin(yaw),
    bz: Math.cos(yaw),
  };
  return bridgeFrameCache;
}

/** Local coordinates inside the bridge frame: lx along the road, lz across it. */
export function bridgeLocal(x: number, z: number): { lx: number; lz: number } {
  const f = getBridgeFrame();
  const dx = x - f.x;
  const dz = z - f.z;
  return { lx: f.c * dx - f.s * dz, lz: f.s * dx + f.c * dz };
}

/** True when a point lies on the walkable bridge deck (slightly narrower than the railings). */
export function onBridge(x: number, z: number, margin = 0.35): boolean {
  const f = getBridgeFrame();
  const { lx, lz } = bridgeLocal(x, z);
  return Math.abs(lx) <= f.length / 2 - margin && Math.abs(lz) <= f.width / 2 - 0.18;
}

let riverBridgeFrameCache: BridgeFrame | null = null;
export function getRiverBridgeFrame(): BridgeFrame {
  if (riverBridgeFrameCache) return riverBridgeFrameCache;
  const yaw = Math.PI / 2;
  riverBridgeFrameCache = {
    x: RIVER_BRIDGE.x,
    z: RIVER_BRIDGE.z,
    yaw,
    c: Math.cos(yaw),
    s: Math.sin(yaw),
    length: RIVER_BRIDGE.length,
    width: RIVER_BRIDGE.width,
    rise: RIVER_BRIDGE.rise,
    ax: Math.cos(yaw),
    az: -Math.sin(yaw),
    bx: Math.sin(yaw),
    bz: Math.cos(yaw),
  };
  return riverBridgeFrameCache;
}

export function riverBridgeLocal(x: number, z: number): { lx: number; lz: number } {
  const f = getRiverBridgeFrame();
  const dx = x - f.x;
  const dz = z - f.z;
  return { lx: f.c * dx - f.s * dz, lz: f.s * dx + f.c * dz };
}

export function onRiverBridge(x: number, z: number, margin = 0.35): boolean {
  const f = getRiverBridgeFrame();
  const { lx, lz } = riverBridgeLocal(x, z);
  return Math.abs(lx) <= f.length / 2 - margin && Math.abs(lz) <= f.width / 2 - 0.18;
}

let streamSamplesCache: { samples: PathSample[]; length: number } | null = null;

export function getStreamPath(): { samples: PathSample[]; length: number } {
  if (!streamSamplesCache) streamSamplesCache = samplePath(STREAM.pts, 2.2);
  return streamSamplesCache;
}

/** Distance from a point to the stream centre line, or Infinity when far outside its box. */
export function streamDistance(x: number, z: number): number {
  if (x < 2 || x > 94 || z < 132 || z > 300) return Infinity;
  const pts = STREAM.pts;
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0];
    const az = pts[i][1];
    const bx = pts[i + 1][0];
    const bz = pts[i + 1][1];
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    let t = ((x - ax) * dx + (z - az) * dz) / len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d2 = (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2;
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

/** Distance from a point to the river centre line. */
export function riverDistance(x: number, z: number): number {
  if (x < -650 || x > 660 || z < 220 || z > 335) return Infinity;
  const pts = RIVER.pts;
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0];
    const az = pts[i][1];
    const bx = pts[i + 1][0];
    const bz = pts[i + 1][1];
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    let t = ((x - ax) * dx + (z - az) * dz) / len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d2 = (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2;
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

let riverSamplesCache: { samples: PathSample[]; length: number } | null = null;
export function getRiverPath(): { samples: PathSample[]; length: number } {
  if (!riverSamplesCache) riverSamplesCache = samplePath(RIVER.pts, 2.4);
  return riverSamplesCache;
}

/** Nearest road distance and half-width, used for placements and tests. */
export function nearestRoadInfo(x: number, z: number, step = 1): { id: string; dist: number; half: number; sx: number; sz: number; tx: number; tz: number } {
  let best = { id: '', dist: Infinity, half: 0, sx: 0, sz: 0, tx: 0, tz: 0 };
  for (const road of getRoads()) {
    const ss = road.samples;
    for (let i = 0; i < ss.length; i += step) {
      const d = Math.hypot(ss[i].x - x, ss[i].z - z);
      if (d < best.dist) {
        best = { id: road.def.id, dist: d, half: road.def.width / 2, sx: ss[i].x, sz: ss[i].z, tx: ss[i].tx, tz: ss[i].tz };
      }
    }
  }
  return best;
}

/** Distance from a point to the centre of the nearest road (all roads). */
export function distanceToRoads(x: number, z: number, step = 2): number {
  let best = Infinity;
  for (const road of getRoads()) {
    const ss = road.samples;
    for (let i = 0; i < ss.length; i += step) {
      const d = Math.hypot(ss[i].x - x, ss[i].z - z);
      if (d < best) best = d;
    }
  }
  return best;
}

export function villageById(id: string): VillageDef | undefined {
  return VILLAGES.find((v) => v.id === id);
}

export function nearestVillage(x: number, z: number): { def: VillageDef; dist: number } {
  let best = VILLAGES[0];
  let bd = Infinity;
  for (const v of VILLAGES) {
    const d = Math.hypot(x - v.x, z - v.z);
    if (d < bd) {
      bd = d;
      best = v;
    }
  }
  return { def: best, dist: bd };
}
