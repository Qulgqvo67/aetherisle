// Stage 2 world layout: settlements, roads, stream and bridge.
// Pure data and curve helpers, so terrain, collisions, houses and props all read the same plan.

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
  { id: 'ridgefoot', name: 'Ridgefoot', x: 28, z: -38, radius: 46, target: 36, accent: '#b7653f' },
  { id: 'meadowgate', name: 'Meadowgate', x: 106, z: 120, radius: 46, target: 38, accent: '#d6a23c' },
  { id: 'willowmere', name: 'Willowmere', x: -93, z: 150, radius: 48, target: 36, accent: '#4f8a8c' },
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
      [33, 4], [30, -10], [28, -24], [28, -38], [25, -50], [25, -62], [29, -72], [36, -82],
    ],
  },
  {
    id: 'fernway',
    name: 'Fernway',
    width: 4.8,
    kind: 'country',
    pts: [[35, 101], [24, 100], [10, 100], [-6, 98], [-24, 101], [-42, 108], [-58, 119], [-72, 130], [-86, 139], [-93, 150]],
  },
  {
    id: 'south-lane',
    name: 'South Lane',
    width: 5.0,
    kind: 'country',
    pts: [
      [106, 120], [102, 132], [96, 146], [86, 159], [70, 169], [50, 179], [36, 184], [28, 186.5], [20, 188],
      [10, 188], [-8, 188], [-28, 183], [-46, 177], [-62, 168], [-78, 160], [-93, 150],
    ],
  },
  {
    id: 'east-ridge-way',
    name: 'East Ridge Way',
    width: 5.0,
    kind: 'country',
    pts: [[106, 120], [114, 113], [121, 102], [121, 89], [115, 74], [104, 60], [88, 47], [70, 35], [55, 22], [44, 8], [38, -8], [34, -22], [30, -34], [28, -38]],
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
    id: 'willow-high',
    name: 'Willow High Street',
    width: 4.2,
    kind: 'street',
    pts: [[-93, 150], [-104, 145], [-115, 141], [-126, 145], [-134, 154], [-142, 148], [-142, 136], [-132, 126], [-120, 122], [-110, 124]],
  },
  {
    id: 'willow-low',
    name: 'Mill Lane',
    width: 4.2,
    kind: 'lane',
    pts: [[-93, 150], [-88, 162], [-81, 173], [-69, 180], [-55, 183]],
  },
  {
    id: 'willow-mill',
    name: 'Brook Row',
    width: 3.8,
    kind: 'lane',
    pts: [[-104, 145], [-106, 156], [-102, 168], [-92, 176], [-80, 178]],
  },
  {
    id: 'ridge-lane',
    name: 'Summit Lane',
    width: 4.0,
    kind: 'lane',
    pts: [[28, -38], [36, -41], [44, -45], [51, -50], [57, -54], [62, -57], [65.7, -59.75]],
  },
  {
    id: 'ridge-west',
    name: 'Quarry Lane',
    width: 3.8,
    kind: 'lane',
    pts: [[26, -24], [16, -26], [9, -34], [8, -46], [14, -56], [22, -62]],
  },
  {
    id: 'ridge-ring',
    name: 'Crown Street',
    width: 4.2,
    kind: 'lane',
    loop: true,
    pts: [[71, -38], [65.7, -16.25], [50, 0], [28, 5], [6.5, -0.8], [-8.4, -17], [-15, -38], [-8.4, -59], [6.5, -75.2], [28, -81], [49.5, -75.2], [65.7, -59.75]],
  },
  {
    id: 'meadow-ring',
    name: 'Orchard Ring',
    width: 4.2,
    kind: 'lane',
    loop: true,
    pts: [[149, 120], [143.7, 141.75], [128, 158.1], [106, 163], [84.5, 157.2], [69.6, 141], [63, 120], [69.6, 99], [84.5, 82.8], [106, 77], [127.5, 82.8], [143.7, 98.25]],
  },
  {
    id: 'willow-ring',
    name: 'Willow Ring',
    width: 4.2,
    kind: 'lane',
    loop: true,
    pts: [[-50, 150], [-55.3, 171.75], [-71, 188.1], [-93, 193], [-114.5, 187.2], [-129.4, 171], [-136, 150], [-129.4, 129], [-114.5, 112.8], [-93, 107], [-71.5, 112.8], [-55.3, 128.25]],
  },
  {
    id: 'willow-north',
    name: 'North Row',
    width: 4.0,
    kind: 'lane',
    pts: [[-110, 124], [-100, 121], [-90, 122], [-80, 125], [-72, 130]],
  },
  {
    id: 'ridge-mead',
    name: 'Meadow Close',
    width: 4.0,
    kind: 'lane',
    pts: [[25, -62], [33, -63], [41, -62], [48, -59], [54, -55], [57, -54]],
  },
  {
    id: 'meadow-gardens',
    name: 'Garden Lane',
    width: 4.0,
    kind: 'lane',
    pts: [[82, 130], [80, 138], [83, 145], [88, 148], [94, 148]],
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
    [54, 217], [60, 229], [64, 242], [66, 256], [67, 270], [68, 284], [69, 296], [70, 308],
  ],
  half: 1.9,
  bank: 4.3,
  depth: 1.05,
  blockHalf: 2.05,
};

export const RIVER: StreamDef = {
  pts: [
    [-150, 252], [-110, 256], [-70, 262], [-28, 268], [14, 274], [58, 280], [102, 286], [140, 292],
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

export const RIVER_BRIDGE: BridgeDef = { x: 0, z: 274, length: 11.0, width: 6.0, rise: 0.42, roadId: '' };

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
  if (x < 2 || x > 94 || z < 132 || z > 326) return Infinity;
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
  if (x < -170 || x > 160 || z < 235 || z > 310) return Infinity;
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
  if (!riverSamplesCache) riverSamplesCache = samplePath(RIVER.pts, 2.2);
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
