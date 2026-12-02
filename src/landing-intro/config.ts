/**
 * ============================================================================
 * NOPPLE DOTS & LINES 3D ARCHITECTURE CONFIGURATION
 * ============================================================================
 * CUSTOMIZE COLORS, TIMING, DENSITY, AND OPTIONAL .GLB MODEL HERE:
 * - Swap `model.glbUrl` to convert any `.glb` / `.gltf` building into glowing dots & lines.
 * - Adjust `colors` for cutaway, blueprint, and golden-hour modes.
 * - Adjust `timing` (seconds) for the building construction sequence played on page load.
 * ============================================================================
 */

export const INTRO_CONFIG = {
  /** CUSTOMIZE COLORS: Deep royal stage, ivory/gold architectural dots & lines */
  colors: {
    navyTop: 0x0b1026,       // Deep royal navy (#0B1026)
    navyBottom: 0x050711,    // Near-black horizon (#050711)
    ivoryLine: 0xf5efe0,     // Ivory structural edge lines (#F5EFE0)
    warmStoneLine: 0xd6ccb6, // Subtle secondary limestone contours
    goldPrimary: 0xc9a227,   // Metallic gold trim lines & dots (#C9A227)
    goldHighlight: 0xf1d98a, // Bright vertex node dots (#F1D98A)
    windowWarm: 0xffd57e,    // Warm gold interior window glow
    blueprintCyan: 0x7dd3fc, // Blueprint mode precision CAD lines
    floorNavy: 0x090e22,     // Faint ground coordinate grid
  },

  /** CUSTOMIZE TIMING (seconds): Building sequence runs on every website load/update */
  timing: {
    goldLineDuration: 0.55,   // Horizon gold baseline sweep
    buildRiseStart: 0.18,     // Piece-by-piece construction starts
    partDuration: 0.72,       // Stroke-draw + rise duration per structural stage
    partStagger: 0.24,        // Delay between foundation -> steps -> walls -> columns -> roof -> trim
    orbitIntroDuration: 3.1,  // Initial architectural sweep around the rising house
    raysStart: 1.55,          // Top-left volumetric god rays sweep across the facade
    raysDuration: 1.65,
    windowsStart: 1.85,       // Warm gold windows illuminate one by one
    windowsStagger: 0.09,
    returningDuration: 0.65,  // Crisp headline/nav entrance
  },

  /**
   * CUSTOMIZE 3D MODEL:
   * Set `glbUrl` to a `.glb` inside `public/`, e.g. `'/models/my-house.glb'`.
   * Leave `null` to generate the procedural Royal Courtyard Pavilion from dots & lines.
   */
  model: {
    glbUrl: null as string | null,
    targetFootprint: 8.6,
    dotSpacing: 0.42, // Distance (meters) between sampled architectural edge dots
  },

  /** PERFORMANCE CAPS */
  performance: {
    maxPixelRatio: 2,
    desktopParticles: 150,
    mobileParticles: 42,
  },
} as const;

export function isLightweightDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const narrow = window.innerWidth <= 768;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const lowCores = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4;
  return narrow || coarse || lowCores;
}
