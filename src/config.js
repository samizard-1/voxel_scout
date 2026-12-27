// Centralized tunable constants for Voxel Scout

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
  },
};

export const COLORS = {
  sky: 0x87cefa,
  fog: 0xb8e2fc,
  hemiSky: 0xeaf7ff,
  hemiGround: 0x7aa362,
  sun: 0xfff5dc,

  playerBody: 0x2b7de9,
  playerHead: 0xffd6a5,
  playerTrim: 0x1e4f9a,
  playerPack: 0xf4a261,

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
  walkSpeed: 6.5,
  sneakSpeed: 3.6,
  jumpVelocity: 8.6,
  gravity: 22.0,
  halfWidth: 0.3,
  standHeight: 1.75,
  sneakHeight: 1.15,
  standEyeHeight: 1.5,
  sneakEyeHeight: 0.9,
  turnSpeed: 2.2,
  mouseSensitivity: 0.0024,
  maxHearts: 3,
  invulnDuration: 1.2,
  knockbackSpeed: 7.0,
  thirdPersonDistance: 6.2,
  thirdPersonHeight: 2.8,
  minPitch: -0.95,
  maxPitch: 0.85,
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
