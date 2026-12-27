import { chromium } from 'playwright';
import fs from 'node:fs';

// Stage 2 checks: house count, neighbourhood variety, LOD, props, and real-shape collisions.
// Movement runs at the low tier in a small viewport so software WebGL can advance simulated time.
const base = process.env.BASE_URL || 'http://127.0.0.1:3000/';
const outDir = 'out';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_PATH || '/workspace/homes/7ae2d5e74165abb5c3777a86/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome',
  args: [
    '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl',
  ],
});

const errors = [];
const results = [];
function check(name, cond, detail = '') {
  results.push({ name, pass: Boolean(cond), detail: String(detail) });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}
const round = (n, d = 2) => Number(n.toFixed(d));
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const TRAITS = ['shape', 'storeys', 'roofType', 'roofColour', 'wallColour', 'porch', 'balcony', 'dormers', 'windows', 'doorStyle'];
const STREAM_PTS = [[19, 148], [20, 156], [22, 166], [25, 176], [28, 184], [32, 190], [38, 197], [46, 206], [54, 217], [60, 229], [64, 242], [66, 256], [67, 270], [68, 284], [69, 296], [70, 308]];
function streamDistance(x, z) {
  if (x < 2 || x > 94 || z < 132 || z > 326) return Infinity;
  let best = Infinity;
  for (let i = 0; i < STREAM_PTS.length - 1; i++) {
    const [ax, az] = STREAM_PTS[i];
    const [bx, bz] = STREAM_PTS[i + 1];
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const d2 = (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2;
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

const state = (page) => page.evaluate(() => window.__AETHERISLE__.getState());
async function waitSim(page, { frames = 2, sim = 0.15 } = {}) {
  const s0 = await state(page);
  const t0 = Date.now();
  let s = s0;
  while (Date.now() - t0 < 240000) {
    await page.waitForTimeout(50);
    try {
      s = await state(page);
    } catch {
      continue;
    }
    if (s.frames - s0.frames >= frames && s.simTime - s0.simTime >= sim) return s;
  }
  throw new Error(`waitSim timeout after frames=${s.frames - s0.frames} sim=${(s.simTime - s0.simTime).toFixed(2)}`);
}
async function holdKey(page, code, { sim = 1.0, frames = 3 } = {}) {
  let minEye = Infinity;
  await page.keyboard.down(code);
  const s0 = await state(page);
  const t0 = Date.now();
  let s = s0;
  try {
    while (Date.now() - t0 < 240000) {
      await page.waitForTimeout(50);
      try {
        s = await state(page);
      } catch {
        continue;
      }
      minEye = Math.min(minEye, s.eyeAboveGround);
      if (s.frames - s0.frames >= frames && s.simTime - s0.simTime >= sim) break;
    }
  } finally {
    await page.keyboard.up(code);
  }
  await waitSim(page, { frames: 2, sim: 0.14 });
  return { minEye, sim: s.simTime - s0.simTime, frames: s.frames - s0.frames };
}
async function tp(page, x, z, yaw, pitch = 0) {
  await page.evaluate(([a, b, c, d]) => window.__AETHERISLE__.teleport(a, b, c, d), [x, z, yaw, pitch]);
  await waitSim(page, { frames: 2, sim: 0.1 });
}
const cw = (h, lx, lz) => {
  const c = Math.cos(h.yaw), s = Math.sin(h.yaw);
  return { x: h.x + c * lx + s * lz, z: h.z - s * lx + c * lz };
};
const cl = (h, x, z) => {
  const c = Math.cos(h.yaw), s = Math.sin(h.yaw);
  const dx = x - h.x, dz = z - h.z;
  return { lx: c * dx - s * dz, lz: s * dx + c * dz };
};
const yawDir = (dx, dz) => Math.atan2(-dx, -dz);
const ldirWorld = (h, dlx, dlz) => {
  const c = Math.cos(h.yaw), s = Math.sin(h.yaw);
  return { x: c * dlx + s * dlz, z: -s * dlx + c * dlz };
};

// ---------- Open page at high tier for data checks ----------
const ctx = await browser.newContext({ viewport: { width: 960, height: 600 } });
const page = await ctx.newPage();
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error' || msg.type() === 'warning') errors.push(`${msg.type()}: ${msg.text()}`);
});
await page.goto(`${base}?quality=high&cb=${Date.now()}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__AETHERISLE__?.ready === true, undefined, { timeout: 200000 });
await waitSim(page, { frames: 4, sim: 0.25 });

await page.evaluate((STREAM_PTS) => {
  const api = window.__AETHERISLE__;
  window.__s2 = {
    streamDist(x, z) {
      if (x < 2 || x > 94 || z < 132 || z > 326) return Infinity;
      let best = Infinity;
      for (let i = 0; i < STREAM_PTS.length - 1; i++) {
        const [ax, az] = STREAM_PTS[i];
        const [bx, bz] = STREAM_PTS[i + 1];
        const dx = bx - ax, dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
        const d2 = (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2;
        if (d2 < best) best = d2;
      }
      return Math.sqrt(best);
    },
    cw(h, lx, lz) {
      const c = Math.cos(h.yaw), s = Math.sin(h.yaw);
      return { x: h.x + c * lx + s * lz, z: h.z - s * lx + c * lz };
    },
    cl(h, x, z) {
      const c = Math.cos(h.yaw), s = Math.sin(h.yaw);
      const dx = x - h.x, dz = z - h.z;
      return { lx: c * dx - s * dz, lz: s * dx + c * dz };
    },
    seg(x0, z0, x1, z1, n) {
      const out = [];
      for (let i = 0; i <= n; i++) out.push({ x: x0 + ((x1 - x0) * i) / n, z: z0 + ((z1 - z0) * i) / n });
      return out;
    },
    clear(pts, r) {
      for (const p of pts) if (api.overlaps(p.x, p.z, r)) return false;
      return true;
    },
  };
}, STREAM_PTS);

// ============================ Data checks ============================
const data = await page.evaluate(() => {
  const api = window.__AETHERISLE__;
  const houses = api.getHouses();
  const villages = api.getVillages();
  const props = api.getProps();
  const st = api.getState();
  let pairs = 0, bad = 0, minDiff = 99;
  for (let i = 0; i < houses.length; i++) {
    for (let j = i + 1; j < houses.length; j++) {
      const a = houses[i], b = houses[j];
      if (Math.hypot(a.x - b.x, a.z - b.z) > 28) continue;
      pairs++;
      let d = 0;
      for (const k of ['shape', 'storeys', 'roofType', 'roofColour', 'wallColour', 'porch', 'balcony', 'dormers', 'windows', 'doorStyle']) {
        if (a.traits[k] !== b.traits[k]) d++;
      }
      if (d < 5) bad++;
      if (d < minDiff) minDiff = d;
    }
  }
  const traitValues = {};
  for (const k of ['shape', 'storeys', 'roofType', 'roofColour', 'wallColour', 'porch', 'balcony', 'dormers', 'windows', 'doorStyle']) {
    traitValues[k] = [...new Set(houses.map((h) => String(h.traits[k])))];
  }
  const byVillage = {};
  const openBy = {};
  const closedBy = {};
  for (const h of houses) {
    byVillage[h.village] = (byVillage[h.village] || 0) + 1;
    if (h.doorOpen) openBy[h.village] = (openBy[h.village] || 0) + 1;
    else closedBy[h.village] = (closedBy[h.village] || 0) + 1;
  }
  return {
    houses: houses.length, pairs, bad, minDiff, traitValues, byVillage, openBy, closedBy, villages,
    st: { level: st.level, bloom: st.bloom, boxes: st.boxes, colliders: st.colliders, lod: st.village.lod, nearParts: st.village.nearParts, farParts: st.village.farParts },
    propsCounts: {
      wells: props.wells.length, stalls: props.stalls.length, benches: props.benches.length, fences: props.fences.length,
      lamps: props.lamps.length, lowWalls: props.lowWalls.length, bridge: Boolean(props.bridge && props.bridge.ends && props.bridge.ends.length === 2),
    },
    boxTags: (() => {
      const b = api.getBoxes(undefined, 100000);
      const c = {};
      for (const x of b) c[x.tag] = (c[x.tag] || 0) + 1;
      for (const x of api.getColliders(undefined, 100000)) if (x.tag) c[x.tag] = (c[x.tag] || 0) + 1;
      return c;
    })(),
  };
});

check('high preset boots with bloom and no console errors', data.st.level === 'high' && data.st.bloom && errors.length === 0, `errors=${errors.length}`);
check('village system holds 100 or more houses', data.houses >= 100, `total=${data.houses} ${JSON.stringify(data.byVillage)}`);
const villageCounts = ['ridgefoot', 'meadowgate', 'willowmere'].map((id) => data.byVillage[id] || 0);
check('all three settlements are built', villageCounts.every((n) => n >= 20), villageCounts.map((n, i) => `${['ridgefoot', 'meadowgate', 'willowmere'][i]}=${n}`).join(' '));
check('every house within 28 m differs from each neighbour in 5+ major traits', data.bad === 0 && data.pairs > 150 && data.minDiff >= 5, `pairs=${data.pairs} minDiff=${data.minDiff} bad=${data.bad}`);
check('shapes, roofs, walls, porches, balconies, windows and doors are all varied', data.traitValues.shape.length >= 6 && data.traitValues.roofType.length === 5 && data.traitValues.roofColour.length >= 8 && data.traitValues.wallColour.length >= 8 && data.traitValues.porch.length >= 3 && data.traitValues.balcony.length >= 4 && data.traitValues.windows.length === 5 && data.traitValues.doorStyle.length >= 6 && data.traitValues.dormers.length === 3 && data.traitValues.storeys.length === 2, Object.entries(data.traitValues).map(([k, v]) => `${k}:${v.length}`).join(' '));
check('each settlement has both open and closed doors', ['ridgefoot', 'meadowgate', 'willowmere'].every((id) => (data.openBy[id] || 0) >= 1 && (data.closedBy[id] || 0) >= 1), `open=${JSON.stringify(data.openBy)}`);
check('houses use instanced near parts and a simpler far set', data.st.nearParts > 3000 && data.st.farParts > 300 && data.st.lod.total === data.houses && data.st.lod.near + data.st.lod.far + data.st.lod.hidden === data.houses && data.st.lod.far > 0, `nearParts=${data.st.nearParts} farParts=${data.st.farParts} lod=${JSON.stringify(data.st.lod)}`);
check('road-side props exist: wells, stalls, benches, lamps, stone walls, fenced yards, bridge', data.propsCounts.wells === 3 && data.propsCounts.stalls === 6 && data.propsCounts.benches === 9 && data.propsCounts.lamps >= 20 && data.propsCounts.lowWalls >= 20 && data.propsCounts.fences >= 5 && data.propsCounts.bridge, JSON.stringify(data.propsCounts));
check('collision shapes include walls, doors, porch rails, posts, fences, counters, benches, walls and bridge rails', ['wall', 'door-closed', 'door-open-panel', 'porch-rail', 'porch-post', 'balcony-post', 'yard-fence', 'fence-post', 'stall-counter', 'stall-post', 'bench', 'low-wall', 'bridge-rail', 'tower'].every((t) => (data.boxTags[t] || 0) > 0), JSON.stringify(data.boxTags));

// LOD thresholds change with tier
const lodByTier = {};
for (const tier of ['high', 'medium', 'low']) {
  await page.evaluate((t) => window.__AETHERISLE__.setQuality(t), tier);
  await page.evaluate(() => window.__AETHERISLE__.teleport(44, 140, -1.05, 0));
  await waitSim(page, { frames: 6, sim: 0.3 });
  const s = await state(page);
  lodByTier[tier] = { ...s.village.lod, level: s.level };
}
check('house detail distance shrinks from high to medium to low', lodByTier.high.near >= lodByTier.medium.near && lodByTier.medium.near >= lodByTier.low.near && lodByTier.low.hidden >= lodByTier.high.hidden, JSON.stringify(lodByTier));

// ============================ Movement checks at low tier ============================
await page.setViewportSize({ width: 640, height: 420 });
await page.waitForTimeout(200);
await page.evaluate(() => window.__AETHERISLE__.setQuality('low'));
await page.evaluate(() => window.__AETHERISLE__.start());
await page.evaluate(() => {
  const o = document.getElementById('overlay'); if (o) o.style.display = 'none';
  const h = document.getElementById('hint'); if (h) h.style.display = 'none';
});
await waitSim(page, { frames: 6, sim: 0.4 });
const houses = await page.evaluate(() => window.__AETHERISLE__.getHouses());
const props = await page.evaluate(() => window.__AETHERISLE__.getProps());
const byId = new Map(houses.map((h) => [h.id, h]));
const fenceHouseIds = new Set(props.fences.map((f) => f.houseId));

// --- 1. House side wall blocks, player gets close ---
const wallSel = await page.evaluate(() => {
  const api = window.__AETHERISLE__, S = window.__s2;
  for (const h of api.getHouses()) {
    const { W, D } = h.dims;
    for (const side of [1, -1]) {
      for (const lz of [0, 0.9, -0.9, 1.5, -1.5]) {
        if (Math.abs(lz) > D / 2 - 0.7) continue;
        const s = S.cw(h, side * (W / 2 + 2.7), lz);
        const e = S.cw(h, side * (W / 2 + 0.5), lz);
        if (!S.clear(S.seg(s.x, s.z, e.x, e.z, 8), 0.46) || api.overlaps(s.x, s.z, 0.6)) continue;
        if (Math.hypot(s.x - 18, s.z - 120) > 70) continue; // stay on easy ground
        return { h, side, lz, start: s };
      }
    }
  }
  return null;
});
check('found a clear house side wall to test', Boolean(wallSel), wallSel ? `house ${wallSel.h.id} side ${wallSel.side}` : '');
if (wallSel) {
  const h = wallSel.h;
  const dw = ldirWorld(h, -wallSel.side, 0);
  await tp(page, wallSel.start.x, wallSel.start.z, yawDir(dw.x, dw.z));
  const w = await holdKey(page, 'KeyW', { sim: 1.3 });
  const s = await state(page);
  const l = cl(h, s.x, s.z);
  const lat = Math.abs(l.lx) - h.dims.W / 2;
  const advanced = Math.hypot(s.x - wallSel.start.x, s.z - wallSel.start.z);
  check('solid house wall blocks walking and the player stops just outside it', lat >= 0.32 && lat <= 0.68 && advanced > 1.4 && Math.abs(l.lz - wallSel.lz) < 0.7, `stopped ${round(lat)}m from the wall face, moved ${round(advanced)}m`);
  check('camera stays above ground at the wall', w.minEye >= 1.2, `minEye=${round(w.minEye)}`);
}

// --- 2. Corner approach ---
const cornerSel = await page.evaluate(() => {
  const api = window.__AETHERISLE__, S = window.__s2;
  for (const h of api.getHouses()) {
    const { W, D } = h.dims;
    for (const sx of [1, -1]) for (const sz of [1, -1]) {
      const s = S.cw(h, sx * (W / 2 + 2.6), sz * (D / 2 + 2.6));
      const e = S.cw(h, sx * (W / 2 + 0.72), sz * (D / 2 + 0.72));
      if (!S.clear(S.seg(s.x, s.z, e.x, e.z, 8), 0.46) || api.overlaps(s.x, s.z, 0.6)) continue;
      if (Math.hypot(s.x - 18, s.z - 120) > 80) continue;
      return { h, sx, sz, start: s };
    }
  }
  return null;
});
check('found a clear house corner to test', Boolean(cornerSel), cornerSel ? `house ${cornerSel.h.id}` : '');
if (cornerSel) {
  const h = cornerSel.h;
  const dw = ldirWorld(h, -cornerSel.sx, -cornerSel.sz);
  await tp(page, cornerSel.start.x, cornerSel.start.z, yawDir(dw.x, dw.z));
  await holdKey(page, 'KeyW', { sim: 1.2 });
  const s = await state(page);
  const l = cl(h, s.x, s.z);
  const cxl = h.dims.W / 2, czl = h.dims.D / 2;
  const cornerDist = Math.hypot(l.lx - cornerSel.sx * cxl, l.lz - cornerSel.sz * czl);
  const outX = (l.lx - cornerSel.sx * cxl) * cornerSel.sx;
  const outZ = (l.lz - cornerSel.sz * czl) * cornerSel.sz;
  // A circular walker can slide around a box corner onto the adjacent face; it must never enter the footprint.
  const rawX = Math.abs(l.lx) - cxl, rawZ = Math.abs(l.lz) - czl;
  const outside = Math.max(rawX, rawZ); // distance from the footprint (negative = inside)
  check('house corner stops a diagonal approach without letting the player slip in', cornerDist >= 0.32 && cornerDist <= 0.95 && (outX > 0.15 || outZ > 0.15) && outside >= 0.25 && outside <= 0.95, `corner distance=${round(cornerDist)} outX=${round(outX)} outZ=${round(outZ)} outside the footprint by ${round(outside)}m (x ${round(rawX)}, z ${round(rawZ)})`);
}

// --- 3. Sliding along a wall ---
const slideSel = await page.evaluate(() => {
  const api = window.__AETHERISLE__, S = window.__s2;
  for (const h of api.getHouses()) {
    if (h.traits.porch === 'wrap') continue;
    const { W, D } = h.dims;
    // Start near the back corner and slide toward the front so the 3.4 m path stays beside the wall.
    for (const side of [1, -1]) {
      for (const lz0 of [-(D / 2 - 0.8), -(D / 2 - 1.6)]) {
        const sx = side * (W / 2 + 0.56);
        const s = S.cw(h, sx, lz0);
        const e = S.cw(h, sx, lz0 + 3.4);
        if (!S.clear(S.seg(s.x, s.z, e.x, e.z, 14), 0.36) || api.overlaps(s.x, s.z, 0.5)) continue;
        if (Math.hypot(s.x - 18, s.z - 120) > 80) continue;
        return { h, side, lz0, start: s };
      }
    }
  }
  return null;
});
check('found a clear wall line for the sliding test', Boolean(slideSel), slideSel ? `house ${slideSel.h.id}` : '');
if (slideSel) {
  const h = slideSel.h;
  const dw = ldirWorld(h, -slideSel.side * 0.6, 1.0);
  await tp(page, slideSel.start.x, slideSel.start.z, yawDir(dw.x, dw.z));
  await holdKey(page, 'KeyW', { sim: 1.3 });
  const s = await state(page);
  const l = cl(h, s.x, s.z);
  const lat = Math.abs(l.lx) - h.dims.W / 2;
  const along = l.lz - slideSel.lz0;
  check('diagonal input slides along the wall without passing through it', along > 1.6 && lat >= 0.30 && lat <= 0.78 && Math.abs(l.lz) < h.dims.D / 2 - 0.1, `slid ${round(along)}m along the wall, ${round(lat)}m off the face, local z=${round(l.lz)} (D/2=${round(h.dims.D / 2)})`);
}

// --- 4. Closed door blocks ---
const closedSel = await page.evaluate(() => {
  const api = window.__AETHERISLE__, S = window.__s2;
  for (const h of api.getHouses()) {
    if (h.doorOpen) continue;
    const { D, porchW, porchD } = h.dims;
    const zStart = D / 2 + (porchW > 0 ? porchD + 2.3 : 3.0);
    const s = S.cw(h, 0, zStart), e = S.cw(h, 0, D / 2 + 0.66);
    if (!S.clear(S.seg(s.x, s.z, e.x, e.z, 12), 0.42) || api.overlaps(s.x, s.z, 0.5)) continue;
    if (Math.hypot(s.x - 18, s.z - 120) > 90) continue;
    return { h, start: s, zStart };
  }
  return null;
});
check('found a closed-door house with a clear path to the door', Boolean(closedSel), closedSel ? `house ${closedSel.h.id}` : '');
if (closedSel) {
  const h = closedSel.h;
  await tp(page, closedSel.start.x, closedSel.start.z, h.yaw);
  const w = await holdKey(page, 'KeyW', { sim: 1.5 });
  const s = await state(page);
  const l = cl(h, s.x, s.z);
  const dz = l.lz - h.dims.D / 2;
  const advanced = Math.hypot(s.x - closedSel.start.x, s.z - closedSel.start.z);
  check('closed door blocks entry at the door surface', dz >= 0.32 && dz <= 0.74 && advanced > 1.2, `stopped ${round(dz)}m in front of the wall line, moved ${round(advanced)}m`);
  check('camera stays above ground at the closed door', w.minEye >= 1.2, `minEye=${round(w.minEye)}`);
}

// --- 5. Open door lets the player walk inside and back out ---
const openSel = await page.evaluate(() => {
  const api = window.__AETHERISLE__, S = window.__s2;
  for (const h of api.getHouses()) {
    if (!h.doorOpen) continue;
    const { D, porchW, porchD } = h.dims;
    const zStart = D / 2 + (porchW > 0 ? porchD + 2.3 : 3.1);
    const s = S.cw(h, 0, zStart), e = S.cw(h, 0, D / 2 + 0.7);
    if (!S.clear(S.seg(s.x, s.z, e.x, e.z, 12), 0.4) || api.overlaps(s.x, s.z, 0.48)) continue;
    if (Math.hypot(s.x - 18, s.z - 120) > 95) continue;
    return { h, start: s, zStart };
  }
  return null;
});
check('found an open-door house with a clear path', Boolean(openSel), openSel ? `house ${openSel.h.id}` : '');
if (openSel) {
  const h = openSel.h;
  const dist = openSel.zStart - (h.dims.D / 2 - 1.0);
  const simIn = dist / 3.6 + 0.6;
  await tp(page, openSel.start.x, openSel.start.z, h.yaw);
  await holdKey(page, 'KeyW', { sim: simIn });
  const inS = await state(page);
  const lin = cl(h, inS.x, inS.z);
  check('open doorway is passable and the player reaches the interior', lin.lz < h.dims.D / 2 - 0.65 && Math.abs(lin.lx) < 0.55, `inside at local (${round(lin.lx)}, ${round(lin.lz)}) of D/2=${round(h.dims.D / 2)}`);
  await holdKey(page, 'KeyS', { sim: simIn });
  const outS = await state(page);
  const lout = cl(h, outS.x, outS.z);
  check('player can walk back out through the open door', lout.lz > h.dims.D / 2 + 0.8, `back outside at local z=${round(lout.lz)} (D/2=${round(h.dims.D / 2)})`);

  // --- 6. Open porch is passable: enter a house that has both a porch and an open door ---
  const porchOpenSel = await page.evaluate(() => {
    const api = window.__AETHERISLE__, S = window.__s2;
    for (const h of api.getHouses()) {
      if (!h.doorOpen || h.traits.porch === 'none') continue;
      const { D, porchW, porchD } = h.dims;
      const zStart = D / 2 + porchD + 2.4;
      const s = S.cw(h, 0, zStart), e = S.cw(h, 0, D / 2 + 0.7);
      if (!S.clear(S.seg(s.x, s.z, e.x, e.z, 14), 0.4) || api.overlaps(s.x, s.z, 0.48)) continue;
      if (Math.hypot(s.x - 18, s.z - 120) > 100) continue;
      return { h, start: s, zStart };
    }
    return null;
  });
  if (!porchOpenSel) check('found an open-door house with a porch', false);
  else {
    const ph = porchOpenSel.h;
    const d2 = porchOpenSel.zStart - (ph.dims.D / 2 - 1.0);
    await tp(page, porchOpenSel.start.x, porchOpenSel.start.z, ph.yaw);
    await holdKey(page, 'KeyW', { sim: d2 / 3.6 + 0.6 });
    const ps = await state(page);
    const pl = cl(ph, ps.x, ps.z);
    check(`open ${ph.traits.porch} porch is passable through to the interior`, pl.lz < ph.dims.D / 2 - 0.65 && Math.abs(pl.lx) < 0.55, `house ${ph.id} porch=${ph.traits.porch} inside z=${round(pl.lz)} (D/2=${round(ph.dims.D / 2)})`);
  }
}

// --- 7. Porch rails and posts block; the deck is open ---
const porchSel = await page.evaluate(() => {
  const api = window.__AETHERISLE__, S = window.__s2;
  const fences = new Set(api.getProps().fences.map((f) => f.houseId));
  let rail = null, post = null;
  for (const h of api.getHouses()) {
    const tr = h.traits;
    if (tr.porch !== 'front' && tr.porch !== 'wrap') continue;
    const { W, D, porchW, porchD } = h.dims;
    const deckZ = D / 2 + porchD * 0.5;
    const stopX = porchW / 2 - 0.05 - 0.085 - 0.36;
    if (!rail && stopX > 0.75) {
      const s = S.cw(h, 0, deckZ);
      const pts = [0.35, 0.6, stopX - 0.12].map((x) => S.cw(h, x, deckZ));
      if (!api.overlaps(s.x, s.z, 0.42) && S.clear(pts, 0.42)) {
        // make sure the rail box is this house's and no balcony post stands in the way
        const boxes = api.getBoxes('house', 100000, 'porch-rail').filter((b) => b.houseId === h.id);
        const balc = api.getColliders('prop', 100000).filter((c) => c.tag === 'balcony-post' && Math.hypot(c.x - s.x, c.z - s.z) < porchW / 2 + 0.8);
        if (boxes.length > 0 && balc.length === 0) rail = { h, start: s, deckZ, stopX };
      }
    }
    if (!post && !fences.has(h.id) && tr.balcony !== 'front' && tr.balcony !== 'double') {
      const fx = porchW / 2 - 0.16, fz = D / 2 + porchD - 0.16;
      const s = S.cw(h, fx, fz + 1.95);
      const e = S.cw(h, fx, fz + 0.72);
      if (!api.overlaps(s.x, s.z, 0.5) && S.clear(S.seg(s.x, s.z, e.x, e.z, 8), 0.4)) post = { h, start: s, fx, fz };
    }
    if (rail && post) break;
  }
  return { rail, post };
});
check('found a porch for rail and post tests', Boolean(porchSel.rail && porchSel.post), `rail=${porchSel.rail ? porchSel.rail.h.id : 'none'} post=${porchSel.post ? porchSel.post.h.id : 'none'}`);
if (porchSel.rail) {
  const { h, start, deckZ } = porchSel.rail;
  await tp(page, start.x, start.z, h.yaw);
  await holdKey(page, 'KeyD', { sim: 1.8 });
  const s = await state(page);
  const l = cl(h, s.x, s.z);
  const stopX = h.dims.porchW / 2 - 0.05 - 0.085 - 0.36;
  check('porch deck is walkable and the side railing stops sideways movement', Math.abs(l.lx) >= stopX - 0.05 && Math.abs(l.lx) <= stopX + 0.3 && Math.abs(l.lz - deckZ) < 0.4, `house ${h.id} stopped at local x=${round(Math.abs(l.lx))} (rail limit ${round(stopX)}), deck z=${round(l.lz)}`);
}
if (porchSel.post) {
  const { h, start, fx, fz } = porchSel.post;
  await tp(page, start.x, start.z, h.yaw);
  await holdKey(page, 'KeyW', { sim: 1.0 });
  const s = await state(page);
  const l = cl(h, s.x, s.z);
  check('porch corner post blocks walking at its real shape', l.lz - fz >= 0.4 && l.lz - fz <= 0.85 && Math.abs(l.lx - fx) < 0.32, `house ${h.id} stopped ${round(l.lz - fz)}m in front of the post (r+player=0.5)`);
}

// --- 8. Yard fence: rails block, gate gap is passable ---
const fenceRail = await page.evaluate(() => {
  const api = window.__AETHERISLE__, S = window.__s2;
  const houses = new Map(api.getHouses().map((h) => [h.id, h]));
  for (const f of api.getProps().fences) {
    const h = houses.get(f.houseId);
    if (!h) continue;
    const x = f.gateHalf + (f.leftLen * 0.5);
    const s = S.cw(h, x, f.zLocal + 2.15), e = S.cw(h, x, f.zLocal + 0.64);
    if (!api.overlaps(s.x, s.z, 0.48) && S.clear(S.seg(s.x, s.z, e.x, e.z, 8), 0.38)) return { f, h, start: s, x };
  }
  return null;
});
check('found a fenced yard with a clear approach to the rails', Boolean(fenceRail), fenceRail ? `house ${fenceRail.f.houseId}` : '');
if (fenceRail) {
  const { f, h, start } = fenceRail;
  await tp(page, start.x, start.z, h.yaw);
  await holdKey(page, 'KeyW', { sim: 1.0 });
  const s = await state(page);
  const l = cl(h, s.x, s.z);
  const dz = l.lz - f.zLocal;
  check('yard fence rails block the walker short of the yard', dz >= 0.36 && dz <= 0.78, `house ${f.houseId} stopped ${round(dz)}m outside the fence line`);
}
const fenceGate = await page.evaluate(() => {
  const api = window.__AETHERISLE__, S = window.__s2;
  const houses = new Map(api.getHouses().map((h) => [h.id, h]));
  for (const f of api.getProps().fences) {
    const h = houses.get(f.houseId);
    if (!h) continue;
    const s = S.cw(h, 0, f.zLocal + 2.4), e = S.cw(h, 0, f.zLocal + 0.55);
    if (!api.overlaps(s.x, s.z, 0.46) && S.clear(S.seg(s.x, s.z, e.x, e.z, 8), 0.38)) return { f, h, start: s };
  }
  return null;
});
check('found a fenced yard with a clear approach to the gate', Boolean(fenceGate), fenceGate ? `house ${fenceGate.f.houseId}` : '');
if (fenceGate) {
  const { f, h, start } = fenceGate;
  await tp(page, start.x, start.z, h.yaw);
  await holdKey(page, 'KeyW', { sim: 1.0 });
  const s = await state(page);
  const l = cl(h, s.x, s.z);
  check('yard fence gate gap is passable', l.lz < f.zLocal - 0.35 && Math.abs(l.lx) < 0.34, `house ${f.houseId} walked to local z=${round(l.lz)} past gate z=${round(f.zLocal)}`);
}

// --- 9. Round props: well, lamp post, bench posts, stall counter and posts ---
async function circleTest(kind, pickExpr, r, label) {
  const sel = await page.evaluate(pickExpr);
  if (!sel) {
    check(`found a clear approach to a ${label}`, false);
    return;
  }
  const s0 = await tp(page, sel.start.x, sel.start.z, sel.yaw);
  const w = await holdKey(page, 'KeyW', { sim: sel.sim ?? 1.05 });
  const s = await state(page);
  const dist = Math.hypot(s.x - sel.cx, s.z - sel.cz);
  const advanced = Math.hypot(s.x - sel.start.x, s.z - sel.start.z);
  check(`${label} blocks the walker at its real shape`, dist >= sel.minDist - 0.035 && dist <= sel.maxDist && advanced > 0.5, `${round(dist)}m from centre (allowed ${round(sel.minDist)}..${round(sel.maxDist)}), moved ${round(advanced)}m`);
  return { s, w, sel };
}

await circleTest('well', () => {
  const api = window.__AETHERISLE__;
  for (const w of api.getProps().wells) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const s = { x: w.x + Math.cos(a) * 2.7, z: w.z + Math.sin(a) * 2.7 };
      const e = { x: w.x + Math.cos(a) * (w.r + 0.66), z: w.z + Math.sin(a) * (w.r + 0.66) };
      if (api.overlaps(s.x, s.z, 0.46) || !window.__s2.clear(window.__s2.seg(s.x, s.z, e.x, e.z, 8), 0.4)) continue;
      return { start: s, yaw: Math.atan2(-(w.x - s.x), -(w.z - s.z)), cx: w.x, cz: w.z, minDist: w.r + 0.33, maxDist: w.r + 0.58, sim: 1.0 };
    }
  }
  return null;
}, 1.16, 'well');

await circleTest('lamp', () => {
  const api = window.__AETHERISLE__;
  for (const l of api.getProps().lamps) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const s = { x: l.x + Math.cos(a) * 2.0, z: l.z + Math.sin(a) * 2.0 };
      const e = { x: l.x + Math.cos(a) * 0.72, z: l.z + Math.sin(a) * 0.72 };
      if (api.overlaps(s.x, s.z, 0.45) || !window.__s2.clear(window.__s2.seg(s.x, s.z, e.x, e.z, 8), 0.4)) continue;
      if (window.__s2.streamDist(s.x, s.z) < 4) continue;
      return { start: s, yaw: Math.atan2(-(l.x - s.x), -(l.z - s.z)), cx: l.x, cz: l.z, minDist: l.r + 0.33, maxDist: l.r + 0.52, sim: 0.95 };
    }
  }
  return null;
}, 0.2, 'lamp post');

// bench
{
  const sel = await page.evaluate(() => {
    const api = window.__AETHERISLE__;
    for (const b of api.getProps().benches) {
      const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
      const s = { x: b.x + fx * 2.4, z: b.z + fz * 2.4 };
      const e = { x: b.x + fx * 1.0, z: b.z + fz * 1.0 };
      if (api.overlaps(s.x, s.z, 0.46) || !window.__s2.clear(window.__s2.seg(s.x, s.z, e.x, e.z, 8), 0.4)) continue;
      return { b, start: s };
    }
    return null;
  });
  if (!sel) check('found a clear approach to a bench', false);
  else {
    const { b, start } = sel;
    await tp(page, start.x, start.z, b.yaw);
    await holdKey(page, 'KeyW', { sim: 1.2 });
    const s = await state(page);
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
    const along = (s.x - b.x) * fx + (s.z - b.z) * fz;
    check('bench seat blocks the walker in front of it', along >= 0.34 + 0.33 && along <= 0.34 + 0.62, `stopped ${round(along)}m in front of the bench centre (seat face 0.34m)`);
  }
}

// stall counter and post
{
  const counterSel = await page.evaluate(() => {
    const api = window.__AETHERISLE__;
    for (const st of api.getProps().stalls) {
      const fx = Math.sin(st.yaw), fz = Math.cos(st.yaw);
      const s = { x: st.x + fx * 2.35, z: st.z + fz * 2.35 };
      const e = { x: st.x + fx * 0.9, z: st.z + fz * 0.9 };
      if (api.overlaps(s.x, s.z, 0.46) || !window.__s2.clear(window.__s2.seg(s.x, s.z, e.x, e.z, 8), 0.4)) continue;
      return { st, start: s };
    }
    return null;
  });
  if (!counterSel) check('found a clear approach to a market stall counter', false);
  else {
    const { st, start } = counterSel;
    await tp(page, start.x, start.z, st.yaw);
    await holdKey(page, 'KeyW', { sim: 1.05 });
    const s = await state(page);
    const l = cl(st, s.x, s.z);
    check('market stall counter blocks the walker at the counter front', l.lz >= 0.5 + 0.33 && l.lz <= 0.5 + 0.62 && Math.abs(l.lx) < 0.4, `stopped ${round(l.lz)}m in front of stall centre (counter face 0.5m)`);
  }
  const postSel = await page.evaluate(() => {
    const api = window.__AETHERISLE__;
    for (const st of api.getProps().stalls) {
      const c = Math.cos(st.yaw), sn = Math.sin(st.yaw);
      const cw = (lx, lz) => ({ x: st.x + c * lx + sn * lz, z: st.z - sn * lx + c * lz });
      const s = cw(-1.32, 2.6), e = cw(-1.32, 1.2);
      if (api.overlaps(s.x, s.z, 0.46) || !window.__s2.clear(window.__s2.seg(s.x, s.z, e.x, e.z, 8), 0.4)) continue;
      const post = cw(-1.32, 0.46);
      return { st, start: s, post };
    }
    return null;
  });
  if (!postSel) check('found a clear approach to a market stall post', false);
  else {
    const { st, start, post } = postSel;
    await tp(page, start.x, start.z, st.yaw);
    await holdKey(page, 'KeyW', { sim: 1.5 });
    const s = await state(page);
    const l = cl(st, s.x, s.z);
    const dist = Math.hypot(s.x - post.x, s.z - post.z);
    // The corner post stands just ahead of the counter face, so the walker stops on the post surface first.
    check('market stall corner post blocks the walker at its real shape', dist >= 0.11 + 0.33 && dist <= 0.11 + 0.62 && l.lz >= 0.5 + 0.34 && Math.abs(l.lx + 1.32) < 0.25, `stopped ${round(dist)}m from the post centre (r+player=0.47) at local z=${round(l.lz)} (counter face 0.5m)`);
  }
}

// --- 10. Low stone wall blocks and can be slid along ---
const lowWallSel = await page.evaluate(() => {
  const api = window.__AETHERISLE__, S = window.__s2;
  const walls = api.getProps().lowWalls;
  for (const w of walls) {
    if (w.len < 2.6) continue; // long wall so the slide path stays beside it
    const c = Math.cos(w.yaw), sn = Math.sin(w.yaw);
    const cw = (lx, lz) => ({ x: w.x + c * lx + sn * lz, z: w.z - sn * lx + c * lz });
    for (const side of [1, -1]) {
      const s = cw(0, side * 2.15), e = cw(0, side * 0.72);
      if (api.overlaps(s.x, s.z, 0.46) || !S.clear(S.seg(s.x, s.z, e.x, e.z, 8), 0.4)) continue;
      // find a wall with a clear strip along its road side for the slide test
      const slideStart = cw(-w.len * 0.35, side * 0.62), slideEnd = cw(w.len * 0.55, side * 0.62);
      if (api.overlaps(slideStart.x, slideStart.z, 0.42) || !S.clear(S.seg(slideStart.x, slideStart.z, slideEnd.x, slideEnd.z, 12), 0.4)) continue;
      return { w, side, start: s, slideStart };
    }
  }
  return null;
});
check('found a low stone wall with a clear approach and a clear strip for sliding', Boolean(lowWallSel), lowWallSel ? `wall at (${round(lowWallSel.w.x)}, ${round(lowWallSel.w.z)}) road=${lowWallSel.w.roadId}` : '');
if (lowWallSel) {
  const { w, side, start, slideStart } = lowWallSel;
  const c = Math.cos(w.yaw), sn = Math.sin(w.yaw);
  const toWorld = (lx, lz) => ({ x: w.x + c * lx + sn * lz, z: w.z - sn * lx + c * lz });
  const toLocal = (x, z) => { const dx = x - w.x, dz = z - w.z; return { lx: c * dx - sn * dz, lz: sn * dx + c * dz }; };
  // direct approach
  let dir = { x: -sn * side, z: -c * side }; // toward wall from start
  await tp(page, start.x, start.z, yawDir(dir.x, dir.z));
  await holdKey(page, 'KeyW', { sim: 1.0 });
  let s = await state(page);
  let l = toLocal(s.x, s.z);
  const lat1 = Math.abs(l.lz);
  check('low stone wall blocks crossing at its real thickness', lat1 * (l.lz * side > 0 ? 1 : -1) >= 0.2 + 0.33 && lat1 <= 0.2 + 0.62, `stopped ${round(lat1)}m from the wall centre line (half thickness 0.2m)`);
  // sliding: diagonal toward wall and along it
  // Diagonal: toward the wall (-side along local Z) and along it (+local X).
  const d = { x: c * 0.9 - sn * side, z: -c * side - sn * 0.9 };
  const dl = Math.hypot(d.x, d.z);
  await tp(page, slideStart.x, slideStart.z, yawDir(d.x / dl, d.z / dl));
  await holdKey(page, 'KeyW', { sim: 0.6 });
  s = await state(page);
  l = toLocal(s.x, s.z);
  const l0 = toLocal(slideStart.x, slideStart.z);
  const along = l.lx - l0.lx;
  const wallDist = Math.abs(l.lz);
  check('diagonal input slides along the low wall without crossing it', along > 1.0 && wallDist >= 0.2 + 0.30 && wallDist <= 0.2 + 0.78 && l.lx < w.len / 2 - 0.05, `slid ${round(along)}m along the wall, ${round(wallDist)}m from its centre line, local x=${round(l.lx)} (wall half ${round(w.len / 2)})`);
}

// --- 11. Existing trunk and boulder collisions still work ---
async function findIsolatedCircle(kind, maxDist = 70) {
  return page.evaluate(([k, maxD]) => {
    const api = window.__AETHERISLE__;
    const all = [...api.getColliders(undefined, 6000), ...api.getBoxes(undefined, 100000).map((b) => ({ x: b.x, z: b.z, r: Math.hypot(b.hx, b.hz) }))];
    for (const c of api.getColliders(k, 6000)) {
      if (c.r < 0.3 || c.r > 2.2) continue;
      if (Math.hypot(c.x - 18, c.z - 120) > maxD) continue;
      for (const off of [c.r + 3.2, c.r + 2.6]) {
        const s = { x: c.x, z: c.z + off };
        let clear = true;
        for (let i = 0; i <= 10 && clear; i++) {
          const p = { x: c.x, z: c.z + c.r + 0.65 + ((off - c.r - 0.65) * i) / 10 };
          for (const o of all) {
            if (Math.abs(o.x - c.x) < 1e-6 && Math.abs(o.z - c.z) < 1e-6) continue;
            if (Math.hypot(o.x - p.x, o.z - p.z) < o.r + 0.5) { clear = false; break; }
          }
        }
        if (clear && !api.overlaps(s.x, s.z, 0.5)) return { ...c, startX: s.x, startZ: s.z };
      }
    }
    return null;
  }, [kind, maxDist]);
}
for (const [kind, label] of [['tree', 'tree trunk'], ['rock', 'boulder']]) {
  const c = await findIsolatedCircle(kind);
  check(`found an isolated ${label} near the meadow`, Boolean(c), c ? `at (${round(c.x)}, ${round(c.z)}) r=${round(c.r)}` : '');
  if (c) {
    await tp(page, c.startX, c.startZ, 0);
    await holdKey(page, 'KeyW', { sim: 1.4 });
    const s = await state(page);
    const dist = Math.hypot(s.x - c.x, s.z - c.z);
    const advanced = Math.hypot(s.x - c.startX, s.z - c.startZ);
    check(`${label} still blocks the walker at its real surface`, dist >= c.r + 0.33 && dist <= c.r + 0.75 && advanced > 1.5, `stopped ${round(dist)}m from centre (r+player=${round(c.r + 0.36)}), moved ${round(advanced)}m`);
  }
}

// --- 12. Existing ridge slope and shoreline limits still work ---
{
  await tp(page, -22, -112, 0.0, 0.06);
  const w = await holdKey(page, 'KeyW', { sim: 2.2, frames: 4 });
  const s = await state(page);
  check('steep ridge face still blocks climbing', s.z > -119.5 && s.z < -113.2 && w.minEye >= 1.2, `z=${round(s.z)} groundY=${round(s.groundY)} minEye=${round(w.minEye)}`);
}
{
  await tp(page, 20, 287, Math.PI, -0.08);
  const w = await holdKey(page, 'KeyW', { sim: 2.4, frames: 4 });
  const s = await state(page);
  check('shore still stops the walker before deep water', s.groundY >= -0.56 && s.groundY <= 0.3 && s.z > 291.6 && s.z < 293.4 && w.minEye >= 1.2, `groundY=${round(s.groundY)} at (${round(s.x)}, ${round(s.z)})`);
}

// --- 13. Bridge: deck is walkable, rails block, stream blocks off the bridge ---
const br = props.bridge;
{
  const half = br.length / 2;
  const startLx = half + 3.2;
  const sx = br.x + br.ax * startLx, sz = br.z + br.az * startLx;
  const camYaw = yawDir(-br.ax, -br.az);
  await tp(page, sx, sz, camYaw);
  let minY = Infinity, maxY = -Infinity;
  await page.keyboard.down('KeyW');
  const s0 = await state(page);
  const t0 = Date.now();
  let s = s0;
  while (Date.now() - t0 < 240000) {
    await page.waitForTimeout(50);
    s = await state(page);
    const dx = s.x - br.x, dz = s.z - br.z;
    const lx = Math.cos(-Math.atan2(-br.az, br.ax)) * dx; // unused
    void lx;
    if (s.groundY > 0) { minY = Math.min(minY, s.groundY); maxY = Math.max(maxY, s.groundY); }
    if (s.simTime - s0.simTime >= 4.2) break;
  }
  await page.keyboard.up('KeyW');
  await waitSim(page, { frames: 2, sim: 0.14 });
  s = await state(page);
  const c = Math.cos(br.yaw), sn = Math.sin(br.yaw);
  const dx = s.x - br.x, dz = s.z - br.z;
  const lx = c * dx - sn * dz;
  const lz = sn * dx + c * dz;
  check('bridge deck is walkable from one bank to the other', lx < -(half + 1.4) && Math.abs(lz) < 1.2, `ended at bridge local (${round(lx)}, ${round(lz)}) (length ${br.length})`);
  const deckY = br.ends[0].y;
  const bankY = (await page.evaluate(() => window.__AETHERISLE__.getState())).groundY;
  check('walking across the bridge stays on the raised deck', maxY - deckY > -0.6 && Math.abs(bankY - br.ends[1].y) < 0.7, `deck end y=${round(deckY)}, max groundY on crossing=${round(maxY)}, end groundY=${round(bankY)}`);
}
{
  // Rails: stand on the centre of the deck and push sideways.
  const camYaw = yawDir(br.bx, br.bz); // strafe direction is not this; move sideways with A/D instead
  await tp(page, br.x, br.z, yawDir(-br.ax, -br.az));
  await holdKey(page, 'KeyD', { sim: 1.1 });
  const s = await state(page);
  const c = Math.cos(br.yaw), sn = Math.sin(br.yaw);
  const dx = s.x - br.x, dz = s.z - br.z;
  const lz = sn * dx + c * dz;
  const lim = br.width / 2 - 0.1 - 0.12 - 0.36;
  check('bridge railings stop the walker from stepping off the side', Math.abs(lz) >= lim - 0.05 && Math.abs(lz) <= lim + 0.35, `stopped at |lz|=${round(Math.abs(lz))} (rail limit ${round(lim)})`);
  void camYaw;
}
{
  // Stream off the bridge blocks crossing.
  const Sx = 36, Sz = 195;
  let started = null;
  for (const [ux, uz] of [[1, 0], [0.92, 0.38], [0.75, -0.65], [0.6, 0.8], [-1, 0], [-0.7, -0.7]]) {
    const len = Math.hypot(ux, uz);
    const s = { x: Sx + (ux / len) * 5.6, z: Sz + (uz / len) * 5.6 };
    const e = { x: Sx + (ux / len) * 1.8, z: Sz + (uz / len) * 1.8 };
    const ok = await page.evaluate(([sx, sz, ex, ez]) => {
      const api = window.__AETHERISLE__, S = window.__s2;
      return !api.overlaps(sx, sz, 0.5) && S.clear(S.seg(sx, sz, ex, ez, 10), 0.4);
    }, [s.x, s.z, e.x, e.z]);
    if (ok) { started = { s, yaw: Math.atan2(-(Sx - s.x), -(Sz - s.z)) }; break; }
  }
  if (!started) check('found a clear approach to the stream bank', false);
  else {
    await tp(page, started.s.x, started.s.z, started.yaw);
    await holdKey(page, 'KeyW', { sim: 1.6, frames: 4 });
    const s = await state(page);
    const sd = streamDistance(s.x, s.z);
    const sd0 = streamDistance(started.s.x, started.s.z);
    check('stream blocks the walker off the bridge, before the water', sd >= 1.85 && sd < sd0 - 1.2, `stopped ${round(sd)}m from the stream centre line (start ${round(sd0)}m); stream edge ~2.05m`);
  }
}

// ---------- Summary ----------
await page.evaluate(() => window.__AETHERISLE__.setQuality('high'));
await ctx.close();
await browser.close();

const failed = results.filter((r) => !r.pass);
console.log('\nSUMMARY', JSON.stringify({ passed: results.length - failed.length, failed: failed.length, total: results.length, errors }));
fs.writeFileSync(`${outDir}/verify-stage2-results.json`, JSON.stringify({ results, errors, data }, null, 2));
if (errors.length || failed.length) process.exit(1);
