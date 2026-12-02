import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { INTRO_CONFIG } from './config.ts';

export interface DotsLinesPart {
  group: THREE.Group;
  lines: THREE.LineSegments[];
  dots: THREE.Points[];
  restingY: number;
  startY: number;
  setDrawProgress(progress: number): void;
}

export type BuildingPartKey =
  | 'foundation'
  | 'steps'
  | 'walls'
  | 'columns'
  | 'roof'
  | 'trim'
  | 'windows';

export type DotsLinesPaletteMode = 'cutaway' | 'blueprint' | 'golden';

export interface RoyalBuildingHandle {
  root: THREE.Group;
  parts: Record<BuildingPartKey, DotsLinesPart>;
  windowGlowMeshes: THREE.Mesh[];
  windowGlowMats: THREE.MeshBasicMaterial[];
  prepareForBuild(): void;
  settleImmediate(): void;
  setVisualMode(mode: DotsLinesPaletteMode): void;
  update(elapsed: number, highlightPart: number | null): void;
  dispose(): void;
}

function createDotShaderMaterial(colorHex: number, sizeScale = 1): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.95 },
      uSize: { value: 18.0 * sizeScale },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, INTRO_CONFIG.performance.maxPixelRatio) },
      uColor: { value: new THREE.Color(colorHex) },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      uniform float uSize;
      uniform float uPixelRatio;
      varying float vPulse;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = (uSize * uPixelRatio) / max(1.2, -mvPosition.z);
        gl_Position = projectionMatrix * mvPosition;
        vPulse = 0.72 + 0.28 * sin(uTime * 2.2 + aSeed * 6.28318);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform vec3 uColor;
      varying float vPulse;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float core = smoothstep(0.5, 0.08, d);
        float halo = pow(max(0.0, 1.0 - d * 2.0), 2.4);
        gl_FragColor = vec4(uColor * (0.95 + core * 0.55), (core * 0.65 + halo * 0.55) * vPulse * uOpacity);
      }
    `,
  });
}

/**
 * Samples unique endpoint nodes plus regular structural dots along line segments
 * so every wall, column, roof ridge, and arch clearly reads as precision dots & lines.
 */
function sampleDotsFromSegments(segmentPositions: Float32Array, spacing: number): {
  positions: Float32Array;
  seeds: Float32Array;
} {
  const pts: number[] = [];
  const seen = new Set<string>();
  const pushUnique = (x: number, y: number, z: number) => {
    const key = `${Math.round(x * 40)},${Math.round(y * 40)},${Math.round(z * 40)}`;
    if (seen.has(key)) return;
    seen.add(key);
    pts.push(x, y, z);
  };

  for (let i = 0; i < segmentPositions.length; i += 6) {
    const ax = segmentPositions[i];
    const ay = segmentPositions[i + 1];
    const az = segmentPositions[i + 2];
    const bx = segmentPositions[i + 3];
    const by = segmentPositions[i + 4];
    const bz = segmentPositions[i + 5];

    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    const steps = Math.max(1, Math.min(18, Math.round(len / spacing)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      pushUnique(ax + dx * t, ay + dy * t, az + dz * t);
    }
  }

  const count = pts.length / 3;
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    seeds[i] = ((i * 0.6180339887) % 1);
  }
  return { positions: new Float32Array(pts), seeds };
}

/**
 * ============================================================================
 * HOW TO SWAP IN YOUR OWN .GLB MODEL (CONVERTED AUTOMATICALLY TO DOTS & LINES)
 * ============================================================================
 * 1. Drop your `.glb` inside `public/models/`, e.g. `public/models/villa.glb`.
 * 2. Set `INTRO_CONFIG.model.glbUrl = '/models/villa.glb'` in `src/landing-intro/config.ts`.
 * 3. Every mesh in your `.glb` is automatically converted to clean architectural
 *    edge lines (`EdgesGeometry`) + structural vertex dots (`Points`), grouped by name:
 *    - `foundation` / `plinth` / `base`
 *    - `step` / `stair`
 *    - `column` / `pillar`
 *    - `roof` / `dome` / `pediment`
 *    - `trim` / `gold`
 *    - `window` / `glass`
 *    - Everything else -> `walls`
 * ============================================================================
 */
export async function createDotsLinesBuilding(options?: {
  glbUrl?: string | null;
}): Promise<RoyalBuildingHandle> {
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

  const root = new THREE.Group();

  // Line & dot materials by architectural role (dynamically recolored by Cutaway / Blueprint / Golden modes)
  const ivoryLineMat = trackMat(
    new THREE.LineBasicMaterial({ color: INTRO_CONFIG.colors.ivoryLine, transparent: true, opacity: 0.88 }),
  );
  const warmLineMat = trackMat(
    new THREE.LineBasicMaterial({ color: INTRO_CONFIG.colors.warmStoneLine, transparent: true, opacity: 0.56 }),
  );
  const goldLineMat = trackMat(
    new THREE.LineBasicMaterial({ color: INTRO_CONFIG.colors.goldPrimary, transparent: true, opacity: 0.96 }),
  );
  const gridLineMat = trackMat(
    new THREE.LineBasicMaterial({ color: 0x2a355c, transparent: true, opacity: 0.48 }),
  );

  const ivoryDotMat = trackMat(createDotShaderMaterial(INTRO_CONFIG.colors.ivoryLine, 0.95));
  const goldDotMat = trackMat(createDotShaderMaterial(INTRO_CONFIG.colors.goldHighlight, 1.2));

  // Subtle architectural ground coordinate grid + gold horizon ring
  const gridPts: number[] = [];
  for (let i = -7; i <= 7; i++) {
    gridPts.push(i, 0, -5.5, i, 0, 5.5);
  }
  for (let j = -5; j <= 5; j++) {
    gridPts.push(-7, 0, j, 7, 0, j);
  }
  const gridGeo = trackGeo(new THREE.BufferGeometry());
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPts, 3));
  root.add(new THREE.LineSegments(gridGeo, gridLineMat));

  const ringPts: number[] = [];
  const ringSegs = 72;
  for (let i = 0; i < ringSegs; i++) {
    const a0 = (i / ringSegs) * Math.PI * 2;
    const a1 = ((i + 1) / ringSegs) * Math.PI * 2;
    ringPts.push(Math.cos(a0) * 6.3, 0.01, Math.sin(a0) * 6.3, Math.cos(a1) * 6.3, 0.01, Math.sin(a1) * 6.3);
  }
  const ringGeo = trackGeo(new THREE.BufferGeometry());
  ringGeo.setAttribute('position', new THREE.Float32BufferAttribute(ringPts, 3));
  root.add(new THREE.LineSegments(ringGeo, goldLineMat));

  const makePart = (startY: number): DotsLinesPart => {
    const group = new THREE.Group();
    root.add(group);
    const lines: THREE.LineSegments[] = [];
    const dots: THREE.Points[] = [];
    return {
      group,
      lines,
      dots,
      restingY: 0,
      startY,
      setDrawProgress(progress: number) {
        const p = Math.max(0, Math.min(1, progress));
        for (const line of lines) {
          const total = line.geometry.attributes.position.count;
          line.geometry.setDrawRange(0, Math.floor(total * p));
        }
        for (const pts of dots) {
          const total = pts.geometry.attributes.position.count;
          pts.geometry.setDrawRange(0, Math.floor(total * p));
        }
      },
    };
  };

  const parts: Record<BuildingPartKey, DotsLinesPart> = {
    foundation: makePart(-1.4),
    steps: makePart(-1.1),
    walls: makePart(-2.2),
    columns: makePart(-2.4),
    roof: makePart(2.6),
    trim: makePart(1.6),
    windows: makePart(-0.9),
  };

  const windowGlowMeshes: THREE.Mesh[] = [];
  const windowGlowMats: THREE.MeshBasicMaterial[] = [];

  const appendEdgesAndDots = (
    partKey: BuildingPartKey,
    geo: THREE.BufferGeometry,
    pos: [number, number, number],
    rot: [number, number, number],
    lineMat: THREE.LineBasicMaterial,
    dotMat: THREE.ShaderMaterial,
    thresholdAngle = 16,
    dotSpacing: number = INTRO_CONFIG.model.dotSpacing,
  ) => {
    const part = parts[partKey];
    const edges = trackGeo(new THREE.EdgesGeometry(geo, thresholdAngle));
    const lineSeg = new THREE.LineSegments(edges, lineMat);
    lineSeg.position.set(...pos);
    lineSeg.rotation.set(...rot);
    part.group.add(lineSeg);
    part.lines.push(lineSeg);

    const sampled = sampleDotsFromSegments(
      edges.attributes.position.array as Float32Array,
      dotSpacing,
    );
    const ptsGeo = trackGeo(new THREE.BufferGeometry());
    ptsGeo.setAttribute('position', new THREE.BufferAttribute(sampled.positions, 3));
    ptsGeo.setAttribute('aSeed', new THREE.BufferAttribute(sampled.seeds, 1));
    const points = new THREE.Points(ptsGeo, dotMat);
    points.position.set(...pos);
    points.rotation.set(...rot);
    part.group.add(points);
    part.dots.push(points);
  };

  const appendRawSegments = (
    partKey: BuildingPartKey,
    rawPoints: number[],
    lineMat: THREE.LineBasicMaterial,
    dotMat: THREE.ShaderMaterial,
    dotSpacing: number = INTRO_CONFIG.model.dotSpacing,
  ) => {
    const part = parts[partKey];
    const arr = new Float32Array(rawPoints);
    const geo = trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const lineSeg = new THREE.LineSegments(geo, lineMat);
    part.group.add(lineSeg);
    part.lines.push(lineSeg);

    const sampled = sampleDotsFromSegments(arr, dotSpacing);
    const ptsGeo = trackGeo(new THREE.BufferGeometry());
    ptsGeo.setAttribute('position', new THREE.BufferAttribute(sampled.positions, 3));
    ptsGeo.setAttribute('aSeed', new THREE.BufferAttribute(sampled.seeds, 1));
    const points = new THREE.Points(ptsGeo, dotMat);
    part.group.add(points);
    part.dots.push(points);
  };

  const glbUrl = options?.glbUrl ?? INTRO_CONFIG.model.glbUrl;
  let loadedCustom = false;

  if (glbUrl) {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(glbUrl);
      const sceneModel = gltf.scene;
      sceneModel.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(sceneModel);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const scale = INTRO_CONFIG.model.targetFootprint / Math.max(size.x, size.z, 0.01);
      const posOffset = new THREE.Vector3(-center.x * scale, -box.min.y * scale, -center.z * scale);

      sceneModel.traverse(child => {
        if (!(child instanceof THREE.Mesh)) return;
        const n = child.name.toLowerCase();
        const key: BuildingPartKey = /foundation|plinth|base/.test(n)
          ? 'foundation'
          : /step|stair/.test(n)
            ? 'steps'
            : /column|pillar/.test(n)
              ? 'columns'
              : /roof|dome|pediment/.test(n)
                ? 'roof'
                : /trim|gold|ornament/.test(n)
                  ? 'trim'
                  : /window|glass/.test(n)
                    ? 'windows'
                    : 'walls';

        const worldGeo = child.geometry.clone();
        worldGeo.applyMatrix4(child.matrixWorld);
        worldGeo.scale(scale, scale, scale);
        worldGeo.translate(posOffset.x, posOffset.y, posOffset.z);
        trackGeo(worldGeo);
        appendEdgesAndDots(
          key,
          worldGeo,
          [0, 0, 0],
          [0, 0, 0],
          key === 'trim' || key === 'windows' ? goldLineMat : ivoryLineMat,
          key === 'trim' || key === 'windows' ? goldDotMat : ivoryDotMat,
          18,
          0.45,
        );
      });
      loadedCustom = true;
    } catch (err) {
      console.warn('[DotsLinesBuilding] Failed to load custom .glb, using procedural dots & lines house:', err);
    }
  }

  if (!loadedCustom) {
    const box = (w: number, h: number, d: number) => trackGeo(new THREE.BoxGeometry(w, h, d));

    // 1. FOUNDATION — Two-tier architectural plinth + courtyard patio lines
    appendEdgesAndDots('foundation', box(9.4, 0.24, 6.6), [0, 0.12, 0], [0, 0, 0], warmLineMat, ivoryDotMat, 16, 0.52);
    appendEdgesAndDots('foundation', box(8.6, 0.28, 5.8), [0, 0.38, 0], [0, 0, 0], ivoryLineMat, goldDotMat, 16, 0.48);
    appendEdgesAndDots('trim', box(8.7, 0.04, 5.9), [0, 0.53, 0], [0, 0, 0], goldLineMat, goldDotMat, 16, 0.55);

    // 2. GRAND ENTRANCE STEPS
    for (let s = 0; s < 5; s++) {
      const stepW = 3.2 - s * 0.14;
      const stepY = 0.07 + s * 0.095;
      const stepZ = 3.55 - s * 0.22;
      appendEdgesAndDots('steps', box(stepW, 0.09, 0.26), [0, stepY, stepZ], [0, 0, 0], ivoryLineMat, goldDotMat, 16, 0.45);
    }

    // 3. WALLS & ARCHITECTURAL STRUCTURAL BAYS (Central Pavilion + Courtyard Wings)
    appendEdgesAndDots('walls', box(3.9, 2.55, 4.2), [0, 1.82, -0.25], [0, 0, 0], ivoryLineMat, ivoryDotMat, 16, 0.48);
    appendEdgesAndDots('walls', box(2.3, 2.18, 3.6), [-2.95, 1.63, -0.2], [0, 0, 0], ivoryLineMat, ivoryDotMat, 16, 0.48);
    appendEdgesAndDots('walls', box(2.3, 2.18, 3.6), [2.95, 1.63, -0.2], [0, 0, 0], ivoryLineMat, ivoryDotMat, 16, 0.48);

    // Vertical structural bay wireframe lines along wings & facade
    const bayPts: number[] = [];
    for (const bx of [-4.05, -2.95, -1.85, -0.95, 0.95, 1.85, 2.95, 4.05]) {
      bayPts.push(bx, 0.55, 1.61, bx, 2.72, 1.61);
      bayPts.push(bx, 0.55, -2.0, bx, 2.72, -2.0);
    }
    appendRawSegments('walls', bayPts, warmLineMat, ivoryDotMat, 0.46);

    // 4. COLONNADE COLUMNS (Fluted vertical line shafts + gold capital & plinth dot nodes)
    const columnCoords: Array<[number, number, number]> = [
      [-1.58, 0.55, 2.42],
      [-0.88, 0.55, 2.42],
      [0.88, 0.55, 2.42],
      [1.58, 0.55, 2.42],
      [-3.52, 0.55, 2.04],
      [-2.35, 0.55, 2.04],
      [2.35, 0.55, 2.04],
      [3.52, 0.55, 2.04],
    ];
    const colSegs: number[] = [];
    const capGeo = box(0.38, 0.12, 0.38);
    const baseGeo = box(0.36, 0.12, 0.36);

    for (const [cx, cy, cz] of columnCoords) {
      // 6 vertical flute lines per column
      for (let f = 0; f < 6; f++) {
        const a = (f / 6) * Math.PI * 2;
        const rx = Math.cos(a) * 0.11;
        const rz = Math.sin(a) * 0.11;
        colSegs.push(cx + rx, cy + 0.12, cz + rz, cx + rx, cy + 2.26, cz + rz);
      }
      appendEdgesAndDots('columns', baseGeo, [cx, cy + 0.06, cz], [0, 0, 0], warmLineMat, ivoryDotMat, 16, 0.35);
      appendEdgesAndDots('columns', capGeo, [cx, cy + 2.32, cz], [0, 0, 0], goldLineMat, goldDotMat, 16, 0.35);
    }
    appendRawSegments('columns', colSegs, ivoryLineMat, ivoryDotMat, 0.38);

    // 5. ROOF, PEDIMENT, DRUM & ARCHITECTURAL MERIDIAN DOME
    appendEdgesAndDots('roof', box(3.96, 0.24, 1.1), [0, 2.98, 2.1], [0, 0, 0], ivoryLineMat, goldDotMat, 16, 0.45);
    appendEdgesAndDots('roof', box(2.5, 0.2, 3.85), [-2.95, 2.82, -0.18], [0, 0, 0], ivoryLineMat, ivoryDotMat, 16, 0.48);
    appendEdgesAndDots('roof', box(2.5, 0.2, 3.85), [2.95, 2.82, -0.18], [0, 0, 0], ivoryLineMat, ivoryDotMat, 16, 0.48);
    appendEdgesAndDots('roof', box(4.25, 0.24, 4.4), [0, 3.22, -0.25], [0, 0, 0], ivoryLineMat, goldDotMat, 16, 0.48);

    // Classical triangular pediment lines + ridge truss
    const pedPts: number[] = [
      -1.98, 3.12, 2.62, 0, 3.92, 2.62,
      0, 3.92, 2.62, 1.98, 3.12, 2.62,
      -1.98, 3.12, 2.62, 1.98, 3.12, 2.62,
      -1.98, 3.12, 1.65, 0, 3.92, 1.65,
      0, 3.92, 1.65, 1.98, 3.12, 1.65,
      0, 3.92, 2.62, 0, 3.92, 1.65,
      -1.98, 3.12, 2.62, -1.98, 3.12, 1.65,
      1.98, 3.12, 2.62, 1.98, 3.12, 1.65,
    ];
    appendRawSegments('roof', pedPts, goldLineMat, goldDotMat, 0.36);

    // Architectural Drum + Wireframe Meridian Dome + Crown Spire (drawn purely with crisp latitude/longitude lines & dots!)
    const domePts: number[] = [];
    const domeCenterY = 4.02;
    const domeCenterZ = -0.25;
    const drumR = 1.24;
    const drumBot = 3.34;
    const drumTop = domeCenterY;
    const meridians = 16;
    const latRings = 5;

    for (let m = 0; m < meridians; m++) {
      const a0 = (m / meridians) * Math.PI * 2;
      const a1 = ((m + 1) / meridians) * Math.PI * 2;
      const x0 = Math.cos(a0) * drumR;
      const z0 = domeCenterZ + Math.sin(a0) * drumR;
      const x1 = Math.cos(a1) * drumR;
      const z1 = domeCenterZ + Math.sin(a1) * drumR;

      // Drum verticals + top/bottom rings
      domePts.push(x0, drumBot, z0, x0, drumTop, z0);
      domePts.push(x0, drumBot, z0, x1, drumBot, z1);
      domePts.push(x0, drumTop, z0, x1, drumTop, z1);

      // Dome meridian arc
      for (let lat = 0; lat < latRings; lat++) {
        const p0 = (lat / latRings) * (Math.PI * 0.5);
        const p1 = ((lat + 1) / latRings) * (Math.PI * 0.5);
        const r0 = Math.cos(p0) * 1.18;
        const y0 = domeCenterY + Math.sin(p0) * 1.24;
        const r1 = Math.cos(p1) * 1.18;
        const y1 = domeCenterY + Math.sin(p1) * 1.24;

        domePts.push(Math.cos(a0) * r0, y0, domeCenterZ + Math.sin(a0) * r0, Math.cos(a0) * r1, y1, domeCenterZ + Math.sin(a0) * r1);
        if (lat > 0) {
          domePts.push(Math.cos(a0) * r0, y0, domeCenterZ + Math.sin(a0) * r0, Math.cos(a1) * r0, y0, domeCenterZ + Math.sin(a1) * r0);
        }
      }
    }
    // Crown cupola & gold spire
    domePts.push(
      0, domeCenterY + 1.24, domeCenterZ, 0, domeCenterY + 2.02, domeCenterZ,
      -0.22, domeCenterY + 1.45, domeCenterZ, 0.22, domeCenterY + 1.45, domeCenterZ,
      0, domeCenterY + 1.45, domeCenterZ - 0.22, 0, domeCenterY + 1.45, domeCenterZ + 0.22,
    );
    appendRawSegments('roof', domePts, goldLineMat, goldDotMat, 0.34);

    // 6. TRIM ACCENTS (Cornices & roof line contours)
    appendEdgesAndDots('trim', box(2.58, 0.04, 3.92), [-2.95, 2.72, -0.18], [0, 0, 0], goldLineMat, goldDotMat, 16, 0.45);
    appendEdgesAndDots('trim', box(2.58, 0.04, 3.92), [2.95, 2.72, -0.18], [0, 0, 0], goldLineMat, goldDotMat, 16, 0.45);
    appendEdgesAndDots('trim', box(4.32, 0.05, 4.46), [0, 3.09, -0.25], [0, 0, 0], goldLineMat, goldDotMat, 16, 0.45);

    // 7. WINDOWS (Gold line mullions + glowing interior panes that illuminate one by one!)
    const addWindow = (w: number, h: number, x: number, y: number, z: number, rotY = 0) => {
      const hw = w / 2;
      const hh = h / 2;
      const cos = Math.cos(rotY);
      const sin = Math.sin(rotY);
      const rotPt = (lx: number, ly: number, lz: number): [number, number, number] => [
        x + lx * cos + lz * sin,
        y + ly,
        z - lx * sin + lz * cos,
      ];

      const pBL = rotPt(-hw, -hh, 0.02);
      const pBR = rotPt(hw, -hh, 0.02);
      const pTR = rotPt(hw, hh, 0.02);
      const pTL = rotPt(-hw, hh, 0.02);
      const pTM = rotPt(0, hh, 0.02);
      const pBM = rotPt(0, -hh, 0.02);
      const pML = rotPt(-hw, 0.1, 0.02);
      const pMR = rotPt(hw, 0.1, 0.02);

      appendRawSegments(
        'windows',
        [
          ...pBL, ...pBR,
          ...pBR, ...pTR,
          ...pTR, ...pTL,
          ...pTL, ...pBL,
          ...pBM, ...pTM,
          ...pML, ...pMR,
        ],
        goldLineMat,
        goldDotMat,
        0.38,
      );

      const glowMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: INTRO_CONFIG.colors.windowWarm,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      const pane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(w * 0.9, h * 0.92)), glowMat);
      pane.position.set(x, y, z);
      pane.rotation.y = rotY;
      parts.windows.group.add(pane);
      windowGlowMeshes.push(pane);
      windowGlowMats.push(glowMat);
    };

    addWindow(0.66, 1.22, -3.35, 1.62, 1.62);
    addWindow(0.66, 1.22, -2.52, 1.62, 1.62);
    addWindow(0.58, 1.48, -1.0, 1.54, 1.88);
    addWindow(0.92, 1.76, 0.0, 1.62, 1.88); // Grand center portal
    addWindow(0.58, 1.48, 1.0, 1.54, 1.88);
    addWindow(0.66, 1.22, 2.52, 1.62, 1.62);
    addWindow(0.66, 1.22, 3.35, 1.62, 1.62);
    addWindow(0.82, 1.18, -4.12, 1.62, -0.2, -Math.PI / 2);
    addWindow(0.82, 1.18, 4.12, 1.62, -0.2, Math.PI / 2);
    addWindow(0.48, 0.44, 0, 3.68, 1.02);
  }

  const allParts = Object.values(parts);

  return {
    root,
    parts,
    windowGlowMeshes,
    windowGlowMats,
    prepareForBuild() {
      for (const p of allParts) {
        p.group.position.y = p.startY;
        p.group.visible = false;
        p.setDrawProgress(0);
      }
      for (const m of windowGlowMats) m.opacity = 0;
    },
    settleImmediate() {
      for (const p of allParts) {
        p.group.position.y = p.restingY;
        p.group.visible = true;
        p.setDrawProgress(1);
      }
      for (const m of windowGlowMats) m.opacity = 0.24;
    },
    setVisualMode(mode) {
      if (mode === 'blueprint') {
        ivoryLineMat.color.setHex(INTRO_CONFIG.colors.blueprintCyan);
        ivoryLineMat.opacity = 0.92;
        warmLineMat.color.setHex(0x38bdf8);
        warmLineMat.opacity = 0.45;
        goldLineMat.color.setHex(0xe0f2fe);
        goldLineMat.opacity = 0.9;
        gridLineMat.color.setHex(0x1e3a5f);
        ivoryDotMat.uniforms.uColor.value.setHex(0x7dd3fc);
        goldDotMat.uniforms.uColor.value.setHex(0xffffff);
        for (const m of windowGlowMats) m.opacity = 0.08;
      } else if (mode === 'golden') {
        ivoryLineMat.color.setHex(INTRO_CONFIG.colors.goldHighlight);
        ivoryLineMat.opacity = 0.92;
        warmLineMat.color.setHex(INTRO_CONFIG.colors.goldPrimary);
        warmLineMat.opacity = 0.68;
        goldLineMat.color.setHex(0xffe599);
        goldLineMat.opacity = 1.0;
        gridLineMat.color.setHex(0x4b3d18);
        ivoryDotMat.uniforms.uColor.value.setHex(INTRO_CONFIG.colors.goldHighlight);
        goldDotMat.uniforms.uColor.value.setHex(0xfff4cc);
        for (const m of windowGlowMats) m.opacity = 0.42;
      } else {
        ivoryLineMat.color.setHex(INTRO_CONFIG.colors.ivoryLine);
        ivoryLineMat.opacity = 0.88;
        warmLineMat.color.setHex(INTRO_CONFIG.colors.warmStoneLine);
        warmLineMat.opacity = 0.56;
        goldLineMat.color.setHex(INTRO_CONFIG.colors.goldPrimary);
        goldLineMat.opacity = 0.96;
        gridLineMat.color.setHex(0x2a355c);
        ivoryDotMat.uniforms.uColor.value.setHex(INTRO_CONFIG.colors.ivoryLine);
        goldDotMat.uniforms.uColor.value.setHex(INTRO_CONFIG.colors.goldHighlight);
        for (const m of windowGlowMats) m.opacity = 0.26;
      }
    },
    update(elapsed, highlightPart) {
      ivoryDotMat.uniforms.uTime.value = elapsed;
      goldDotMat.uniforms.uTime.value = elapsed;
      goldDotMat.uniforms.uOpacity.value = highlightPart !== null ? 1.15 : 0.95;
    },
    dispose() {
      for (const g of disposableGeometries) g.dispose();
      for (const m of disposableMaterials) m.dispose();
    },
  };
}
