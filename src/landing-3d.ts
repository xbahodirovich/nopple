import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type Landing3DMode = 'cutaway' | 'blueprint' | 'golden';

export interface Landing3DHandle {
  setMode(mode: Landing3DMode): void;
  setReducedMotion(reduced: boolean): void;
  destroy(): void;
}

/**
 * Interactive Courtyard Pavilion architectural maquette for the landing page.
 * Built with Three.js r186 conventions: THREE.Timer, ACESFilmicToneMapping,
 * PCFShadowMap, RoomEnvironment IBL, damped OrbitControls (wheel zoom disabled
 * to preserve natural page scrolling), and IntersectionObserver GPU pause.
 */
export function mountLanding3D(
  container: HTMLElement,
  options: {
    canvas: HTMLCanvasElement;
    fallback?: HTMLElement | null;
    reducedMotion?: boolean;
    onReady?: () => void;
    onError?: () => void;
  },
): Landing3DHandle | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: options.canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
  } catch {
    options.onError?.();
    return null;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf9faf7); // --color-linen

  // Subtle PMREM architectural studio environment lighting
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRoom = new RoomEnvironment();
  const envTarget = pmrem.fromScene(envRoom, 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.42;
  envRoom.dispose();
  pmrem.dispose();

  const width = Math.max(300, container.clientWidth);
  const height = Math.max(260, container.clientHeight);
  const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
  camera.position.set(11.5, 7.6, 12.2);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enableZoom = false; // Never hijack landing page vertical scroll
  controls.enablePan = false;
  controls.minPolarAngle = 0.35;
  controls.maxPolarAngle = Math.PI / 2 - 0.1;
  controls.target.set(0, 1.15, 0);
  controls.autoRotateSpeed = 0.55;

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

  // Lighting rig (daylight + golden hour transition)
  const hemiLight = new THREE.HemisphereLight(0xfefcf7, 0xd8dfd8, 0.72);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff9ee, 2.5);
  sunLight.position.set(9, 13, 8);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 36;
  sunLight.shadow.camera.left = -9;
  sunLight.shadow.camera.right = 9;
  sunLight.shadow.camera.top = 9;
  sunLight.shadow.camera.bottom = -9;
  sunLight.shadow.normalBias = 0.02;
  sunLight.shadow.bias = -0.0001;
  scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight(0xd7eaf5, 0.55);
  rimLight.position.set(-8, 6, -9);
  scene.add(rimLight);

  // Materials — aligned with design-v2 tokens (Parchment, Linen, Mist, Twilight, Signal Blue, Cerulean)
  const disposableGeometries: THREE.BufferGeometry[] = [];
  const disposableMaterials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposableMaterials.push(m);
    return m;
  };

  const plinthMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf4f5f0, roughness: 0.92, metalness: 0.02 }));
  const wallMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xfefffc, roughness: 0.85, metalness: 0.02 }));
  const stoneWallMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe9ece7, roughness: 0.88, metalness: 0.03 }));
  const oakMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc9a97e, roughness: 0.65, metalness: 0.05 }));
  const walnutMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x6f533c, roughness: 0.55, metalness: 0.06 }));
  const twilightMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x282834, roughness: 0.45, metalness: 0.35 }));
  const fabricMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe6e8e3, roughness: 0.92, metalness: 0.0 }));
  const accentPillowMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x41a1cf, roughness: 0.78, metalness: 0.02 }));
  const foliageMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x6e8c76, roughness: 0.85, metalness: 0.02 }));
  const glassMat = trackMat(new THREE.MeshPhysicalMaterial({
    color: 0xeef7fb,
    roughness: 0.08,
    metalness: 0.0,
    transmission: 0.68,
    transparent: true,
    opacity: 0.52,
    ior: 1.48,
    thickness: 0.15,
  }));
  const poolMat = trackMat(new THREE.MeshPhysicalMaterial({
    color: 0x0081c0,
    roughness: 0.12,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    transparent: true,
    opacity: 0.88,
  }));
  const canopyMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xfafbf8,
    roughness: 0.82,
    metalness: 0.03,
    transparent: true,
    opacity: 0.96,
  }));

  const maquette = new THREE.Group();
  scene.add(maquette);

  // Solid architectural group + blueprint wireframe overlay group
  const solidGroup = new THREE.Group();
  const wireGroup = new THREE.Group();
  maquette.add(solidGroup, wireGroup);

  const wireLineMat = trackMat(new THREE.LineBasicMaterial({ color: 0x41a1cf, transparent: true, opacity: 0.88 }));
  const gridLineMat = trackMat(new THREE.LineBasicMaterial({ color: 0xdee2de, transparent: true, opacity: 0.95 }));
  const axisLineMat = trackMat(new THREE.LineBasicMaterial({ color: 0x41a1cf, transparent: true, opacity: 0.5 }));

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    optionsMesh: { cast?: boolean; receive?: boolean; wire?: boolean; parent?: THREE.Group } = {},
  ) => {
    const geo = trackGeo(new THREE.BoxGeometry(w, h, d));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = optionsMesh.cast ?? true;
    mesh.receiveShadow = optionsMesh.receive ?? true;
    (optionsMesh.parent ?? solidGroup).add(mesh);

    if (optionsMesh.wire !== false) {
      const edges = trackGeo(new THREE.EdgesGeometry(geo));
      const line = new THREE.LineSegments(edges, wireLineMat);
      line.position.copy(mesh.position);
      wireGroup.add(line);
    }
    return mesh;
  };

  // Architectural ground shadow plane
  const shadowPlane = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(34, 34)),
    trackMat(new THREE.ShadowMaterial({ opacity: 0.14 })),
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -0.22;
  shadowPlane.receiveShadow = true;
  scene.add(shadowPlane);

  // Subtle CAD reference grid on plinth plane
  const gridPts: number[] = [];
  for (let i = -6; i <= 6; i++) {
    gridPts.push(i, -0.18, -5.5, i, -0.18, 5.5);
  }
  for (let j = -5; j <= 5; j++) {
    gridPts.push(-6.5, -0.18, j, 6.5, -0.18, j);
  }
  const gridGeo = trackGeo(new THREE.BufferGeometry());
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPts, 3));
  maquette.add(new THREE.LineSegments(gridGeo, gridLineMat));

  // Base Architectural Plinth
  addBox(11.4, 0.36, 9.2, 0, 0, 0, plinthMat, { cast: false });

  // Living Room + Kitchen Oak Deck (Left Wing)
  addBox(6.0, 0.08, 7.6, -2.2, 0.22, 0.2, oakMat, { cast: false });
  // Courtyard Stone Patio & Mezzanine Deck (Right Wing)
  addBox(4.4, 0.08, 7.6, 3.0, 0.22, 0.2, stoneWallMat, { cast: false });
  // Cerulean Courtyard Reflecting Pool
  addBox(2.5, 0.06, 3.8, 3.1, 0.25, 1.4, poolMat, { cast: false });

  // Exterior Architectural Cutaway Walls (Left & Rear L-shape)
  addBox(0.24, 2.55, 7.6, -5.1, 1.48, 0.2, wallMat); // West wall
  addBox(10.4, 2.55, 0.24, 0.0, 1.48, -3.5, wallMat); // North spine wall
  addBox(0.22, 2.55, 4.1, 5.1, 1.48, -1.5, stoneWallMat); // East terrace wall
  addBox(0.18, 2.25, 3.6, 0.8, 1.33, -1.7, stoneWallMat); // Partition wall

  // Glass Pavilion Curtain Wall & Twilight Mullions (South-East Courtyard Opening)
  addBox(4.4, 2.25, 0.06, -2.9, 1.33, 3.92, glassMat, { cast: false, receive: false });
  for (const mx of [-5.0, -3.55, -2.1, -0.7]) {
    addBox(0.08, 2.35, 0.12, mx, 1.38, 3.92, twilightMat);
  }
  addBox(4.45, 0.08, 0.14, -2.9, 2.52, 3.92, twilightMat);

  // Upper Floor Cantilevered Volume & Skylight Overhang (Cutaway accent)
  const upperGroup = new THREE.Group();
  solidGroup.add(upperGroup);
  addBox(5.2, 0.16, 4.8, 2.6, 2.75, -1.2, canopyMat, { parent: upperGroup });
  addBox(0.22, 1.85, 4.7, 5.08, 3.72, -1.2, wallMat, { parent: upperGroup });
  addBox(5.1, 1.85, 0.22, 2.6, 3.72, -3.45, wallMat, { parent: upperGroup });
  addBox(5.1, 0.12, 4.75, 2.6, 4.68, -1.2, canopyMat, { parent: upperGroup });
  addBox(2.2, 0.06, 2.2, 2.6, 4.73, -1.2, glassMat, { cast: false, parent: upperGroup });

  // Living Room Sectional Sofa + Pillows + Coffee Table + Rug
  addBox(2.8, 0.02, 2.2, -2.6, 0.27, 1.2, stoneWallMat, { cast: false });
  addBox(2.3, 0.36, 0.86, -2.9, 0.45, 0.35, fabricMat);
  addBox(0.86, 0.36, 1.9, -3.62, 0.45, 1.25, fabricMat);
  addBox(2.3, 0.42, 0.18, -2.9, 0.72, 0.01, fabricMat);
  addBox(0.42, 0.28, 0.14, -2.35, 0.74, 0.2, accentPillowMat);
  addBox(0.95, 0.26, 0.65, -2.35, 0.4, 1.45, walnutMat);

  // Dining Table + Bench + Kitchen Island
  addBox(1.8, 0.07, 0.96, -2.2, 0.96, -1.8, walnutMat);
  for (const lx of [-2.95, -1.45]) {
    for (const lz of [-2.18, -1.42]) {
      addBox(0.06, 0.72, 0.06, lx, 0.6, lz, twilightMat);
    }
  }
  addBox(2.2, 0.88, 0.88, 0.1, 0.68, -2.65, stoneWallMat);
  addBox(2.3, 0.06, 0.94, 0.1, 1.15, -2.65, wallMat);

  // Architectural Staircase rising toward upper cantilevered terrace
  for (let s = 0; s < 8; s++) {
    addBox(1.15, 0.1, 0.34, 1.65, 0.35 + s * 0.3, -0.35 - s * 0.34, oakMat);
  }

  // Sculptural Courtyard Tree
  const treeTrunk = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.08, 0.12, 1.45, 10)),
    walnutMat,
  );
  treeTrunk.position.set(3.85, 0.96, 2.85);
  treeTrunk.castShadow = true;
  solidGroup.add(treeTrunk);
  for (const [ox, oy, oz, r] of [
    [3.85, 1.95, 2.85, 0.62],
    [3.52, 1.75, 2.65, 0.46],
    [4.12, 1.8, 3.05, 0.42],
  ] as const) {
    const crown = new THREE.Mesh(trackGeo(new THREE.IcosahedronGeometry(r, 1)), foliageMat);
    crown.position.set(ox, oy, oz);
    crown.castShadow = true;
    crown.receiveShadow = true;
    solidGroup.add(crown);
  }

  // Signal Blue CAD Dimension Guides around perimeter
  const dimPts = [
    -5.5, 0.02, 4.4, 5.5, 0.02, 4.4,
    -5.5, 0.02, 4.25, -5.5, 0.02, 4.55,
    5.5, 0.02, 4.25, 5.5, 0.02, 4.55,
    5.9, 0.02, -3.8, 5.9, 0.02, 4.0,
    5.75, 0.02, -3.8, 6.05, 0.02, -3.8,
    5.75, 0.02, 4.0, 6.05, 0.02, 4.0,
  ];
  const dimGeo = trackGeo(new THREE.BufferGeometry());
  dimGeo.setAttribute('position', new THREE.Float32BufferAttribute(dimPts, 3));
  maquette.add(new THREE.LineSegments(dimGeo, axisLineMat));

  // Initial mode configuration
  wireGroup.visible = true;
  wireLineMat.opacity = 0.16;

  let currentMode: Landing3DMode = 'cutaway';
  const applyMode = (mode: Landing3DMode) => {
    currentMode = mode;
    if (mode === 'blueprint') {
      scene.background = new THREE.Color(0xf4f9fc);
      solidGroup.visible = true;
      wallMat.opacity = 0.25;
      wallMat.transparent = true;
      stoneWallMat.opacity = 0.25;
      stoneWallMat.transparent = true;
      oakMat.opacity = 0.28;
      oakMat.transparent = true;
      canopyMat.opacity = 0.18;
      wireGroup.visible = true;
      wireLineMat.opacity = 0.92;
      sunLight.color.setHex(0xffffff);
      sunLight.intensity = 1.6;
      sunLight.position.set(9, 13, 8);
      hemiLight.intensity = 0.9;
    } else if (mode === 'golden') {
      scene.background = new THREE.Color(0xfdfbf6);
      solidGroup.visible = true;
      wallMat.opacity = 1;
      wallMat.transparent = false;
      stoneWallMat.opacity = 1;
      stoneWallMat.transparent = false;
      oakMat.opacity = 1;
      oakMat.transparent = false;
      canopyMat.opacity = 0.96;
      wireLineMat.opacity = 0.12;
      sunLight.color.setHex(0xffd29a);
      sunLight.intensity = 3.2;
      sunLight.position.set(-11, 5.5, 9);
      hemiLight.intensity = 0.58;
    } else {
      scene.background = new THREE.Color(0xf9faf7);
      solidGroup.visible = true;
      wallMat.opacity = 1;
      wallMat.transparent = false;
      stoneWallMat.opacity = 1;
      stoneWallMat.transparent = false;
      oakMat.opacity = 1;
      oakMat.transparent = false;
      canopyMat.opacity = 0.96;
      wireLineMat.opacity = 0.16;
      sunLight.color.setHex(0xfff9ee);
      sunLight.intensity = 2.5;
      sunLight.position.set(9, 13, 8);
      hemiLight.intensity = 0.72;
    }
    for (const m of [wallMat, stoneWallMat, oakMat]) m.needsUpdate = true;
    renderer.render(scene, camera);
  };

  // Size synchronization
  const syncSize = () => {
    const rect = container.getBoundingClientRect();
    const w = Math.max(240, Math.floor(rect.width));
    const h = Math.max(200, Math.floor(rect.height));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    renderer.render(scene, camera);
  };

  const resizeObserver = new ResizeObserver(syncSize);
  resizeObserver.observe(container);
  syncSize();

  const timer = new THREE.Timer();
  timer.connect(document);

  let running = false;
  let visibleInViewport = true;

  const tick = () => {
    timer.update();
    const delta = timer.getDelta();
    const elapsed = timer.getElapsed();
    if (!reducedMotion && !userInteracting && currentMode !== 'blueprint') {
      // Subtle living architectural breathing on the upper cutaway canopy & sun shimmer
      upperGroup.position.y = Math.sin(elapsed * 0.8) * 0.03;
    } else {
      upperGroup.position.y = 0;
    }
    controls.update(delta);
    renderer.render(scene, camera);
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

  // Pause rendering when scrolled offscreen to save GPU & battery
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
  if (options.fallback) options.fallback.hidden = true;
  options.onReady?.();

  return {
    setMode(mode: Landing3DMode) {
      applyMode(mode);
    },
    setReducedMotion(reduced: boolean) {
      reducedMotion = reduced;
      controls.autoRotate = !reduced && !userInteracting;
      if (reduced) {
        upperGroup.position.y = 0;
        renderer.render(scene, camera);
      }
    },
    destroy() {
      stopLoop();
      intersectionObserver.disconnect();
      resizeObserver.disconnect();
      controls.dispose();
      timer.dispose();
      envTarget.dispose();
      for (const g of disposableGeometries) g.dispose();
      for (const m of disposableMaterials) m.dispose();
      renderer.dispose();
    },
  };
}
