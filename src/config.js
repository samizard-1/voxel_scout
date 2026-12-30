// Centralized tunable constants for Voxel Scout (Shinobi Edition)

export const CHUNK_SIZE = 16;
export const RENDER_RADIUS = 3; // 7x7 chunks around player for sweeping vistas
export const UNLOAD_RADIUS = RENDER_RADIUS + 1;
export const BLOCK_SIZE = 1;
export const DEFAULT_SEED = 1337;

export const TERRAIN = {
  minHeight: 0,
  maxHeight: 22,
  seaLevel: 5,
  foothillHeight: 9,
  mountainHeight: 14,
  snowHeight: 18,
};

export const BLOCK_TYPES = {
  AIR: 0,
  GROUND: 1,
  WALL: 2,
  PILLAR: 3,
  HEDGE: 4,
  ARCH: 5,
  WATER: 7, // Non-solid water column below sea level
  BRIDGE: 8, // Solid wooden bridge deck / stepping stone
  WOOD: 9, // Solid tree trunk / timber post
  LEAVES: 10, // Solid tree canopy block
  ROCK: 11, // Solid boulder / mountain rock outcrop
  REED: 12, // Walk-through shoreline reeds
  TOWER_STONE: 13, // Solid control tower masonry
  TOWER_TRIM: 14, // Solid control tower trim & lookout rim
};

// Spawn anchor in world coordinates (chunk 0, 0)
export const SPAWN = {
  x: 2.5,
  z: 2.5,
  safeRadius: 3.5,
  initialYaw: -Math.PI * 0.75, // Facing (+X, +Z) across chunk (0, 0)
};

