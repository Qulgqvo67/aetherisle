import * as THREE from 'three';

// ---------- Canvas + texture helpers ----------

function noise2(x: number, y: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function fbm(x: number, y: number, oct = 4): number {
  let v = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    v += a * noise2(x * f, y * f);
    a *= 0.5;
    f *= 2;
  }
  return v;
}

const cache = new Map<string, THREE.Texture>();

export function makeCanvasTexture(
  key: string,
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  normal = false,
): THREE.Texture {
  const full = key + (normal ? ':n' : ':c');
  const hit = cache.get(full);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = normal ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  cache.set(full, tex);
  return tex;
}

// ---------- Drawers ----------

function fillBase(ctx: CanvasRenderingContext2D, size: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size, size);
}

function plaster(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#f0e6d2');
  // subtle grain
  for (let i = 0; i < size * size * 0.02; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const v = 230 + Math.random() * 20;
    ctx.fillStyle = `rgba(${v},${v - 5},${v - 12},0.35)`;
    ctx.fillRect(x, y, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  // faint plaster trowel marks
  ctx.strokeStyle = 'rgba(180,170,150,0.18)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 12; i++) {
    ctx.beginPath();
    ctx.moveTo(Math.random() * size, Math.random() * size);
    ctx.lineTo(Math.random() * size, Math.random() * size);
    ctx.stroke();
  }
}

function stoneBlocks(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#b8ad96');
  const block = size / 4;
  ctx.strokeStyle = 'rgba(70,64,55,0.55)';
  ctx.lineWidth = 2;
  for (let y = 0; y < size; y += block) {
    for (let x = 0; x < size; x += block) {
      const off = (Math.floor(y / block) % 2) * (block / 2);
      const bx = x + off;
      if (bx + block > size) continue;
      const v = 150 + Math.random() * 40;
      ctx.fillStyle = `rgb(${v + 10},${v},${v - 15})`;
      ctx.fillRect(bx + 2, y + 2, block - 4, block - 4);
      ctx.strokeRect(bx + 2, y + 2, block - 4, block - 4);
    }
  }
}

function brick(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#a06a52');
  const bh = size / 8;
  const bw = size / 3;
  ctx.strokeStyle = 'rgba(60,40,32,0.6)';
  ctx.lineWidth = 1.5;
  for (let row = 0; row < size / bh; row++) {
    const off = (row % 2) * (bw / 2);
    for (let x = -bw; x < size + bw; x += bw) {
      const bx = x + off;
      const by = row * bh;
      const v = 150 + Math.random() * 30;
      ctx.fillStyle = `rgb(${v + 12},${v - 8},${v - 22})`;
      ctx.fillRect(bx + 1.5, by + 1.5, bw - 3, bh - 3);
    }
    // mortar horizontal
    ctx.fillStyle = 'rgba(90,80,70,0.5)';
    ctx.fillRect(0, row * bh - 1, size, 2);
  }
}

function timber(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#8a6847');
  const plankW = size / 5;
  for (let i = 0; i < 5; i++) {
    const x = i * plankW;
    const v = 120 + Math.random() * 30;
    ctx.fillStyle = `rgb(${v + 15},${v - 5},${v - 20})`;
    ctx.fillRect(x + 1, 0, plankW - 2, size);
    // grain
    ctx.strokeStyle = `rgba(${v - 30},${v - 40},${v - 50},0.5)`;
    ctx.lineWidth = 1;
    for (let g = 0; g < 8; g++) {
      const gx = x + Math.random() * (plankW - 4) + 2;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx + (Math.random() - 0.5) * 4, size);
      ctx.stroke();
    }
    // joint
    ctx.fillStyle = 'rgba(50,35,25,0.6)';
    ctx.fillRect(x + plankW - 1.5, 0, 1.5, size);
  }
}

function siding(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#d8c8a8');
  const rowH = size / 10;
  for (let r = 0; r < 10; r++) {
    const y = r * rowH;
    const v = 200 + Math.random() * 25;
    ctx.fillStyle = `rgb(${v + 8},${v},${v - 12})`;
    ctx.fillRect(0, y + 1, size, rowH - 2);
    ctx.fillStyle = 'rgba(90,80,70,0.45)';
    ctx.fillRect(0, y + rowH - 2, size, 2);
  }
}

