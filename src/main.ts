import './style.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { CollisionWorld, type ColliderKind } from './game/collision';
import { FirstPersonControls, EYE_HEIGHT } from './game/controls';
import { FlowerSystem } from './game/flowers';
import { GrassSystem, type Exclusion } from './game/grass';
import { nextFrame } from './game/noise';
import { AdaptiveResolution, AutoGovernor, QUALITY, detectQuality, type QualityLevel, type QualitySettings } from './game/quality';
import { RockSystem } from './game/rocks';
import { FOG_DENSITY, createCloudTexture, createLights, createSky, type SkyRig, type SunRig } from './game/sky';
import { SPAWN, buildTerrain, createHeightLookupTexture, createTerrainMaterial } from './game/terrain';
import { TreeSystem } from './game/trees';
import { VillageSystem } from './game/village';
import { createWater, type WaterRig } from './game/water';

// ---------- DOM ----------

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const canvas = el<HTMLCanvasElement>('scene');
const overlay = el<HTMLElement>('overlay');
const enterBtn = el<HTMLButtonElement>('enter');
const enterLabel = el<HTMLElement>('enter-label');
const loadFill = el<HTMLElement>('load-fill');
const loadText = el<HTMLElement>('load-text');
const hintEl = el<HTMLElement>('hint');
const debugEl = el<HTMLElement>('debug');
const inputLayer = el<HTMLElement>('input-layer');
const joyBase = el<HTMLElement>('joy-base');
const joyKnob = el<HTMLElement>('joy-knob');
const chips = Array.from(document.querySelectorAll<HTMLButtonElement>('.quality-chip'));

const params = new URLSearchParams(window.location.search);
const debugOn = params.get('debug') === '1';
const forcedParam = params.get('quality');
const forcedLevel = forcedParam === 'low' || forcedParam === 'medium' || forcedParam === 'high' ? forcedParam : null;

type QualityMode = 'auto' | QualityLevel;
let selectedMode: QualityMode = forcedLevel ?? 'auto';
const autoStart = detectQuality();
let currentLevel: QualityLevel = autoStart.level;
let quality: QualitySettings = QUALITY[currentLevel];
let ready = false;

const adaptive = new AdaptiveResolution();
const autoGov = new AutoGovernor();

// ---------- Renderer, scene, camera ----------

let renderer: THREE.WebGLRenderer;
let scene: THREE.Scene;
const camera = new THREE.PerspectiveCamera(64, 1, 0.12, 3600);
let composer: EffectComposer | null = null;
let bloomPass: UnrealBloomPass | null = null;
let currentPr = 1;

let sky: SkyRig;
let water: WaterRig;
let lights: SunRig;
let collision: CollisionWorld;
let village: VillageSystem;
let rocks: RockSystem;
let trees: TreeSystem;
let flowers: FlowerSystem;
let grass: GrassSystem;
let controls: FirstPersonControls;

const timeUniform = { value: 0 };
const frustum = new THREE.Frustum();
const projScreen = new THREE.Matrix4();
const forward = new THREE.Vector3();
const focus = new THREE.Vector3();
const playerPos = new THREE.Vector3();
const tmpColor = new THREE.Color();

let fpsEma = 60;
let debugTimer = 0;
let framesRendered = 0;
let hintTimer = 0;
let hintHideTimer = 0;
let started = false;
let lastEvictCell = -9999;
let lastPlayerX = 0;
let lastPlayerZ = 0;

// Small life: a handful of birds circling the island.
const birdMeshes: THREE.Mesh[] = [];
const birdData: { angle: number; radius: number; height: number; speed: number }[] = [];
// Small life: a few smoke puffs drifting up from village chimneys.
const smokeMeshes: THREE.Mesh[] = [];
const smokeData: { x: number; z: number; baseY: number; phase: number }[] = [];

// ---------- Quality + size plumbing ----------

function viewportFov(): number {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  if (aspect < 0.75) return 70;
  if (aspect > 1.9) return 60;
  return 64;
}

function targetPixelRatio(): number {
  const device = Math.min(window.devicePixelRatio || 1, quality.dprCap);
  return Math.max(0.5, device * adaptive.scale);
}

function applyPixelRatio(pr: number): void {
  currentPr = pr;
  const w = window.innerWidth;
  const h = Math.max(1, window.innerHeight);
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h, false);
  if (composer) {
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
  }
}

function disposeComposer(): void {
  if (composer) {
    composer.dispose();
    composer = null;
    bloomPass = null;
  }
}

