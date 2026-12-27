// Centralized tunable constants for Voxel Scout (Shinobi Edition)

export const CHUNK_SIZE = 16;
export const RENDER_RADIUS = 2; // 5x5 chunks around player
export const UNLOAD_RADIUS = RENDER_RADIUS + 1;
export const BLOCK_SIZE = 1;
export const DEFAULT_SEED = 1337;

export const TERRAIN = {
  minHeight: 0,
  maxHeight: 5,
};

export const BLOCK_TYPES = {
  AIR: 0,
  GROUND: 1,
  WALL: 2,
  PILLAR: 3,
  HEDGE: 4,
  ARCH: 5,
  SHRUB: 6, // Walk-through leafy foliage for crouch-hiding
};

// Spawn anchor in world coordinates (chunk 0, 0)
export const SPAWN = {
  x: 2.5,
  z: 2.5,
  safeRadius: 3.5,
  initialYaw: -Math.PI * 0.75, // Facing (+X, +Z) across chunk (0, 0)
};

export const BIOMES = {
  meadow: {
    name: 'Meadow',
    top: 0x5cc961,
    side: 0x4ba850,
    sub: 0x9b7653,
    wall: 0xd9d4c7,
    pillar: 0xcbc4b4,
    hedge: 0x3b8c42,
    arch: 0xe3ded1,
    shrub: 0x2ea043,
    shrubHighlight: 0x4ade80,
  },
  ruins: {
    name: 'Sunlit Ruins',
    top: 0xe6cb8a,
    side: 0xd1b26e,
    sub: 0xb89660,
    wall: 0xeae2d0,
    pillar: 0xd8cdb8,
    hedge: 0x6ba353,
    arch: 0xf2ece0,
    shrub: 0x4d9a42,
    shrubHighlight: 0x74c655,
  },
  canyon: {
    name: 'Warm Canyon',
    top: 0xe08d58,
    side: 0xc97442,
    sub: 0xa65830,
    wall: 0xedd3b4,
    pillar: 0xd9b38c,
    hedge: 0x769e49,
    arch: 0xf5e0c6,
    shrub: 0x558f3d,
    shrubHighlight: 0x84b856,
  },
};

export const COLORS = {
  sky: 0x87cefa,
  fog: 0xb8e2fc,
  hemiSky: 0xeaf7ff,
  hemiGround: 0x7aa362,
  sun: 0xfff5dc,

  // Classic Shinobi palette with crisp teal headband
  ninjaSuit: 0x1e2433,
  ninjaSuitDark: 0x121722,
  ninjaWrap: 0x334155,
  ninjaHeadband: 0x14b8a6,
  ninjaHeadbandBright: 0x2dd4bf,
  ninjaSkin: 0xf7cfa0,
  ninjaEyeWhite: 0xf8fafc,
  ninjaEyePupil: 0x0f172a,

  // Ninja ability VFX
  magicJumpGlow: 0x2dd4bf,
  magicJumpCore: 0xccfbf1,
  dashAfterimage: 0x14b8a6,
  smokeCloud: 0xe2e8f0,
  smokeCloudBright: 0xf8fafc,

  npcBody: 0x374151,
  npcHead: 0xe5e7eb,
  npcAccent: 0x4b5563,
  npcVisorPatrol: 0x38bdf8,
  npcVisorSuspicious: 0xfacc15,
  npcVisorAlert: 0xff4444,

  conePatrol: 0x14b8a6,
  coneSuspicious: 0xfacc15,
  coneAlert: 0xef4444,

  spikeBase: 0x64748b,
  spikeWarning: 0xf59e0b,
  spikeActive: 0xf43f5e,
  spikeMetal: 0xf1f5f9,

  laserEmitter: 0x475569,
  laserWarning: 0xfbbf24,
  laserBeam: 0xff3b8d,

  collectible: 0xffd700,
  collectibleGlow: 0xfff3a0,
};

export const PLAYER = {
  walkSpeed: 8.6,
  sneakSpeed: 4.9,
  jumpVelocity: 8.6,
  doubleJumpVelocity: 8.4,
  maxAirJumps: 1,
  gravity: 22.0,
  halfWidth: 0.25,
  standHeight: 1.72,
  sneakHeight: 1.05,
  standEyeHeight: 1.48,
  sneakEyeHeight: 0.85,
  turnSpeed: 2.3,
  mouseSensitivity: 0.0024,
  maxHearts: 3,
  invulnDuration: 1.2,
  knockbackSpeed: 7.0,
  thirdPersonDistance: 6.0,
  thirdPersonHeight: 2.65,
  minPitch: -0.95,
  maxPitch: 0.85,

  // Wall scaling (Hold Space + Auto-Mantle)
  climbSpeed: 5.4,
  climbMaxHeight: 4.5,
  climbDetectDist: 0.38,
  mantleDuration: 0.2,

  // Shadow Dash / Roll
  dashSpeed: 16.5,
  dashDuration: 0.24,
  dashCooldown: 1.6,

  // Smoke Bomb
  smokeRadius: 2.8,
  smokeDuration: 3.6,
  smokeCooldown: 7.0,
};

export const TRAPS = {
  spike: {
    idleDuration: 2.0,
    warningDuration: 1.0,
    activeDuration: 1.5,
  },
  laser: {
    offDuration: 1.8,
    warningDuration: 0.7,
    onDuration: 1.8,
  },
};

export const NPC = {
  visionRange: 11.0,
  sneakRangeMultiplier: 0.65, // 35% range reduction when sneaking
  shrubRevealDistance: 1.35, // Point-blank reveal distance inside a shrub
  fovDegrees: 65,
  fovHalfRad: ((65 * Math.PI) / 180) * 0.5,
  patrolSpeed: 2.6,
  chaseSpeed: 4.6,
  suspiciousFillTime: 0.8,
  suspiciousDrainRate: 0.55,
  alertHoldDuration: 3.5,
  eyeHeight: 1.45,
  catchDistance: 1.05,
};