function stoneBase(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#7a7468');
  const s = size / 6;
  for (let y = 0; y < size; y += s) {
    for (let x = 0; x < size; x += s) {
      const off = (Math.floor(y / s) % 2) * (s / 2);
      const bx = x + off;
      if (bx + s > size) continue;
      const v = 95 + Math.random() * 30;
      ctx.fillStyle = `rgb(${v + 5},${v},${v - 3})`;
      ctx.fillRect(bx + 1, y + 1, s - 2, s - 2);
      ctx.strokeStyle = 'rgba(40,38,35,0.6)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx + 1, y + 1, s - 2, s - 2);
    }
  }
}

function roofClay(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#b85a3a');
  const rowH = size / 6;
  for (let r = 0; r < 6; r++) {
    const y = r * rowH;
    for (let x = 0; x < size; x += size / 8) {
      const v = 170 + Math.random() * 35;
      ctx.fillStyle = `rgb(${v + 10},${v - 25},${v - 45})`;
      ctx.fillRect(x + 1, y + 2, size / 8 - 2, rowH - 4);
    }
    // groove
    ctx.fillStyle = 'rgba(60,30,20,0.55)';
    ctx.fillRect(0, y + rowH - 2, size, 2);
  }
}

function roofSlate(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#5a6878');
  const rowH = size / 7;
  for (let r = 0; r < 7; r++) {
    const y = r * rowH;
    const off = (r % 2) * (size / 12);
    for (let x = -size / 12; x < size + size / 12; x += size / 6) {
      const bx = x + off;
      const v = 70 + Math.random() * 30;
      ctx.fillStyle = `rgb(${v + 5},${v + 12},${v + 20})`;
      ctx.fillRect(bx + 1, y + 1, size / 6 - 2, rowH - 2);
      ctx.strokeStyle = 'rgba(30,35,45,0.5)';
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 1, y + 1, size / 6 - 2, rowH - 2);
    }
    ctx.fillStyle = 'rgba(40,45,55,0.4)';
    ctx.fillRect(0, y + rowH - 1, size, 1.5);
  }
}