export const BIOMES = {
  ocean: {
    name: 'Azure Sea',
    top: 0xd9c79e,
    side: 0xc2ae84,
    sub: 0xa69470,
    cliff: 0x7d8a96,
    wall: 0xe6dec8,
    pillar: 0xd4cab2,
    hedge: 0x3b8c42,
    arch: 0xede6d5,
    trunk: 0x8b5e3c,
    leaves: 0x3fa34d,
    leavesHighlight: 0x62c466,
    rock: 0x8894a0,
  },
  beach: {
    name: 'Sunlit Coast',
    top: 0xf0dc9c,
    side: 0xdec782,
    sub: 0xc9b16e,
    cliff: 0x9aa3ad,
    wall: 0xede4d0,
    pillar: 0xdccfb8,
    hedge: 0x4b9949,
    arch: 0xf4eee0,
    trunk: 0x8f6642,
    leaves: 0x4db853,
    leavesHighlight: 0x74d672,
    rock: 0x949ea8,
  },
  meadow: {
    name: 'Emerald Meadow',
    top: 0x5cc961,
    side: 0x4ba850,
    sub: 0x9b7653,
    cliff: 0x8a95a2,
    wall: 0xd9d4c7,
    pillar: 0xcbc4b4,
    hedge: 0x3b8c42,
    arch: 0xe3ded1,
    trunk: 0x7f5539,
    leaves: 0x3da34d,
    leavesHighlight: 0x60c966,
    rock: 0x88929e,
  },
  ruins: {
    name: 'Sunlit Ruins',
    top: 0xe6cb8a,
    side: 0xd1b26e,
    sub: 0xb89660,
    cliff: 0xb59c76,
    wall: 0xeae2d0,
    pillar: 0xd8cdb8,
    hedge: 0x6ba353,
    arch: 0xf2ece0,
    trunk: 0x8c6849,
    leaves: 0x65a34e,
    leavesHighlight: 0x86c468,
    rock: 0xb8a68e,
  },
  canyon: {
    name: 'Warm Canyon',
    top: 0xe08d58,
    side: 0xc97442,
    sub: 0xa65830,
    cliff: 0xb8663d,
    wall: 0xedd3b4,
    pillar: 0xd9b38c,
    hedge: 0x769e49,
    arch: 0xf5e0c6,
    trunk: 0x7a5138,
    leaves: 0x6a994e,
    leavesHighlight: 0x8cb866,
    rock: 0xc47d56,
  },
  foothills: {
    name: 'Pine Foothills',
    top: 0x4ea854,
    side: 0x3f8f45,
    sub: 0x7d6b59,
    cliff: 0x7c8794,
    wall: 0xd4d8de,
    pillar: 0xbfc6cf,
    hedge: 0x2d7a47,
    arch: 0xe2e6ec,
    trunk: 0x634532,
    leaves: 0x236e46,
    leavesHighlight: 0x338f5c,
    rock: 0x7e8a98,
  },
  alpine: {
    name: 'Alpine Peaks',
    top: 0x8d99a6,
    side: 0x758290,
    sub: 0x65717e,
    cliff: 0x6e7b8a,
    wall: 0xe2e8f0,
    pillar: 0xcbd5e1,
    hedge: 0x246b48,
    arch: 0xf1f5f9,
    trunk: 0x543c2c,
    leaves: 0x1e5c40,
    leavesHighlight: 0x2d7d57,
    rock: 0x778594,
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

  collectible: 0xffd700,
  collectibleGlow: 0xfff3a0,

  // Water, coastlines, cliffs, snow, bridges & flora
  waterShallow: 0x38d2eb,
  waterMid: 0x169ce0,
  waterDeep: 0x0b6ec2,
  waterFoam: 0xe0f7ff,
  waterRunRipple: 0x7dd3fc,
  waterSplash: 0xe0f2fe,
  sandBed: 0xd6c294,
  sandShore: 0xf0dc9c,
  snowTop: 0xf4f8fc,
  snowSide: 0xdce7f2,
  cliffStone: 0x828f9c,
  bridgePlank: 0xb88454,
  bridgePost: 0x825834,
  reedBase: 0x4d8c32,
  reedTip: 0x74b843,

  // Control tower structure, mage & staff
  towerStone: 0x64748b,
  towerStoneLight: 0x94a3b8,
  towerTrim: 0xd97706,
  towerParapet: 0x475569,
  towerBeaconIdle: 0xf59e0b,
  towerBeaconAlert: 0xff3b1f,
  towerMageRobe: 0x7f1d1d,
  towerMageTrim: 0xf59e0b,
  towerMageHood: 0x450a0a,
  towerMageSkin: 0x1e293b,
  towerMageEyeIdle: 0x38bdf8,
  towerMageEyeAlert: 0xff5722,
  towerStaffWood: 0x5c3a21,
  towerStaffGold: 0xfbbf24,
  towerConeIdle: 0x38bdf8,
  towerConeAlert: 0xff4500,

  // Fireball projectile
  fireballCore: 0xfff7b2,
  fireballOuter: 0xff6b1a,
  fireballGlow: 0xff2e00,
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
  touchAutoTurnSpeed: 2.15,
  touchBackTurnSpeed: 1.35,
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

  // Water Traversal (Wade + Swim + Shinobi Water-Running)
  wadeSpeed: 5.8,
  swimSpeed: 5.5,
  waterRunSpeed: 9.8,
  waterRunMinEntrySpeed: 6.2,
  waterRunMaxDuration: 2.8,
  waterRunRechargeRate: 1.8,
  swimSurfaceOffset: 1.05,
  waterJumpVelocity: 8.1,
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

export const TOWER = {
  shaftHeight: 5, // Rises 5 blocks above base plinth top; standing surface is platformY + 1
  visionRange: 26.0,
  sneakRangeMultiplier: 0.72,
  fovDegrees: 110,
  fovHalfRad: ((110 * Math.PI) / 180) * 0.5,
  scanSpeed: 0.55, // rad/s
  mageEyeHeight: 1.75,
  staffTipHeight: 2.25,
  staffForwardOffset: 0.68,
  chargeDuration: 0.55,
  fireCooldown: 2.1,
  alertHoldDuration: 1.8,
  warningLingerDuration: 0.65,
};

export const FIREBALL = {
  speed: 12.0, // Slow enough to visibly dodge, faster than walkSpeed (8.6) & waterRunSpeed (9.8) so linear lead hits constant-velocity runners
  hitRadius: 0.4,
  damage: 1,
  maxLifetime: 6.5,
  trailInterval: 0.055,
};
