import * as THREE from 'three';
import { INTRO_CONFIG } from './config.ts';

export interface RaysHandle {
  group: THREE.Group;
  /** Progress [0..1] drives left-to-right sweep across the architectural facade */
  setSweep(progress: number, intensity: number): void;
  update(elapsed: number): void;
  dispose(): void;
}

function createLensGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 2, 128, 128, 128);
  grad.addColorStop(0.0, 'rgba(255, 244, 210, 0.98)');
  grad.addColorStop(0.18, 'rgba(241, 217, 138, 0.72)');
  grad.addColorStop(0.45, 'rgba(201, 162, 39, 0.24)');
  grad.addColorStop(1.0, 'rgba(201, 162, 39, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Volumetric top-left sun god rays + soft golden lens glow.
 * Skipped cleanly on mobile / low-power devices via `enabled: false`.
 */
export function createGodRays(options: { enabled: boolean }): RaysHandle {
  const group = new THREE.Group();
  if (!options.enabled) {
    return {
      group,
      setSweep() {},
      update() {},
      dispose() {},
    };
  }

  const rayGeometries: THREE.BufferGeometry[] = [];
  const rayMaterials: THREE.ShaderMaterial[] = [];

  const rayConfigs = [
    { width: 5.5, height: 15, x: -3.6, y: 4.9, z: 1.4, rotZ: -0.58, rotY: 0.24, phase: 0.0 },
    { width: 4.2, height: 15, x: -2.0, y: 5.2, z: 2.3, rotZ: -0.52, rotY: 0.14, phase: 0.8 },
    { width: 6.4, height: 16, x: -0.4, y: 5.0, z: 0.4, rotZ: -0.64, rotY: -0.1, phase: 1.6 },
    { width: 3.6, height: 14, x: 1.2, y: 4.8, z: 2.1, rotZ: -0.48, rotY: 0.28, phase: 2.3 },
  ];

  for (const cfg of rayConfigs) {
    const geo = new THREE.PlaneGeometry(cfg.width, cfg.height);
    rayGeometries.push(geo);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uSweep: { value: 0 },
        uPhase: { value: cfg.phase },
        uColorCore: { value: new THREE.Color(INTRO_CONFIG.colors.goldHighlight) },
        uColorEdge: { value: new THREE.Color(INTRO_CONFIG.colors.goldPrimary) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        uniform float uSweep;
        uniform float uPhase;
        uniform vec3 uColorCore;
        uniform vec3 uColorEdge;
        varying vec2 vUv;

        void main() {
          // Taper horizontal edges smoothly + longitudinal ray fade from top-left source
          float edgeX = sin(vUv.x * 3.14159265);
          edgeX = pow(max(0.0, edgeX), 1.85);
          float falloffY = smoothstep(0.0, 0.35, vUv.y) * pow(vUv.y, 0.72);

          // Subtle internal ray shafts
          float shafts = 0.72 + 0.28 * sin(vUv.x * 16.0 + uPhase + uTime * 0.55);
          float sweepBand = smoothstep(-0.35, 0.2, uSweep - (1.0 - vUv.y) * 0.45);

          float alpha = edgeX * falloffY * shafts * sweepBand * uIntensity * 0.24;
          vec3 col = mix(uColorEdge, uColorCore, edgeX * vUv.y);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    rayMaterials.push(mat);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cfg.x, cfg.y, cfg.z);
    mesh.rotation.set(0.12, cfg.rotY, cfg.rotZ);
    group.add(mesh);
  }

  // Top-left solar lens glow sprite
  const glowTex = createLensGlowTexture();
  const spriteMat = new THREE.SpriteMaterial({
    map: glowTex,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const lensGlow = new THREE.Sprite(spriteMat);
  lensGlow.position.set(-6.8, 7.6, -1.5);
  lensGlow.scale.set(6.5, 6.5, 1);
  group.add(lensGlow);

  let currentIntensity = 0;

  return {
    group,
    setSweep(progress: number, intensity: number) {
      currentIntensity = intensity;
      const clampedProg = Math.max(0, Math.min(1, progress));
      // Sweep ray cluster gently left -> right across facade
      group.position.x = -1.8 + clampedProg * 3.6;
      for (const mat of rayMaterials) {
        mat.uniforms.uSweep.value = clampedProg * 1.4;
        mat.uniforms.uIntensity.value = intensity;
      }
      spriteMat.opacity = Math.min(0.85, intensity * 0.78);
      const glowScale = 5.5 + intensity * 2.2;
      lensGlow.scale.set(glowScale, glowScale, 1);
    },
    update(elapsed: number) {
      if (currentIntensity <= 0.001) return;
      for (const mat of rayMaterials) {
        mat.uniforms.uTime.value = elapsed;
      }
    },
    dispose() {
      for (const g of rayGeometries) g.dispose();
      for (const m of rayMaterials) m.dispose();
      glowTex.dispose();
      spriteMat.dispose();
    },
  };
}
