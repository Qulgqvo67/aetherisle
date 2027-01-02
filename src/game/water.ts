import * as THREE from 'three';
import { FOG_COLOR, FOG_DENSITY, SUN_DIRECTION } from './sky';
import type { QualityLevel } from './quality';

export interface WaterRig {
  mesh: THREE.Mesh;
  update(time: number): void;
  setQuality(level: QualityLevel): void;
  setAtmosphere(color: THREE.Color, density: number): void;
}

function segmentsFor(level: QualityLevel): number {
  if (level === 'low') return 48;
  if (level === 'medium') return 80;
  return 128;
}

/**
 * Stylised sea around the island plus the stream and river channels. The
 * shader reads a terrain height lookup so shallow water, deep water and the
 * foam edge follow the real coast. The surface flows continuously and bright
 * sun sparkles are left bright enough to bloom.
 */
export function createWater(heightLookup: THREE.Texture, cloudTexture: THREE.Texture, level: QualityLevel = 'high'): WaterRig {
  const uniforms = {
    uTime: { value: 0 },
    uHeight: { value: heightLookup },
    uClouds: { value: cloudTexture },
    uShallow: { value: new THREE.Color('#8feae2') },
    uMid: { value: new THREE.Color('#48b0e6') },
    uDeep: { value: new THREE.Color('#2a76cc') },
    uFoam: { value: new THREE.Color('#f4fbf6') },
    uFogColor: { value: FOG_COLOR.clone() },
    uFogDensity: { value: FOG_DENSITY },
    uSunDir: { value: SUN_DIRECTION.clone() },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    fog: false,
    toneMapped: true,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec2 vUv;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uTime;
      uniform float uFogDensity;
      uniform vec3 uShallow;
      uniform vec3 uMid;
      uniform vec3 uDeep;
      uniform vec3 uFoam;
      uniform vec3 uFogColor;
      uniform vec3 uSunDir;
      uniform sampler2D uHeight;
      uniform sampler2D uClouds;
      varying vec3 vWorld;

      void main() {
        vec2 p = vWorld.xz;

        // Decode the island height under this water pixel.
        vec2 huv = p / 1536.0 + 0.5;
        float landH = -16.0;
        if (huv.x > 0.0 && huv.x < 1.0 && huv.y > 0.0 && huv.y < 1.0) {
          landH = texture2D(uHeight, huv).r * 112.0 - 16.0;
        }
        float depth = max(0.0, -landH);

        // Continuously flowing surface: two scrolling wave layers.
        vec2 flow1 = p * 0.032 + vec2(uTime * 0.012, uTime * 0.007);
        vec2 flow2 = p * 0.078 - vec2(uTime * 0.018, uTime * 0.011);
        vec4 n1 = texture2D(uClouds, flow1);
        vec4 n2 = texture2D(uClouds, flow2);
        float ripple = n1.b * 0.55 + n2.g * 0.45;

        // Animated normal from the two layers.
        vec3 N = normalize(vec3(
          (n1.r - n1.g) * 0.55 + (n2.r - n2.b) * 0.35,
          1.0,
          (n1.a - n1.b) * 0.55 + (n2.g - n2.r) * 0.35
        ));

        vec3 col = mix(uShallow, uMid, smoothstep(0.05, 2.0, depth));
        col = mix(col, uDeep, smoothstep(2.4, 16.0, depth));
        col *= 0.9 + 0.2 * ripple;

        // Soft reflection of the bright pastel sky (Fresnel).
        vec3 viewDir = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - max(dot(N, viewDir), 0.0), 3.0);
        col = mix(col, vec3(0.72, 0.84, 0.97), fres * 0.5);

        // Bright sun sparkles that bloom.
        vec3 refl = reflect(-uSunDir, N);
        float spec = pow(max(dot(refl, viewDir), 0.0), 120.0);
        float spec2 = pow(max(dot(refl, viewDir), 0.0), 40.0);
        float sparkleMask = smoothstep(0.2, 3.0, depth);
        col += vec3(1.0, 0.95, 0.8) * (spec * 0.95 + spec2 * 0.2) * sparkleMask;

        // Foam: thin soft band at the waterline plus a few broken ripples near the bank.
        float edgeFoam = 1.0 - smoothstep(0.02, 0.42, depth);
        float broken = smoothstep(0.62, 0.9, ripple + (1.0 - smoothstep(0.0, 1.0, depth)) * 0.12);
        float foam = clamp(edgeFoam * 0.68 + broken * (1.0 - smoothstep(0.1, 0.7, depth)) * 0.2, 0.0, 1.0);
        col = mix(col, uFoam, foam * 0.75);

        // See-through shallow edges: lower alpha near shore.
        float alpha = clamp(mix(0.42, 0.95, smoothstep(0.0, 4.0, depth)) + foam * 0.32, 0.0, 1.0);

        // Distance haze to meet the sky at the horizon.
        float dist = length(p - cameraPosition.xz);
        float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uFogColor, clamp(fogF, 0.0, 1.0));

        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  let segments = segmentsFor(level);
  const geo = new THREE.PlaneGeometry(3600, 3600, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'sea';
  mesh.position.y = 0.0;
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;

  return {
    mesh,
    update(time) {
      uniforms.uTime.value = time;
    },
    setQuality(lv) {
      const newSeg = segmentsFor(lv);
      if (newSeg === segments) return;
      segments = newSeg;
      const g = new THREE.PlaneGeometry(3600, 3600, segments, segments);
      g.rotateX(-Math.PI / 2);
      mesh.geometry.dispose();
      mesh.geometry = g;
    },
    setAtmosphere(color, density) {
      uniforms.uFogColor.value.copy(color);
      uniforms.uFogDensity.value = density;
    },
  };
}
