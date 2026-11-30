import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import gsap from 'gsap';
import { INTRO_CONFIG, isLightweightDevice } from './landing-intro/config.ts';
import {
  createDotsLinesBuilding,
  type BuildingPartKey,
  type RoyalBuildingHandle,
} from './landing-intro/Building.ts';
import { createGoldParticles, type GoldParticlesHandle } from './landing-intro/Particles.ts';
import { createGodRays, type RaysHandle } from './landing-intro/Rays.ts';

export type Landing3DMode = 'cutaway' | 'blueprint' | 'golden';

export interface Landing3DHandle {
  setMode(mode: Landing3DMode): void;
  setReducedMotion(reduced: boolean): void;
  setPointerParallax(nx: number, ny: number): void;
  setScrollProgress(progress: number): void;
  highlightFeature(index: number | null): void;
  replayBuild(): void;
  destroy(): void;
}

/**
 * Permanent Dots-and-Lines 3D House on the landing page.
 * - Plays its piece-by-piece architectural construction sequence on every page load/update.
 * - Stays live in the Hero stage (`#landing-3d-canvas`) all the time with drag-to-orbit,
 *   mouse parallax, scroll-linked camera orbit, feature highlights, and mode switching.
 */
export function mountLanding3D(
  container: HTMLElement,
  options: {
    canvas: HTMLCanvasElement;
    fallback?: HTMLElement | null;
    reducedMotion?: boolean;
    onReady?: () => void;
    onBuildComplete?: () => void;
    onError?: () => void;
  },
): Landing3DHandle | null {
  if (options.fallback) {
    options.fallback.style.opacity = '0';
    options.fallback.style.pointerEvents = 'none';
    options.fallback.style.position = 'absolute';
  }

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: options.canvas,
      antialias: !isLightweightDevice(),
      alpha: true,
      powerPreference: 'high-performance',
    });
  } catch {
    options.onError?.();
    return null;
  }

  const lightweight = isLightweightDevice();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, INTRO_CONFIG.performance.maxPixelRatio));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  scene.background = null; // Sits over royal navy architectural canvas backdrop
  scene.fog = new THREE.FogExp2(INTRO_CONFIG.colors.navyTop, 0.028);

  const width = Math.max(300, container.clientWidth);
  const height = Math.max(260, container.clientHeight);
  const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
  camera.position.set(11.6, 5.4, 12.8);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enableZoom = false; // Preserve natural landing page vertical scroll
  controls.enablePan = false;
  controls.minPolarAngle = 0.28;
  controls.maxPolarAngle = Math.PI / 2 - 0.06;
  controls.target.set(0, 1.9, 0);
  controls.autoRotateSpeed = 0.52;

  let reducedMotion = Boolean(options.reducedMotion);
  let userInteracting = false;
  controls.autoRotate = !reducedMotion;

  controls.addEventListener('start', () => {
    userInteracting = true;
    controls.autoRotate = false;
  });
  controls.addEventListener('end', () => {
    userInteracting = false;
    controls.autoRotate = !reducedMotion;
  });

  // Subtle selective bloom for glowing vertex dots, gold edges & lit windows (desktop only)
  let composer: EffectComposer | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  if (!lightweight) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.34, 0.58, 0.9);
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
  }

  const stageGroup = new THREE.Group();
  scene.add(stageGroup);

  const particles: GoldParticlesHandle = createGoldParticles({
    count: lightweight ? INTRO_CONFIG.performance.mobileParticles : INTRO_CONFIG.performance.desktopParticles,
    radius: 10.5,
    height: 6.5,
  });
  stageGroup.add(particles.group);

  const rays: RaysHandle = createGodRays({ enabled: !lightweight });
  stageGroup.add(rays.group);

  let building: RoyalBuildingHandle | null = null;
  let buildTimeline: gsap.core.Timeline | null = null;
  let currentMode: Landing3DMode = 'cutaway';
  let disposed = false;

  const renderFrame = () => {
    if (disposed) return;
    if (composer && !reducedMotion) composer.render();
    else renderer.render(scene, camera);
  };

  const playBuildSequence = () => {
    if (!building || disposed) return;
    buildTimeline?.kill();
    buildTimeline = null;

    if (reducedMotion) {
      building.settleImmediate();
      building.setVisualMode(currentMode);
      particles.setOpacity(0);
      rays.setSweep(0, 0);
      renderFrame();
      options.onBuildComplete?.();
      return;
    }

    building.prepareForBuild();
    building.setVisualMode(currentMode);
    for (const m of building.windowGlowMats) m.opacity = 0;

    const t = INTRO_CONFIG.timing;
    const raysState = { sweep: 0, intensity: 0 };
    const tl = gsap.timeline({
      onComplete: () => {
        options.onBuildComplete?.();
      },
    });
    buildTimeline = tl;

    const order: BuildingPartKey[] = [
      'foundation',
      'steps',
      'walls',
      'columns',
      'roof',
      'trim',
      'windows',
    ];

    order.forEach((key, idx) => {
      const part = building!.parts[key];
      const startAt = t.buildRiseStart + idx * t.partStagger;
      const drawState = { progress: 0 };

      tl.add(() => {
        part.group.visible = true;
      }, startAt);

      tl.to(
        part.group.position,
        { y: part.restingY, duration: t.partDuration, ease: 'power3.out' },
        startAt,
      );

      tl.to(
        drawState,
        {
          progress: 1,
          duration: t.partDuration * 1.05,
          ease: 'power2.inOut',
          onUpdate: () => part.setDrawProgress(drawState.progress),
        },
        startAt,
      );
    });

    // Subtle cinematic orbit push during assembly (only if user isn't dragging)
    const camRig = { x: 13.8, y: 6.4, z: 10.6 };
    tl.to(
      camRig,
      {
        x: 10.8,
        y: 5.0,
        z: 12.6,
        duration: t.orbitIntroDuration,
        ease: 'power2.inOut',
        onUpdate: () => {
          if (!userInteracting) {
            camera.position.set(camRig.x, camRig.y, camRig.z);
          }
        },
      },
      0.1,
    );

    // Top-left volumetric god rays sweep across the newly drawn dots & lines house
    tl.to(
      raysState,
      {
        sweep: 1,
        intensity: 0.9,
        duration: t.raysDuration * 0.55,
        ease: 'power2.out',
        onUpdate: () => rays.setSweep(raysState.sweep, raysState.intensity),
      },
      t.raysStart,
    ).to(
      raysState,
      {
        intensity: currentMode === 'golden' ? 0.55 : 0.2,
        duration: t.raysDuration * 0.45,
        ease: 'power2.inOut',
        onUpdate: () => rays.setSweep(raysState.sweep, raysState.intensity),
      },
      t.raysStart + t.raysDuration * 0.55,
    );

    if (bloomPass) {
      tl.to(bloomPass, { strength: 0.48, duration: 0.75, ease: 'sine.inOut' }, t.raysStart);
      tl.to(bloomPass, { strength: 0.34, duration: 0.85, ease: 'sine.out' }, t.raysStart + 0.9);
    }

    // Windows illuminate one by one in warm gold light
    const targetOpacity = currentMode === 'blueprint' ? 0.08 : currentMode === 'golden' ? 0.44 : 0.26;
    if (building.windowGlowMats.length > 0) {
      tl.to(
        building.windowGlowMats,
        {
          opacity: targetOpacity,
          duration: 0.4,
          stagger: t.windowsStagger,
          ease: 'power2.out',
        },
        t.windowsStart,
      );
    }
  };

  // Build the architectural dots-and-lines model & start construction sequence immediately
  void createDotsLinesBuilding({ glbUrl: INTRO_CONFIG.model.glbUrl }).then(handle => {
    if (disposed) {
      handle.dispose();
      return;
    }
    building = handle;
    stageGroup.add(handle.root);
    playBuildSequence();
    options.onReady?.();
  });

  const applyMode = (mode: Landing3DMode) => {
    currentMode = mode;
    building?.setVisualMode(mode);
    if (mode === 'blueprint') {
      particles.setOpacity(0.28);
      rays.setSweep(1, 0);
      if (bloomPass) bloomPass.strength = 0.16;
    } else if (mode === 'golden') {
      particles.setOpacity(1.0);
      rays.setSweep(0.85, 0.55);
      if (bloomPass) bloomPass.strength = 0.44;
    } else {
      particles.setOpacity(0.75);
      rays.setSweep(0.85, 0.2);
      if (bloomPass) bloomPass.strength = 0.34;
    }
    renderFrame();
  };

  // Size synchronization
  const syncSize = () => {
    if (disposed) return;
    const rect = container.getBoundingClientRect();
    const w = Math.max(240, Math.floor(rect.width));
    const h = Math.max(200, Math.floor(rect.height));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    composer?.setSize(w, h);
    renderFrame();
  };

  const resizeObserver = new ResizeObserver(syncSize);
  resizeObserver.observe(container);
  syncSize();

  const timer = new THREE.Timer();
  timer.connect(document);

  let running = false;
  let visibleInViewport = true;
  let targetParallaxX = 0;
  let targetParallaxY = 0;
  let scrollOrbitOffset = 0;
  let activeHighlight: number | null = null;

  const tick = () => {
    timer.update();
    const delta = timer.getDelta();
    const elapsed = timer.getElapsed();
    if (!reducedMotion && !userInteracting) {
      const desiredRotY = scrollOrbitOffset * 0.55 + targetParallaxX * 0.14;
      const desiredRotX = targetParallaxY * 0.06;
      stageGroup.rotation.y += (desiredRotY - stageGroup.rotation.y) * Math.min(1, delta * 5);
      stageGroup.rotation.x += (desiredRotX - stageGroup.rotation.x) * Math.min(1, delta * 5);
    } else if (reducedMotion) {
      stageGroup.rotation.set(0, 0, 0);
    }
    particles.update(elapsed);
    rays.update(elapsed);
    building?.update(elapsed, activeHighlight);
    controls.update(delta);
    renderFrame();
  };

  const startLoop = () => {
    if (running || !visibleInViewport) return;
    running = true;
    renderer.setAnimationLoop(tick);
  };

  const stopLoop = () => {
    if (!running) return;
    running = false;
    renderer.setAnimationLoop(null);
  };

  const intersectionObserver = new IntersectionObserver(
    entries => {
      visibleInViewport = entries.some(entry => entry.isIntersecting);
      if (visibleInViewport) startLoop();
      else stopLoop();
    },
    { threshold: 0.05 },
  );
  intersectionObserver.observe(container);

  applyMode('cutaway');
  startLoop();

  return {
    setMode(mode: Landing3DMode) {
      applyMode(mode);
    },
    setReducedMotion(reduced: boolean) {
      reducedMotion = reduced;
      controls.autoRotate = !reduced && !userInteracting;
      if (reduced) {
        buildTimeline?.kill();
        building?.settleImmediate();
        particles.setOpacity(0);
        rays.setSweep(0, 0);
        stageGroup.rotation.set(0, 0, 0);
        renderFrame();
      } else {
        applyMode(currentMode);
      }
    },
    setPointerParallax(nx: number, ny: number) {
      targetParallaxX = reducedMotion ? 0 : nx;
      targetParallaxY = reducedMotion ? 0 : ny;
    },
    setScrollProgress(progress: number) {
      scrollOrbitOffset = reducedMotion ? 0 : Math.max(0, Math.min(1, progress));
    },
    highlightFeature(index: number | null) {
      activeHighlight = reducedMotion ? null : index;
    },
    replayBuild() {
      playBuildSequence();
    },
    destroy() {
      disposed = true;
      stopLoop();
      buildTimeline?.kill();
      intersectionObserver.disconnect();
      resizeObserver.disconnect();
      controls.dispose();
      timer.dispose();
      building?.dispose();
      particles.dispose();
      rays.dispose();
      composer?.dispose();
      renderer.dispose();
    },
  };
}