function rebuildComposer(): void {
  disposeComposer();
  if (!quality.bloom) return;
  composer = new EffectComposer(renderer);
  composer.setPixelRatio(currentPr);
  composer.setSize(window.innerWidth, Math.max(1, window.innerHeight));
  composer.addPass(new RenderPass(scene, camera));
  bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    quality.bloomStrength,
    quality.bloomRadius,
    quality.bloomThreshold,
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
}

function onResize(): void {
  if (!renderer) return;
  const w = window.innerWidth;
  const h = Math.max(1, window.innerHeight);
  camera.aspect = w / h;
  camera.fov = viewportFov();
  camera.updateProjectionMatrix();
  applyPixelRatio(targetPixelRatio());
}

function updateChipState(): void {
  for (const chip of chips) {
    chip.classList.toggle('is-active', chip.dataset.quality === selectedMode);
  }
}

function setQualityMode(mode: QualityMode): void {
  selectedMode = mode;
  const level: QualityLevel = mode === 'auto' ? detectQuality().level : mode;
  const changed = level !== currentLevel;
  currentLevel = level;
  quality = QUALITY[level];
  updateChipState();
  if (!ready) return;

  adaptive.reset(1);
  autoGov.reset();
  lights.applyQuality(quality.shadowMapSize, quality.shadowRange);
  if (scene.fog instanceof THREE.FogExp2) scene.fog.density = FOG_DENSITY * quality.fogDensityScale;
  disposeComposer();
  applyPixelRatio(targetPixelRatio());
  rebuildComposer();

  village.setQuality(quality);
  trees.setQuality(quality);
  flowers.setQuality(quality);
  grass.setQuality(quality);
  if (changed) grass.reset();
  water.setQuality(currentLevel);
  village.update(controls.x, controls.eyeY, controls.z, controls.yaw, true);
  trees.update(camera.position, true);
  flowers.update(camera.position, true);
  if (grass) grass.loadNear(controls.x, controls.z, 6);
}

// ---------- Loading overlay helpers ----------

function setProgress(frac: number, label: string): void {
  loadFill.style.width = `${Math.max(3, Math.min(100, Math.round(frac * 100)))}%`;
  loadText.textContent = label;
}

async function preloadGrass(): Promise<void> {
  let guard = 0;
  let built = 1;
  while (built > 0 && guard < 80) {
    guard++;
    built = grass.loadNear(SPAWN.x, SPAWN.z, 1);
    setProgress(Math.min(0.975, 0.76 + guard * 0.011), 'Sowing the tall grass');
    await nextFrame();
  }
}

// ---------- Enter island ----------

function showHint(show: boolean): void {
  hintEl.classList.toggle('is-on', show);
}

function enterIsland(): void {
  if (!ready || started) return;
  started = true;
  overlay.classList.add('is-leaving');
  controls.setStarted(true);
  enterBtn.blur();
  adaptive.reset(1);
  showHint(false);
  window.clearTimeout(hintTimer);
  window.clearTimeout(hintHideTimer);
  hintTimer = window.setTimeout(() => {
    if (started) {
      showHint(true);
      hintHideTimer = window.setTimeout(() => showHint(false), 6000);
    }
  }, 900);
}

// ---------- Main frame ----------

