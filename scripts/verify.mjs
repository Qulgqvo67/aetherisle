import { chromium } from 'playwright';
import fs from 'node:fs';

// Functional checks for Stage 1: overlay, keys, mouse look, touch, collisions, shore, slope, quality.
// Headless software rendering is slow, so movement tests wait for simulated seconds and rendered frames,
// not wall-clock time. Each frame advances the simulation by at most 0.05 s.
const base = process.env.BASE_URL || 'http://127.0.0.1:3000/';
const outDir = 'out';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_PATH ||
    '/workspace/homes/7ae2d5e74165abb5c3777a86/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome',
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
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

async function open({ width, height, dpr = 1, mobile = false, touch = false, quality = 'high' }) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: dpr,
    isMobile: mobile,
    hasTouch: touch,
  });
  const page = await context.newPage();
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('crash', () => errors.push('PAGE CRASHED'));
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') errors.push(`${msg.type()}: ${msg.text()}`);
  });
  await page.goto(`${base}?quality=${quality}&cb=${Date.now()}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__AETHERISLE__?.ready === true, undefined, { timeout: 180000 });
  await waitSim(page, { frames: 3, sim: 0.15 });
  return { context, page };
}
const state = (page) => page.evaluate(() => window.__AETHERISLE__.getState());

/** Wait until the page has rendered at least `frames` frames and simulated `sim` seconds. */
async function waitSim(page, { frames = 2, sim = 0.2 } = {}) {
  const s0 = await state(page);
  const t0 = Date.now();
  let s = s0;
  while (Date.now() - t0 < 240000) {
    await page.waitForTimeout(60);
    try {
      s = await state(page);
    } catch {
      continue;
    }
    if (s.frames - s0.frames >= frames && s.simTime - s0.simTime >= sim) return s;
  }
  throw new Error(`waitSim timeout after frames=${s.frames - s0.frames} sim=${(s.simTime - s0.simTime).toFixed(2)}`);
}

/** Hold a key for a span of simulated time, checking that the camera never sinks. */
async function holdKey(page, code, { sim = 1.0, frames = 4 } = {}, sample = true) {
  let minEye = Infinity;
  await page.keyboard.down(code);
  const s0 = await state(page);
  const t0 = Date.now();
  let s = s0;
  try {
    while (Date.now() - t0 < 240000) {
      await page.waitForTimeout(60);
      try {
        s = await state(page);
      } catch {
        continue;
      }
      if (sample) minEye = Math.min(minEye, s.eyeAboveGround);
      if (s.frames - s0.frames >= frames && s.simTime - s0.simTime >= sim) break;
    }
  } finally {
    await page.keyboard.up(code);
  }
  await waitSim(page, { frames: 2, sim: 0.16 });
  return { minEye, frames: s.frames - s0.frames, sim: s.simTime - s0.simTime };
}

/** Find a collider that can be approached from the south along a clear corridor. */
async function findIsolatedCollider(page, kind, maxDist = 55) {
  return page.evaluate(
    ([k, maxD]) => {
      const api = window.__AETHERISLE__;
      const st = api.getState();
      const list = api.getColliders(k, 3000);
      const all = api.getColliders(undefined, 4000);
      for (const c of list) {
        const d = Math.hypot(c.x - st.x, c.z - st.z);
        if (d > maxD || d < 6) continue;
        if (c.r < 0.45) continue;
        const start = { x: c.x, z: c.z + c.r + 3.4 };
        let clear = true;
        for (const o of all) {
          if (o === c || (o.x === c.x && o.z === c.z && o.kind === c.kind)) continue;
          const cz = Math.min(Math.max(o.z, c.z), start.z);
          const dist = Math.hypot(o.x - c.x, o.z - cz);
          if (dist < o.r + 0.8) {
            clear = false;
            break;
          }
          if (Math.hypot(o.x - start.x, o.z - start.z) < o.r + 0.9) {
            clear = false;
            break;
          }
        }
        if (!clear) continue;
        return { ...c, startX: start.x, startZ: start.z, distFromSpawn: d };
      }
      return null;
    },
    [kind, maxDist],
  );
}

// ============================ Desktop ============================
const desktop = await open({ width: 960, height: 600, quality: 'high' });
const dp = desktop.page;

// 1. Boot state and overlay
let s = await state(dp);
const highInitial = s;
check('desktop boots at high preset', s.ready && s.level === 'high' && s.selectedMode === 'high' && s.touch === false, `level=${s.level} touch=${s.touch}`);
check('enter button is enabled and labeled', await dp.evaluate(() => {
  const b = document.getElementById('enter');
  return Boolean(b && !b.disabled && b.textContent.includes('Step onto the island'));
}));
check('debug overlay is hidden unless ?debug=1', await dp.evaluate(() => document.getElementById('debug').hidden));
check('high tier renders grass, flowers and trees', s.grass.visibleClumps > 5000 && s.flowers.visible > 100 && s.trees.total > 100, `grass=${s.grass.visibleClumps} flowers=${s.flowers.visible} trees=${s.trees.total}`);

// Keys before entering must do nothing.
await dp.keyboard.down('KeyW');
await waitSim(dp, { frames: 6, sim: 0.5 });
await dp.keyboard.up('KeyW');
let sBefore = await state(dp);
check('input is ignored while the overlay is open', near(sBefore.x, s.x, 0.01) && near(sBefore.z, s.z, 0.01), `x=${round(sBefore.x)} z=${round(sBefore.z)}`);

// Quality chips are interactive before entry; restore high.
const sHigh0 = await state(dp);
await dp.click('.quality-chip[data-quality="low"]');
await waitSim(dp, { frames: 6, sim: 0.3 });
const lowPre = await state(dp);
await dp.click('.quality-chip[data-quality="high"]');
await waitSim(dp, { frames: 6, sim: 0.3 });
const highBack = await state(dp);
check('quality chips switch tier from the entry screen', lowPre.level === 'low' && !lowPre.bloom && highBack.level === 'high' && highBack.bloom, `low blooms=${lowPre.bloom} pr=${round(lowPre.pixelRatio)}; high blooms=${highBack.bloom} pr=${round(highBack.pixelRatio)}`);
check('high tier reports bloom and full grass budget', highBack.grass.budget === 24000 && highBack.bloom === true, `budget=${highBack.grass.budget}`);

await dp.click('#enter');
await dp.waitForFunction(() => document.getElementById('overlay').classList.contains('is-leaving'));
await dp.waitForTimeout(1000); // hint fades in 900 ms after entry (wall-clock timer, hides after 6 s)
const hintOnDesk = await dp.evaluate(() => {
  const h = document.getElementById('hint');
  return { on: h.classList.contains('is-on'), text: h.textContent };
});
s = await state(dp);
const overlayGone = await dp.evaluate(() => {
  const o = document.getElementById('overlay');
  const cs = getComputedStyle(o);
  return { leaving: o.classList.contains('is-leaving'), pe: cs.pointerEvents };
});
check('overlay leaves and releases input after Enter', s.started && overlayGone.leaving && overlayGone.pe === 'none', JSON.stringify(overlayGone));
check('desktop hint is shown after entry', hintOnDesk.on && hintOnDesk.text.includes('WASD'), hintOnDesk.text);

// Software rendering is slow, so use a smaller viewport for the long interaction tests.
await dp.setViewportSize({ width: 640, height: 420 });
await dp.waitForTimeout(250);

// 2. Drop to low tier so software rendering can advance simulated time for the interaction tests.
await dp.evaluate(() => window.__AETHERISLE__.setQuality('low'));
await waitSim(dp, { frames: 8, sim: 0.5 });
const lowRun = await state(dp);
check('runtime switch to low drops bloom and lowers grass budget', lowRun.level === 'low' && !lowRun.bloom && lowRun.grass.budget === 4000 && lowRun.pixelRatio <= 1.25 + 1e-6, `tris=${Math.round(lowRun.triangles / 1000)}k pr=${round(lowRun.pixelRatio)} grass=${lowRun.grass.budget}`);
await dp.evaluate(() => window.__AETHERISLE__.teleport(26, 132, 0.04, -0.045));
await waitSim(dp, { frames: 3, sim: 0.15 });

// 3. Desktop keyboard movement
const p0 = await state(dp);
const walkRes = await holdKey(dp, 'KeyW', { sim: 1.0 });
const p1 = await state(dp);
const moved = Math.hypot(p1.x - p0.x, p1.z - p0.z);
check('W walks forward along the view direction', p1.z < p0.z - 2.2 && moved > 2.5 && moved < 5.6, `moved=${round(moved)}m dz=${round(p1.z - p0.z)} in sim ${round(walkRes.sim)}s / ${walkRes.frames} frames`);
check('camera stays above ground while walking', walkRes.minEye >= 1.2 && near(p1.cameraY, p1.eyeY, 0.001), `minEye=${round(walkRes.minEye)}`);

const pStrafe0 = await state(dp);
await holdKey(dp, 'KeyD', { sim: 0.8 });
const pStrafe1 = await state(dp);
check('D strafes right', pStrafe1.x > pStrafe0.x + 1.6, `dx=${round(pStrafe1.x - pStrafe0.x)}`);

await dp.keyboard.down('ShiftLeft');
const pHurry0 = await state(dp);
const hurryRes = await holdKey(dp, 'KeyW', { sim: 0.8 }, false);
await dp.keyboard.up('ShiftLeft');
const pHurry1 = await state(dp);
const hurryDist = Math.hypot(pHurry1.x - pHurry0.x, pHurry1.z - pHurry0.z);
check('Shift hurries', hurryDist > 3.3 && hurryDist / Math.max(hurryRes.sim, 0.01) > 4.9, `moved=${round(hurryDist)}m in sim ${round(hurryRes.sim)}s`);

// 4. Mouse drag look
await dp.evaluate(() => window.__AETHERISLE__.teleport(26, 132, 0.04, -0.045));
await waitSim(dp, { frames: 3, sim: 0.1 });
const m0 = await state(dp);
await dp.mouse.move(240, 240);
await dp.mouse.down();
await dp.mouse.move(460, 150, { steps: 12 });
await dp.mouse.up();
await dp.waitForTimeout(200);
const m1 = await state(dp);
check('mouse drag turns the view', near(m1.yaw - m0.yaw, -220 * 0.0026, 0.02) && near(m1.pitch - m0.pitch, 90 * 0.0024, 0.02), `dyaw=${round(m1.yaw - m0.yaw, 3)} dpitch=${round(m1.pitch - m0.pitch, 3)}`);
check('mouse drag does not move the walker', near(m1.x, m0.x, 0.01) && near(m1.z, m0.z, 0.01));

// Drag far upward twice: pitch must clamp at the zenith limit.
for (let i = 0; i < 2; i++) {
  await dp.mouse.move(320, 400);
  await dp.mouse.down();
  await dp.mouse.move(320, 20, { steps: 16 });
  await dp.mouse.up();
}
await dp.waitForTimeout(200);
const mClamp = await state(dp);
check('look pitch clamps near straight up', mClamp.pitch <= 1.5151 && mClamp.pitch > 1.4, `pitch=${round(mClamp.pitch, 3)}`);
await dp.evaluate(() => window.__AETHERISLE__.setView(0.04, 1.505));
await waitSim(dp, { frames: 4, sim: 0.2 });
await dp.screenshot({ path: `${outDir}/10-sky-up-stability-a.png` });
await waitSim(dp, { frames: 5, sim: 0.6 });
await dp.screenshot({ path: `${outDir}/10-sky-up-stability-b.png` });
const mUp = await state(dp);
check('straight-up view holds its pose without errors', near(mUp.pitch, 1.505, 0.001) && near(mUp.yaw, 0.04, 0.001) && Number.isFinite(mUp.cameraY), `pitch=${round(mUp.pitch, 3)} yaw=${round(mUp.yaw, 3)} camY=${round(mUp.cameraY)}`);
await dp.evaluate(() => window.__AETHERISLE__.teleport(26, 132, 0.04, -0.045));
await waitSim(dp, { frames: 2, sim: 0.1 });

// 5. Tree collision
const tree = await findIsolatedCollider(dp, 'tree');
check('found an isolated tree trunk to test', Boolean(tree), tree ? `tree at (${round(tree.x)}, ${round(tree.z)}) r=${round(tree.r)}` : '');
if (tree) {
  await dp.evaluate(([x, z]) => window.__AETHERISLE__.teleport(x, z, 0, 0), [tree.startX, tree.startZ]);
  await waitSim(dp, { frames: 2, sim: 0.1 });
  const tStart = await state(dp);
  const tWalk = await holdKey(dp, 'KeyW', { sim: 1.3 });
  const tEnd = await state(dp);
  const dist = Math.hypot(tEnd.x - tree.x, tEnd.z - tree.z);
  const advanced = Math.hypot(tEnd.x - tStart.x, tEnd.z - tStart.z);
  check('tree trunk blocks forward walking at its visible surface', dist >= tree.r + 0.34 && dist <= tree.r + 0.8 && advanced > 2.2, `stopped ${round(dist)}m from center (r+player=${round(tree.r + 0.36)}), advanced ${round(advanced)}m`);
  check('camera stays above ground against the trunk', tWalk.minEye >= 1.2, `minEye=${round(tWalk.minEye)}`);
}

// 6. Rock collision
const rock = await findIsolatedCollider(dp, 'rock');
check('found an isolated boulder to test', Boolean(rock), rock ? `rock at (${round(rock.x)}, ${round(rock.z)}) r=${round(rock.r)}` : '');
if (rock) {
  await dp.evaluate(([x, z]) => window.__AETHERISLE__.teleport(x, z, 0, 0), [rock.startX, rock.startZ]);
  await waitSim(dp, { frames: 2, sim: 0.1 });
  const rStart = await state(dp);
  const rWalk = await holdKey(dp, 'KeyW', { sim: 1.3 });
  const rEnd = await state(dp);
  const dist = Math.hypot(rEnd.x - rock.x, rEnd.z - rock.z);
  const advanced = Math.hypot(rEnd.x - rStart.x, rEnd.z - rStart.z);
  check('boulder blocks forward walking at its footprint', dist >= rock.r + 0.34 && dist <= rock.r + 0.9 && advanced > 2.2, `stopped ${round(dist)}m from center (r+player=${round(rock.r + 0.36)}), advanced ${round(advanced)}m`);
  check('camera stays above ground against the boulder', rWalk.minEye >= 1.2, `minEye=${round(rWalk.minEye)}`);
}

// 7. Shore / water limit
await dp.evaluate(() => window.__AETHERISLE__.teleport(20, 287, Math.PI, -0.08));
await waitSim(dp, { frames: 2, sim: 0.1 });
const wWalk = await holdKey(dp, 'KeyW', { sim: 2.4 });
const wEnd = await state(dp);
check('walker stops at the shoreline instead of entering deep water', wEnd.groundY >= -0.56 && wEnd.groundY <= 0.3 && wEnd.z > 291.6 && wEnd.z < 293.4, `groundY=${round(wEnd.groundY)} at (${round(wEnd.x)}, ${round(wEnd.z)})`);
check('camera stays above ground at the shore', wWalk.minEye >= 1.2, `minEye=${round(wWalk.minEye)}`);
await dp.screenshot({ path: `${outDir}/11-shore-stop.png` });

// 8. Steep ridge face
await dp.evaluate(() => window.__AETHERISLE__.teleport(-22, -112, 0.0, 0.06));
await waitSim(dp, { frames: 2, sim: 0.1 });
const sWalk = await holdKey(dp, 'KeyW', { sim: 2.2 });
const sEnd = await state(dp);
check('steep ridge face blocks climbing', sEnd.z > -119.5 && sEnd.z < -113.2, `z=${round(sEnd.z)} groundY=${round(sEnd.groundY)} (moved ${round(-112 - sEnd.z)}m north before the wall)`);
check('camera never sinks into the ridge slope', sWalk.minEye >= 1.2 && Number.isFinite(sWalk.minEye), `minEye=${round(sWalk.minEye)}; groundY=${round(sEnd.groundY)} eyeY=${round(sEnd.eyeY)}`);

// 9. Quality switching while running
await dp.evaluate(() => window.__AETHERISLE__.teleport(26, 132, 0.04, -0.045));
await waitSim(dp, { frames: 3, sim: 0.2 });
const tiers = { low: lowRun };
for (const [level, cap] of [['medium', 1.6], ['high', 2]]) {
  await dp.evaluate((lv) => window.__AETHERISLE__.setQuality(lv), level);
  await waitSim(dp, { frames: 10, sim: 0.5 });
  const q = await state(dp);
  tiers[level] = q;
  check(`API switches to ${level} while running`, q.level === level && q.selectedMode === level && q.pixelRatio <= cap + 1e-6, `level=${q.level} pr=${round(q.pixelRatio)} grass=${q.grass.budget} bloom=${q.bloom}`);
}
const hi0 = await state(dp);
await dp.evaluate(() => window.__AETHERISLE__.setQuality('low'));
await waitSim(dp, { frames: 10, sim: 0.5 });
const lo1 = await state(dp);
await dp.evaluate(() => window.__AETHERISLE__.setQuality('high'));
await waitSim(dp, { frames: 10, sim: 0.5 });
const hi1 = await state(dp);
check('low tier drops bloom and uses fewer triangles than high', !lo1.bloom && hi1.bloom && lo1.triangles < hi0.triangles && tiers.medium.triangles < hi0.triangles, `tris low=${Math.round(lo1.triangles / 1000)}k medium=${Math.round(tiers.medium.triangles / 1000)}k high=${Math.round(hi0.triangles / 1000)}k`);

// 10. Colliders span the island
const span = await dp.evaluate(() => {
  const api = window.__AETHERISLE__;
  const all = api.getColliders(undefined, 4000);
  const xs = all.map((c) => c.x);
  const zs = all.map((c) => c.z);
  return {
    count: all.length,
    trees: all.filter((c) => c.kind === 'tree').length,
    rocks: all.filter((c) => c.kind === 'rock').length,
    minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs),
  };
});
check('collision shapes span the whole playable island', span.maxX - span.minX > 512 && span.maxZ - span.minZ > 512, JSON.stringify({ ...span, minX: round(span.minX, 0), maxX: round(span.maxX, 0), minZ: round(span.minZ, 0), maxZ: round(span.maxZ, 0) }));

// Teleport across the island still renders cleanly.
await dp.evaluate(() => window.__AETHERISLE__.setQuality('low'));
await waitSim(dp, { frames: 6, sim: 0.3 });
await dp.evaluate(() => window.__AETHERISLE__.teleport(-120, 40, 1.2, -0.03));
await waitSim(dp, { frames: 6, sim: 0.5 });
const farState = await state(dp);
check('far side of the island streams grass and stays healthy', farState.grass.visibleClumps > 400 && farState.eyeAboveGround > 1.5 && Number.isFinite(farState.cameraY), `visibleClumps=${farState.grass.visibleClumps} chunks=${farState.grass.chunks} eyeAboveGround=${round(farState.eyeAboveGround)}`);
await dp.evaluate(() => window.__AETHERISLE__.setQuality('high'));

await desktop.context.close();

// ============================ Mobile / touch ============================
const mobile = await open({ width: 390, height: 844, dpr: 3, mobile: true, touch: true, quality: 'medium' });
const mp = mobile.page;
let ms = await state(mp);
check('mobile context is detected as touch', ms.touch === true);
check('phone tier caps pixel ratio (medium cap 1.6)', ms.pixelRatio <= 1.6 + 1e-6 && ms.level === 'medium', `dpr=3 capped to pr=${round(ms.pixelRatio)}`);
const notes = await mp.evaluate(() => ({
  touch: getComputedStyle(document.querySelector('.for-touch')).display,
  desktop: getComputedStyle(document.querySelector('.for-desktop')).display,
  label: document.getElementById('enter-label').textContent.trim(),
}));
check('entry overlay shows the touch instructions on a phone', notes.touch !== 'none' && notes.desktop === 'none', JSON.stringify(notes));

await mp.tap('#enter');
await mp.waitForFunction(() => document.getElementById('overlay').classList.contains('is-leaving'));
await mp.waitForTimeout(1000); // hint fades in 900 ms after entry, hides after 6 s (wall-clock timers)
const hintTouch = await mp.evaluate(() => {
  const h = document.getElementById('hint');
  return { on: h.classList.contains('is-on'), text: h.textContent };
});
check('touch hint appears after entry', hintTouch.on && hintTouch.text.includes('Drag left to walk'), hintTouch.text);
await waitSim(mp, { frames: 3, sim: 0.2 });

// Synthetic multi-touch: one finger on the left joystick, one on the right dragging to look.
await mp.evaluate(() => {
  const layer = document.getElementById('input-layer');
  window.__fire = (type, id, x, y) =>
    layer.dispatchEvent(
      new PointerEvent(type, {
        pointerId: id,
        pointerType: 'touch',
        isPrimary: id === 21,
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        width: 20,
        height: 20,
      }),
    );
});
ms = await state(mp);
await mp.evaluate(() => {
  window.__fire('pointerdown', 21, 92, 636);
  window.__fire('pointermove', 21, 92, 594);
});
await mp.waitForTimeout(120);
const joyOn = await mp.evaluate(() => {
  const j = document.getElementById('joy-base');
  const k = document.getElementById('joy-knob');
  return { on: j.classList.contains('is-on'), left: j.style.left, top: j.style.top, knob: k.style.transform };
});
check('left-side touch shows the joystick under the finger', joyOn.on && joyOn.left === '92px' && joyOn.knob.includes('translate(0px, -42px)'), JSON.stringify(joyOn));

await waitSim(mp, { frames: 5, sim: 0.9 });
const mJoy = await state(mp);
check('joystick walks forward', mJoy.z < ms.z - 1.4 && near(mJoy.x - ms.x, 0, 0.4), `moved dz=${round(mJoy.z - ms.z)}m dx=${round(mJoy.x - ms.x)}m`);

await mp.evaluate(() => {
  window.__fire('pointerdown', 22, 300, 420);
  window.__fire('pointermove', 22, 350, 390);
});
await waitSim(mp, { frames: 4, sim: 0.5 });
const mBoth = await state(mp);
const expDYaw = -50 * 0.0047;
const expDPitch = 30 * 0.0043;
check('right-side touch drag turns the view', near(mBoth.yaw - mJoy.yaw, expDYaw, 0.03) && near(mBoth.pitch - mJoy.pitch, expDPitch, 0.03), `dyaw=${round(mBoth.yaw - mJoy.yaw, 3)} (exp ${round(expDYaw, 3)}) dpitch=${round(mBoth.pitch - mJoy.pitch, 3)} (exp ${round(expDPitch, 3)})`);
check('walking continues while the second finger looks', mBoth.z < mJoy.z - 0.7, `dz=${round(mBoth.z - mJoy.z)}m during look`);

await mp.evaluate(() => {
  window.__fire('pointerup', 21, 92, 594);
  window.__fire('pointerup', 22, 350, 390);
});
await waitSim(mp, { frames: 3, sim: 0.25 });
const mRel = await state(mp);
const joyOff = await mp.evaluate(() => !document.getElementById('joy-base').classList.contains('is-on'));
check('releasing touches hides the joystick', joyOff);
await waitSim(mp, { frames: 3, sim: 0.35 });
const mStop = await state(mp);
check('walker stops after release', Math.hypot(mStop.x - mRel.x, mStop.z - mRel.z) < 0.15, `drift=${round(Math.hypot(mStop.x - mRel.x, mStop.z - mRel.z))}m`);
check('camera stays above ground through touch movement', mStop.eyeAboveGround >= 1.2 && near(mStop.cameraY, mStop.eyeY, 0.001), `eyeAboveGround=${round(mStop.eyeAboveGround)}`);

await mobile.context.close();

await browser.close();

const failed = results.filter((r) => !r.pass);
console.log('\nSUMMARY', JSON.stringify({ passed: results.length - failed.length, failed: failed.length, errors }));
fs.writeFileSync(`${outDir}/verify-results.json`, JSON.stringify({ results, errors }, null, 2));
if (errors.length || failed.length) process.exit(1);
