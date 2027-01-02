import * as THREE from 'three';
import { clamp, hashInt, lerp } from './noise';

// Golden sun from the south-west, a little lower for warm rim light and long soft shadows.
export const SUN_DIRECTION = new THREE.Vector3(-0.56, 0.5, 0.48).normalize();
export const FOG_COLOR = new THREE.Color('#c6d3f0');
export const FOG_DENSITY = 0.0022;

// ---------- Tileable cloud noise texture ----------

function pnoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
  const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const wrap = (n: number) => ((n % period) + period) % period;
  const a = hashInt(wrap(xi), wrap(yi), seed);
  const b = hashInt(wrap(xi + 1), wrap(yi), seed);
  const c = hashInt(wrap(xi), wrap(yi + 1), seed);
  const d = hashInt(wrap(xi + 1), wrap(yi + 1), seed);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

function pfbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let norm = 0;
  let amp = 0.5;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * pnoise(u * period, v * period, period, seed + o * 37);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

/**
 * RGBA data texture: R/G = soft cloud bases, B = fine detail, A = wispy layer.
 * It tiles cleanly because every octave wraps at an integer period.
 */
export function createCloudTexture(renderer?: THREE.WebGLRenderer): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const r = pfbm(u, v, 5, 5, 101);
      const g = pfbm(u, v, 6, 4, 202);
      const b = pfbm(u, v, 11, 3, 303);
      const a = pfbm(u, v, 8, 4, 404);
      const k = (y * size + x) * 4;
      data[k] = Math.round(clamp(r * 1.16 - 0.08, 0, 1) * 255);
      data[k + 1] = Math.round(clamp(g * 1.18 - 0.09, 0, 1) * 255);
      data[k + 2] = Math.round(clamp(b * 1.22 - 0.11, 0, 1) * 255);
      data[k + 3] = Math.round(clamp(a * 1.25 - 0.12, 0, 1) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = renderer ? Math.min(4, renderer.capabilities.getMaxAnisotropy()) : 1;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------- Sky dome ----------

export interface SkyRig {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  update(time: number, cameraPosition: THREE.Vector3): void;
}

export function createSky(cloudTexture: THREE.Texture): SkyRig {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: SUN_DIRECTION.clone() },
    uClouds: { value: cloudTexture },
    uZenith: { value: new THREE.Color('#2a74dd') },
    uMid: { value: new THREE.Color('#5faaef') },
    uHorizon: { value: new THREE.Color('#dde8ff') },
    uSunColor: { value: new THREE.Color('#fff0c8') },
    uCoverage: { value: 0.55 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
    toneMapped: true,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDir = wp.xyz - cameraPosition;
        vec4 mv = viewMatrix * wp;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uTime;
      uniform float uCoverage;
      uniform vec3 uSunDir;
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSunColor;
      uniform sampler2D uClouds;
      varying vec3 vDir;

      void main() {
        vec3 dir = normalize(vDir);
        float y = dir.y;

        // Soft clear-sky gradient with a pale luminous horizon band.
        float tLow = smoothstep(-0.02, 0.36, y);
        float tHigh = smoothstep(0.26, 0.92, y);
        vec3 col = mix(uHorizon, uMid, tLow);
        col = mix(col, uZenith, tHigh);
        col = mix(col, uHorizon, pow(1.0 - clamp(y, 0.0, 1.0), 6.0) * 0.5);

        // Sun glow + disc. The disc stays smooth even when looking straight up.
        float sd = max(dot(dir, uSunDir), 0.0);
        col += uSunColor * (pow(sd, 8.0) * 0.1 + pow(sd, 64.0) * 0.26);
        float disc = smoothstep(0.99945, 0.99978, sd);
        col = mix(col, uSunColor * 5.0, disc * smoothstep(-0.06, 0.05, uSunDir.y));

        // Large fluffy cumulus layer, projected from the view direction.
        float yy = max(y, 0.0);
        vec2 p = dir.xz / (yy + 0.26) * 0.23 + vec2(0.31, 0.17) + vec2(uTime * 0.0030, uTime * 0.0012);
        vec4 n1 = texture2D(uClouds, p);
        vec4 n2 = texture2D(uClouds, p * 2.13 + vec2(0.17, 0.61) - vec2(uTime * 0.0036, -uTime * 0.0007));
        float n = n1.r * 0.5 + n1.g * 0.18 + n2.g * 0.32;
        float coverage = uCoverage;
        float density = smoothstep(coverage, coverage + 0.04, n);

        // A thin wispy layer adds feathery edges at low cost.
        float wisp = smoothstep(coverage + 0.03, coverage + 0.16, n2.r * 0.5 + n1.a * 0.5);
        density = clamp(density + wisp * 0.18 * (1.0 - density), 0.0, 1.0);

        // Light the cloud from the sun side using a stored offset inside the texture.
        vec2 sunOffset = normalize(uSunDir.xz + vec2(0.0001)) * 0.04;
        vec4 ns1 = texture2D(uClouds, p + sunOffset);
        vec4 ns2 = texture2D(uClouds, p * 2.13 + vec2(0.17, 0.61) + sunOffset * 2.0);
        float nSun = ns1.r * 0.5 + ns1.g * 0.18 + ns2.g * 0.32;
        float lit = clamp(0.76 + (n - nSun) * 10.0 + (0.5 - yy) * 0.2, 0.0, 1.0);
        vec3 cloudShadow = vec3(0.5, 0.6, 0.82);
        vec3 cloudLight = vec3(1.18, 1.16, 1.1);
        vec3 cloudCol = mix(cloudShadow, cloudLight, lit);
        cloudCol += uSunColor * pow(sd, 4.0) * 0.25;

        float horizonFade = smoothstep(0.035, 0.17, y);
        float cloudAmt = density * horizonFade * 0.95;
        col = mix(col, cloudCol, cloudAmt);

        // Huge hazy blue mountain silhouette far in the background (two layers).
        float az = atan(dir.x, dir.z);
        float ridge1 = 0.5 + 0.26 * sin(az * 2.0 + 0.8) + 0.16 * sin(az * 5.0 + 2.1)
                     + 0.075 * sin(az * 11.0 + 0.4) + 0.03 * sin(az * 23.0 + 1.7);
        float m1Top = 0.075 + 0.2 * clamp(ridge1, 0.0, 1.0);
        float ridge2 = 0.5 + 0.3 * sin(az * 3.0 + 3.4) + 0.18 * sin(az * 7.0 + 0.6)
                     + 0.08 * sin(az * 15.0 + 2.9);
        float m2Top = 0.035 + 0.115 * clamp(ridge2, 0.0, 1.0);
        if (y < m1Top) {
          float t = clamp(y / max(m1Top, 0.0001), 0.0, 1.0);
          vec3 mcol = mix(vec3(0.3, 0.43, 0.76), vec3(0.5, 0.61, 0.88), smoothstep(0.25, 1.0, t));
          mcol = mix(mcol, vec3(0.8, 0.86, 0.97), smoothstep(0.88, 0.995, t) * smoothstep(0.55, 0.85, ridge1) * 0.6);
          mcol = mix(uHorizon, mcol, smoothstep(0.0, 0.22, t));
          col = mcol;
        }
        if (y < m2Top) {
          float t = clamp(y / max(m2Top, 0.0001), 0.0, 1.0);
          vec3 mcol = mix(vec3(0.26, 0.4, 0.68), vec3(0.4, 0.54, 0.8), smoothstep(0.25, 1.0, t));
          mcol *= 0.9 + 0.2 * sin(az * 27.0 + 1.3);
          mcol = mix(uHorizon, mcol, smoothstep(0.0, 0.4, t) * 0.8);
          col = mix(col, mcol, 0.92);
        }

        // Below the horizon everything melts into the horizon haze.
        float below = smoothstep(0.012, -0.05, y);
        col = mix(col, uHorizon, below);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 20), material);
  mesh.name = 'sky';
  mesh.scale.setScalar(2900);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.matrixAutoUpdate = true;

  return {
    mesh,
    material,
    update(time, cameraPosition) {
      mesh.position.copy(cameraPosition);
      mesh.updateMatrixWorld();
      uniforms.uTime.value = time;
    },
  };
}