function frame(now: number): void {
  requestAnimationFrame(frame);
  const rawDt = (now - lastTime) / 1000;
  lastTime = now;
  const dt = Math.min(Math.max(rawDt, 0.0005), 0.05);
  const elapsed = timeUniform.value + dt;
  timeUniform.value = elapsed;

  controls.update(dt);
  camera.getWorldDirection(forward);
  sky.update(elapsed, camera.position);
  water.update(elapsed);

  // Animate the small life: birds circle, smoke drifts upward.
  for (let i = 0; i < birdMeshes.length; i++) {
    const b = birdData[i];
    b.angle += b.speed * dt;
    birdMeshes[i].position.set(Math.cos(b.angle) * b.radius, b.height + Math.sin(b.angle * 3) * 2.2, Math.sin(b.angle) * b.radius);
    birdMeshes[i].rotation.y = -b.angle + Math.PI / 2;
  }
  for (let i = 0; i < smokeMeshes.length; i++) {
    const s = smokeData[i];
    const t = (elapsed * 0.18 + s.phase) % 1;
    smokeMeshes[i].position.set(s.x + Math.sin(t * 6.28 + s.phase) * 0.6, s.baseY + t * 6, s.z + Math.cos(t * 6.28 + s.phase) * 0.6);
    const sc = 0.6 + t * 1.6;
    smokeMeshes[i].scale.setScalar(sc);
    (smokeMeshes[i].material as THREE.MeshBasicMaterial).opacity = 0.34 * (1 - t);
  }

  const range = quality.shadowRange;
  focus.set(
    controls.x + forward.x * range * 0.3,
    controls.groundY + 0.4,
    controls.z + forward.z * range * 0.3,
  );
  lights.update(focus, range);

  camera.updateMatrixWorld();
  projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(projScreen);

  playerPos.set(controls.x, controls.eyeY, controls.z);
  village.update(playerPos.x, playerPos.y, playerPos.z, controls.yaw);
  trees.update(playerPos);
  flowers.update(playerPos);
  grass.update(playerPos, frustum, 1);

  if (started) {
    const cell = Math.floor(controls.x / 64) * 1000 + Math.floor(controls.z / 64);
    if (cell !== lastEvictCell) {
      lastEvictCell = cell;
      grass.maybeEvict(playerPos.x, playerPos.z);
    }
    if (adaptive.update(dt)) applyPixelRatio(targetPixelRatio());
    const moved = Math.hypot(controls.x - lastPlayerX, controls.z - lastPlayerZ) > 0.005;
    lastPlayerX = controls.x;
    lastPlayerZ = controls.z;
    if (selectedMode === 'auto') {
      const next = autoGov.update(dt, currentLevel, moved);
      if (next) setQualityMode(next);
    }
  } else {
    lastPlayerX = controls.x;
    lastPlayerZ = controls.z;
  }

  renderer.info.reset();
  if (composer) composer.render(dt);
  else renderer.render(scene, camera);

  framesRendered++;
  const instFps = 1 / Math.max(rawDt, 0.0005);
  fpsEma += (instFps - fpsEma) * 0.05;
  debugTimer += rawDt;
  if (debugTimer > 0.25) {
    debugTimer = 0;
    if (debugOn) updateDebugOverlay();
  }
}

let lastTime = performance.now();

function updateDebugOverlay(): void {
  const info = renderer.info.render;
  debugEl.textContent = [
    `AETHERISLE  stage 5`,
    `fps ${Math.round(fpsEma)}   quality ${currentLevel}   px ${currentPr.toFixed(2)}`,
    `calls ${info.calls}   tris ${(info.triangles / 1000).toFixed(0)}k`,
    `pos ${controls.x.toFixed(1)}, ${controls.z.toFixed(1)}   eye ${controls.eyeY.toFixed(2)}m`,
    `grass ${grass.stats.visibleClumps} in ${grass.stats.visibleChunks} chunks (${grass.stats.chunks} loaded)`,
    `flowers ${flowers.stats.visible}/${flowers.stats.candidates}   trees ${trees.stats.near} near / ${trees.stats.far} far`,
    `boulders ${rocks.placements.length}   boxes ${collision.boxes.length}   shadows ${quality.shadowMapSize}`,
    `houses ${village.stats.houses} (${village.renderer.stats.near} near / ${village.renderer.stats.far} far / ${village.renderer.stats.hidden} hidden)`,
    `village: ${village.stats.lamps} lamps, ${village.stats.lowWalls} wall pieces, ${village.stats.fences} fenced yards`,
  ].join('\n');
}

// ---------- Debug / test API ----------

interface AetherisleApi {
  ready: boolean;
  start: () => void;
  teleport: (x: number, z: number, yaw?: number, pitch?: number) => void;
  setView: (yaw: number, pitch: number) => void;
  setQuality: (mode: QualityMode) => void;
  getState: () => Record<string, unknown>;
  getColliders: (kind?: ColliderKind, limit?: number) => Array<{ x: number; z: number; r: number; kind: ColliderKind; dist: number; tag?: string }>;
  getHouses: () => Array<Record<string, unknown>>;
  getVillages: () => Array<Record<string, unknown>>;
  getProps: () => Record<string, unknown>;
  getBoxes: (kind?: ColliderKind, limit?: number, tag?: string) => Array<{ x: number; z: number; hx: number; hz: number; rot: number; kind: ColliderKind; tag?: string; houseId?: number; dist: number }>;
  getBridge: () => Record<string, unknown>;
  overlaps: (x: number, z: number, r?: number) => boolean;
}

declare global {
  interface Window {
    __AETHERISLE__?: AetherisleApi;
  }
}

