import * as THREE from 'three';
import { FOG_COLOR, FOG_DENSITY, SUN_DIRECTION } from './sky';

export interface WaterRig {
  mesh: THREE.Mesh;
  update(time: number): void;
}

/**
 * Stylised sea around the island. The shader reads a terrain height lookup
 * so shallow water, deep water and the foam edge follow the real coast.
 */
export function createWater(heightLookup: THREE.Texture, cloudTexture: THREE.Texture): WaterRig {
  const uniforms = {
    uTime: { value: 0 },
    uHeight: { value: heightLookup },
    uClouds: { value: cloudTexture },
    uShallow: { value: new THREE.Color('#57c6c2') },
    uMid: { value: new THREE.Color('#2f92b6') },
    uDeep: { value: new THREE.Color('#1f5f9d') },
    uFoam: { value: new THREE.Color('#f2faf4') },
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
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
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
        vec2 huv = p / 768.0 + 0.5;
        float landH = -12.0;
        if (huv.x > 0.0 && huv.x < 1.0 && huv.y > 0.0 && huv.y < 1.0) {
          landH = texture2D(uHeight, huv).r * 72.0 - 12.0;
        }
        float depth = max(0.0, -landH);

        // Moving soft wave pattern.
        vec4 w1 = texture2D(uClouds, p * 0.036 + vec2(uTime * 0.0055, uTime * 0.0032));
        vec4 w2 = texture2D(uClouds, p * 0.085 - vec2(uTime * 0.0085, uTime * 0.0050));
        float ripple = w1.b * 0.58 + w2.g * 0.42;

        vec3 col = mix(uShallow, uMid, smoothstep(0.08, 2.1, depth));
        col = mix(col, uDeep, smoothstep(2.4, 15.0, depth));
        col *= 0.86 + 0.26 * ripple;

        // Small sun sparkles on open water.
        vec3 n = normalize(vec3((w1.r - w1.g) * 0.35, 1.0, (w2.r - w2.b) * 0.35));
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec3 refl = reflect(-uSunDir, n);
        float sparkle = pow(max(dot(refl, viewDir), 0.0), 90.0) * smoothstep(0.25, 2.5, depth);
        col += vec3(1.0, 0.94, 0.78) * sparkle * 0.85;

        // Foam: a soft band at the waterline plus broken ripples just outside it.
        float edgeFoam = 1.0 - smoothstep(0.02, 0.62, depth);
        float broken = smoothstep(0.44, 0.78, ripple + (1.0 - smoothstep(0.0, 1.25, depth)) * 0.2);
        float foam = clamp(edgeFoam * 0.9 + broken * (1.0 - smoothstep(0.15, 1.1, depth)) * 0.62, 0.0, 1.0);
        col = mix(col, uFoam, foam * 0.84);

        float alpha = clamp(mix(0.58, 0.94, smoothstep(0.0, 3.8, depth)) + foam * 0.3, 0.0, 1.0);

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

  const geo = new THREE.PlaneGeometry(3600, 3600, 1, 1);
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
  };
}
