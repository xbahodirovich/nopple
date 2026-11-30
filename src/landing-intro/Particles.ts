import * as THREE from 'three';
import { INTRO_CONFIG } from './config.ts';

export interface GoldParticlesHandle {
  group: THREE.Points;
  update(elapsed: number): void;
  setOpacity(value: number): void;
  dispose(): void;
}

/**
 * Floating royal gold dust motes using GPU-instanced point sprites.
 * Zero texture downloads required — rendered with a soft procedural bokeh GLSL shader.
 */
export function createGoldParticles(options: { count: number; radius?: number; height?: number }): GoldParticlesHandle {
  const count = Math.max(12, options.count);
  const radius = options.radius ?? 12;
  const height = options.height ?? 7.5;

  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  const phases = new Float32Array(count);

  // Deterministic golden spiral distribution + gentle scatter
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const angle = i * 2.3999632; // Golden angle
    const r = 1.6 + Math.sqrt(t) * radius;
    positions[i * 3] = Math.cos(angle) * r;
    positions[i * 3 + 1] = 0.25 + ((i * 0.6180339) % 1) * height;
    positions[i * 3 + 2] = Math.sin(angle) * r;
    scales[i] = 0.45 + ((i * 0.37) % 1) * 1.15;
    phases[i] = ((i * 1.73) % 6.28318);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.9 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, INTRO_CONFIG.performance.maxPixelRatio) },
      uColorA: { value: new THREE.Color(INTRO_CONFIG.colors.goldPrimary) },
      uColorB: { value: new THREE.Color(INTRO_CONFIG.colors.goldHighlight) },
    },
    vertexShader: /* glsl */ `
      attribute float aScale;
      attribute float aPhase;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vTwinkle;
      varying float vMix;
      void main() {
        vec3 pos = position;
        pos.y += mod(uTime * 0.16 + aPhase, 1.4) - 0.7;
        pos.x += sin(uTime * 0.45 + aPhase) * 0.18;
        pos.z += cos(uTime * 0.38 + aPhase * 1.3) * 0.18;
        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        gl_PointSize = (24.0 * aScale * uPixelRatio) / max(1.0, -mvPosition.z);
        gl_Position = projectionMatrix * mvPosition;
        vTwinkle = 0.45 + 0.55 * sin(uTime * 1.6 + aPhase * 2.0);
        vMix = 0.5 + 0.5 * cos(aPhase);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying float vTwinkle;
      varying float vMix;
      void main() {
        float dist = length(gl_PointCoord - vec2(0.5));
        if (dist > 0.5) discard;
        float glow = pow(1.0 - dist * 2.0, 2.2);
        vec3 color = mix(uColorA, uColorB, vMix);
        gl_FragColor = vec4(color * 1.35, glow * vTwinkle * uOpacity);
      }
    `,
  });

  const group = new THREE.Points(geometry, material);
  group.frustumCulled = false;

  return {
    group,
    update(elapsed: number) {
      material.uniforms.uTime.value = elapsed;
    },
    setOpacity(value: number) {
      material.uniforms.uOpacity.value = value;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