function makeApi(): AetherisleApi {
  return {
    get ready() {
      return ready;
    },
    start: () => enterIsland(),
    teleport(x, z, yaw, pitch) {
      if (!controls) return;
      controls.placeAt(x, z, yaw ?? controls.yaw, pitch ?? controls.pitch, true);
      village.update(controls.x, controls.eyeY, controls.z, controls.yaw, true);
      trees.update(camera.position, true);
      flowers.update(camera.position, true);
      grass.maybeEvict(x, z);
    },
    setView(yaw, pitch) {
      if (!controls) return;
      controls.placeAt(controls.x, controls.z, yaw, pitch, true);
    },
    setQuality: (mode) => setQualityMode(mode),
    getState() {
      const info = renderer.info.render;
      return {
        frames: framesRendered,
        simTime: timeUniform.value,
        ready,
        started,
        level: currentLevel,
        selectedMode,
        autoLevel: autoStart.level,
        autoReason: autoStart.reason,
        touch: controls?.isTouch ?? false,
        x: controls?.x ?? 0,
        z: controls?.z ?? 0,
        yaw: controls?.yaw ?? 0,
        pitch: controls?.pitch ?? 0,
        groundY: controls?.groundY ?? 0,
        eyeY: controls?.eyeY ?? 0,
        eyeAboveGround: controls ? controls.eyeY - controls.groundY : 0,
        cameraY: camera.position.y,
        cameraZ: camera.position.z,
        pixelRatio: currentPr,
        calls: info.calls,
        triangles: info.triangles,
        fps: Math.round(fpsEma),
        adaptiveScale: adaptive.scale,
        bloom: Boolean(composer),
        grass: { ...grass.stats, budget: quality.grassBudget, radius: quality.grassRadius },
        flowers: { ...flowers.stats, budget: quality.flowerBudget, radius: quality.flowerRadius },
        trees: { ...trees.stats },
        colliders: collision?.colliders.length ?? 0,
        boxes: collision?.boxes.length ?? 0,
        houses: village?.stats.houses ?? 0,
        village: village?.getSummary() ?? null,
        rocks: rocks?.placements.length ?? 0,
        flowerCandidates: flowers?.stats.candidates ?? 0,
      };
    },
    getColliders(kind, limit = 30) {
      if (!collision || !controls) return [];
      const list = collision.colliders
        .filter((c) => !kind || c.kind === kind)
        .map((c) => ({ x: c.x, z: c.z, r: c.r, kind: c.kind, tag: c.tag, dist: Math.hypot(c.x - controls.x, c.z - controls.z) }))
        .sort((a, b) => a.dist - b.dist)
        .slice(0, limit);
      return list;
    },
    getHouses() {
      return village ? village.getHousesForApi() : [];
    },
    getVillages() {
      return village ? (village.villages as unknown as Array<Record<string, unknown>>) : [];
    },
    getProps() {
      return village ? village.getPropsForApi() : {};
    },
    getBoxes(kind, limit = 40, tag) {
      if (!collision || !controls) return [];
      return collision.boxes
        .filter((b) => (!kind || b.kind === kind) && (!tag || b.tag === tag))
        .map((b) => ({ x: b.x, z: b.z, hx: b.hx, hz: b.hz, rot: b.rot, kind: b.kind, tag: b.tag, houseId: b.houseId, dist: Math.hypot(b.x - controls.x, b.z - controls.z) }))
        .sort((a, b) => a.dist - b.dist)
        .slice(0, limit);
    },
    getBridge() {
      return village ? (village.getPropsForApi().bridge as Record<string, unknown>) : {};
    },
    overlaps(x, z, r = 0.36) {
      return collision ? collision.overlaps(x, z, r) : false;
    },
  };
}

// ---------- Boot ----------