function roofShingle(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#8a6a4a');
  const rowH = size / 6;
  for (let r = 0; r < 6; r++) {
    const y = r * rowH;
    for (let x = 0; x < size; x += size / 7) {
      const v = 120 + Math.random() * 35;
      ctx.fillStyle = `rgb(${v + 8},${v - 5},${v - 20})`;
      // curved bottom
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + size / 7, y);
      ctx.lineTo(x + size / 7, y + rowH - 2);
      ctx.quadraticCurveTo(x + size / 14, y + rowH + 2, x, y + rowH - 2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(60,45,30,0.45)';
    ctx.fillRect(0, y + rowH - 2, size, 2);
  }
}

function roofThatch(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#c9a35a');
  // straw strokes
  for (let i = 0; i < 400; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const v = 180 + Math.random() * 40;
    ctx.strokeStyle = `rgba(${v},${v - 20},${v - 50},0.4)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (Math.random() - 0.5) * 6, y + 8 + Math.random() * 6);
    ctx.stroke();
  }
  // horizontal bands
  const rowH = size / 5;
  for (let r = 1; r < 5; r++) {
    ctx.fillStyle = 'rgba(90,70,40,0.35)';
    ctx.fillRect(0, r * rowH, size, 2);
  }
}

function woodGrain(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#7b5a3b');
  for (let i = 0; i < 14; i++) {
    const x = (i / 14) * size;
    const w = size / 14;
    const v = 100 + Math.random() * 40;
    ctx.fillStyle = `rgb(${v + 10},${v - 5},${v - 20})`;
    ctx.fillRect(x + 1, 0, w - 2, size);
  }
  // grain lines
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    ctx.strokeStyle = 'rgba(60,40,25,0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + 4, y + 20, x - 3, y + 40, x + 2, y + size);
    ctx.stroke();
  }
}

function paintedWood(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#d8c4a0');
  // smooth with subtle brush strokes
  for (let i = 0; i < 20; i++) {
    ctx.fillStyle = `rgba(240,230,210,${0.05 + Math.random() * 0.08})`;
    ctx.fillRect(0, Math.random() * size, size, 2 + Math.random() * 4);
  }
}

function stoneGeneric(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#9a9486');
  const s = size / 5;
  for (let y = 0; y < size; y += s) {
    for (let x = 0; x < size; x += s) {
      const off = (Math.floor(y / s) % 2) * (s / 2);
      const bx = x + off;
      if (bx + s > size) continue;
      const v = 120 + Math.random() * 40;
      ctx.fillStyle = `rgb(${v + 2},${v},${v - 2})`;
      ctx.fillRect(bx + 1.5, y + 1.5, s - 3, s - 3);
      ctx.strokeStyle = 'rgba(55,52,48,0.5)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx + 1.5, y + 1.5, s - 3, s - 3);
    }
  }
}

function cobble(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#a89e8a');
  // rounded cobbles
  const n = 40;
  for (let i = 0; i < n; i++) {
    const cx = Math.random() * size;
    const cy = Math.random() * size;
    const r = 6 + Math.random() * 7;
    const v = 130 + Math.random() * 40;
    ctx.fillStyle = `rgb(${v + 2},${v},${v - 3})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r, r * (0.7 + Math.random() * 0.3), Math.random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,55,48,0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  // mortar gaps
  ctx.fillStyle = 'rgba(70,65,58,0.35)';
  for (let i = 0; i < 6; i++) {
    ctx.fillRect(0, (i / 6) * size, size, 1.5);
    ctx.fillRect((i / 6) * size, 0, 1.5, size);
  }
}

function dirt(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#b8a888');
  // variation
  for (let i = 0; i < 200; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const v = 150 + Math.random() * 40;
    ctx.fillStyle = `rgba(${v - 10},${v - 20},${v - 35},0.35)`;
    ctx.fillRect(x, y, 2 + Math.random() * 3, 2 + Math.random() * 3);
  }
  // small stones
  for (let i = 0; i < 30; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 2 + Math.random() * 3;
    ctx.fillStyle = `rgba(120,115,105,0.6)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // wheel tracks (two darker bands)
  for (const off of [size * 0.3, size * 0.7]) {
    ctx.fillStyle = 'rgba(90,80,65,0.22)';
    ctx.fillRect(off - 8, 0, 16, size);
  }
}

function metal(ctx: CanvasRenderingContext2D, size: number): void {
  fillBase(ctx, size, '#8a8f94');
  for (let i = 0; i < 8; i++) {
    const y = (i / 8) * size;
    ctx.fillStyle = `rgba(220,225,230,${0.08 + Math.random() * 0.1})`;
    ctx.fillRect(0, y, size, 2 + Math.random() * 3);
  }
}

// ---------- Public texture getters ----------

// ---------- Roof atlas (4 materials) ----------
export function roofAtlas(): THREE.Texture {
  const key = 'roofAtlas';
  const hit = cache.get(key);
  if (hit) return hit;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  // draw each roof into a quadrant using existing drawers scaled
  const drawers = [roofClay, roofSlate, roofShingle, roofThatch];
  for (let i = 0; i < 4; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x0 = col * half;
    const y0 = row * half;
    ctx.save();
    ctx.translate(x0, y0);
    ctx.beginPath();
    ctx.rect(0, 0, half, half);
    ctx.clip();
    // scale drawing to quadrant
    const sc = half / 256;
    ctx.scale(sc, sc);
    drawers[i](ctx, 256);
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}

export const Textures = {
  plaster: () => makeCanvasTexture('plaster', 256, plaster),
  stoneBlocks: () => makeCanvasTexture('stoneBlocks', 256, stoneBlocks),
  brick: () => makeCanvasTexture('brick', 256, brick),
  timber: () => makeCanvasTexture('timber', 256, timber),
  siding: () => makeCanvasTexture('siding', 256, siding),
  stoneBase: () => makeCanvasTexture('stoneBase', 256, stoneBase),
  roofClay: () => makeCanvasTexture('roofClay', 256, roofClay),
  roofSlate: () => makeCanvasTexture('roofSlate', 256, roofSlate),
  roofShingle: () => makeCanvasTexture('roofShingle', 256, roofShingle),
  roofThatch: () => makeCanvasTexture('roofThatch', 256, roofThatch),
  woodGrain: () => makeCanvasTexture('woodGrain', 256, woodGrain),
  paintedWood: () => makeCanvasTexture('paintedWood', 256, paintedWood),
  stone: () => makeCanvasTexture('stone', 256, stoneGeneric),
  cobble: () => makeCanvasTexture('cobble', 256, cobble),
  dirt: () => makeCanvasTexture('dirt', 256, dirt),
  metal: () => makeCanvasTexture('metal', 256, metal),
};

// ---------- World-space triplanar patch ----------

export function applyTriplanar(
  mat: THREE.Material,
  texture: THREE.Texture,
  density: number,
  variantAttr?: string,
): void {
  (mat as any).userData = (mat as any).userData || {};
  (mat as any).userData._tex = texture;
  (mat as any).userData._dens = density;
  const prev = (mat as any).onBeforeCompile;
  const hasVar = Boolean(variantAttr);
  mat.onBeforeCompile = (shader) => {
    if (typeof prev === 'function') prev(shader);
    shader.uniforms.uTex = { value: texture };
    shader.uniforms.uDens = { value: density };
    const vCommon = hasVar
      ? '#include <common>\nvarying vec3 vWP;\nvarying vec3 vWN;\nattribute float ' + variantAttr + ';\nvarying float vVariant;'
      : '#include <common>\nvarying vec3 vWP;\nvarying vec3 vWN;';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', vCommon)
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n#ifdef USE_INSTANCING\n  vec4 _wpos = modelMatrix * instanceMatrix * vec4(transformed, 1.0);\n  vWN = normalize((modelMatrix * instanceMatrix * vec4(normal, 0.0)).xyz);\n#else\n  vec4 _wpos = modelMatrix * vec4(transformed, 1.0);\n  vWN = normalize((modelMatrix * vec4(normal, 0.0)).xyz);\n#endif\n  vWP = _wpos.xyz;' + (hasVar ? '\n  vVariant = ' + variantAttr + ';' : ''),
      );
    const fCommon = hasVar
      ? '#include <common>\nvarying vec3 vWP;\nvarying vec3 vWN;\nvarying float vVariant;\nuniform sampler2D uTex;\nuniform float uDens;'
      : '#include <common>\nvarying vec3 vWP;\nvarying vec3 vWN;\nuniform sampler2D uTex;\nuniform float uDens;';
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', fCommon)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 _wn = normalize(vWN);
        vec3 _bl = pow(abs(_wn), vec3(4.0));
        _bl /= max(_bl.x + _bl.y + _bl.z, 0.0001);
        float _dd = uDens;
        vec2 _u = vWP.zy * _dd;
        vec2 _v = vWP.xz * _dd;
        vec2 _w = vWP.xy * _dd;
        ${hasVar ? 'float _qi = floor(vVariant); vec2 _qo = vec2(mod(_qi, 2.0), floor(_qi / 2.0)) * 0.5; _u = _u * 0.5 + _qo; _v = _v * 0.5 + _qo; _w = _w * 0.5 + _qo;' : ''}
        vec4 _t = texture2D(uTex, _u) * _bl.x
                + texture2D(uTex, _v) * _bl.y
                + texture2D(uTex, _w) * _bl.z;
        diffuseColor.rgb *= _t.rgb;
        float _gd = smoothstep(0.0, 1.6, vWP.y);
        diffuseColor.rgb *= 0.82 + 0.18 * _gd;`,
      );
  };
  mat.customProgramCacheKey = () => `tri-${(mat as any).uuid ?? Math.random()}`;
}