// ---------- Sun + sky fill ----------

export interface SunRig {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  applyQuality(shadowMapSize: number, shadowRange: number): void;
  update(focus: THREE.Vector3, range: number): void;
}

export function createLights(scene: THREE.Scene, shadowMapSize: number, shadowRange: number): SunRig {
  scene.fog = new THREE.FogExp2(FOG_COLOR.getHex(), FOG_DENSITY);

  const hemi = new THREE.HemisphereLight(0xb9dcff, 0x86a866, 0.85);
  hemi.name = 'sky-fill';
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffe6b0, 2.45);
  sun.name = 'sun';
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 380;
  sun.shadow.camera.left = -shadowRange;
  sun.shadow.camera.right = shadowRange;
  sun.shadow.camera.top = shadowRange;
  sun.shadow.camera.bottom = -shadowRange;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.06;
  sun.shadow.radius = 2.4;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);

  const rig: SunRig = {
    sun,
    hemi,
    applyQuality(size, range) {
      sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        (sun.shadow as unknown as { map: THREE.WebGLRenderTarget | null }).map = null;
      }
      const cam = sun.shadow.camera;
      cam.left = -range;
      cam.right = range;
      cam.top = range;
      cam.bottom = -range;
      cam.near = 20;
      cam.far = 380;
      cam.updateProjectionMatrix();
    },
    update(focus, range) {
      // Snap the shadow focus to a coarse grid to keep shadows steady while walking.
      const snap = Math.max(0.75, (range * 2) / 96);
      const fx = Math.round(focus.x / snap) * snap;
      const fz = Math.round(focus.z / snap) * snap;
      const fy = Math.round(focus.y / snap) * snap;
      sun.target.position.set(fx, fy, fz);
      sun.position.set(fx + SUN_DIRECTION.x * 190, fy + SUN_DIRECTION.y * 190, fz + SUN_DIRECTION.z * 190);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
    },
  };
  return rig;
}