async function boot(): Promise<void> {
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
  } catch (err) {
    console.error('Aetherisle could not create a WebGL 2 renderer.', err);
    enterLabel.textContent = 'WebGL 2 is needed to open the island';
    loadText.textContent = 'This browser or device does not offer WebGL 2';
    loadFill.style.width = '100%';
    overlay.classList.add('is-ready');
    return;
  }

  renderer.info.autoReset = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  scene = new THREE.Scene();
  scene.background = new THREE.Color('#cfe5ee');

  // Birds: a few dark V-shapes circling above the island.
  for (let i = 0; i < 6; i++) {
    const g = new THREE.BufferGeometry();
    const v = new Float32Array([0, 0, 0, 0.9, -0.12, 0.35, 0.9, -0.12, -0.35]);
    g.setAttribute('position', new THREE.BufferAttribute(v, 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#2a2a2a', side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
    m.frustumCulled = false;
    scene.add(m);
    birdMeshes.push(m);
    birdData.push({ angle: i * 1.05, radius: 110 + (i % 3) * 55, height: 46 + (i % 4) * 7, speed: 0.04 + (i % 3) * 0.015 });
  }
  // Smoke puffs: a handful of soft spheres above a few village chimneys.
  const smokeSpots = [
    { x: 28, z: -34 }, { x: 40, z: -46 }, { x: 100, z: 118 }, { x: 112, z: 130 },
    { x: -88, z: 148 }, { x: -98, z: 162 }, { x: 24, z: 124 }, { x: 56, z: 108 },
  ];
  for (let i = 0; i < smokeSpots.length; i++) {
    const sp = smokeSpots[i];
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 8, 6),
      new THREE.MeshBasicMaterial({ color: '#d8d8d8', transparent: true, opacity: 0.32, depthWrite: false }),
    );
    m.frustumCulled = false;
    scene.add(m);
    smokeMeshes.push(m);
    smokeData.push({ x: sp.x, z: sp.z, baseY: 9 + (i % 3), phase: i * 0.7 });
  }
  scene.fog = new THREE.FogExp2(0xcfe5ee, FOG_DENSITY * quality.fogDensityScale);

  camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
  camera.fov = viewportFov();
  camera.updateProjectionMatrix();

  if (debugOn) debugEl.hidden = false;
  updateChipState();
  setProgress(0.05, 'Shaping the sky');
  await nextFrame();

  const cloudTexture = createCloudTexture(renderer);
  sky = createSky(cloudTexture);
  scene.add(sky.mesh);
  lights = createLights(scene, quality.shadowMapSize, quality.shadowRange);

  setProgress(0.13, 'Raising the island');
  await nextFrame();
  const terrain = buildTerrain(createTerrainMaterial());
  scene.add(terrain);

  setProgress(0.3, 'Filling the sea');
  await nextFrame();
  const heightLookup = createHeightLookupTexture(224);
  water = createWater(heightLookup, cloudTexture, currentLevel);
  scene.add(water.mesh);

  collision = new CollisionWorld();
  const exclusions: Exclusion[] = [];

  setProgress(0.42, 'Raising the villages');
  await nextFrame();
  village = new VillageSystem(collision, exclusions, quality, timeUniform, cloudTexture);
  scene.add(village.group);

  setProgress(0.5, 'Placing mossy boulders');
  await nextFrame();
  rocks = new RockSystem(collision, exclusions);
  scene.add(rocks.group);

  setProgress(0.56, 'Growing the trees');
  await nextFrame();
  trees = new TreeSystem(
    quality,
    timeUniform,
    collision,
    exclusions,
    village.treeSpots.map((t) => [t.x, t.z, t.variant, t.scale, t.yaw] as [number, number, number, number, number]),
  );
  scene.add(trees.group);

  setProgress(0.64, 'Scattering wildflowers');
  await nextFrame();
  flowers = new FlowerSystem(quality, timeUniform, exclusions);
  scene.add(flowers.group);

  setProgress(0.75, 'Sowing the tall grass');
  await nextFrame();
  grass = new GrassSystem(quality, timeUniform, exclusions);
  scene.add(grass.group);

  controls = new FirstPersonControls(camera, collision, inputLayer, joyBase, joyKnob);
  controls.onFirstInput = () => showHint(false);
  hintEl.textContent = controls.isTouch
    ? 'Drag left to walk  ·  Drag right to look'
    : 'WASD or arrows to walk  ·  Drag to look  ·  Shift to hurry';

  await preloadGrass();

  // Initial warm-up for the village and vegetation systems at the start view.
  playerPos.set(controls.x, controls.eyeY, controls.z);
  village.update(controls.x, controls.eyeY, controls.z, controls.yaw, true);
  trees.update(playerPos, true);
  flowers.update(playerPos, true);
  camera.updateMatrixWorld();
  projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(projScreen);
  grass.update(playerPos, frustum, 0);

  currentPr = targetPixelRatio();
  applyPixelRatio(currentPr);
  rebuildComposer();

  for (const chip of chips) {
    chip.addEventListener('click', () => {
      if (!ready) return;
      const value = chip.dataset.quality as QualityMode | undefined;
      if (value) setQualityMode(value);
    });
  }
  enterBtn.addEventListener('click', enterIsland);

  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => {
    window.setTimeout(onResize, 120);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) lastTime = performance.now();
  });

  setProgress(1, 'The island is ready');
  enterBtn.disabled = false;
  enterLabel.textContent = 'Step onto the island';
  overlay.classList.add('is-ready');
  ready = true;

  window.__AETHERISLE__ = makeApi();
  lastTime = performance.now();
  requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error('Aetherisle failed to start:', err);
  enterLabel.textContent = 'The island could not load';
  loadText.textContent = err instanceof Error ? err.message : 'Unknown error';
  overlay.classList.add('is-ready');
});
