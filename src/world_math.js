// Pure deterministic math, procedural chunk generation, and 3D DDA occlusion.
// Intentionally free of Three.js and DOM imports so Node can import and test directly.

import {
  BLOCK_TYPES,
  CHUNK_SIZE,
  DEFAULT_SEED,
  NPC,
  SPAWN,
  TERRAIN,
} from './config.js';

const MAX_CACHE_ENTRIES = 160;
const chunkDataCache = new Map();

export function chunkKey(cx, cz) {
  return `${cx},${cz}`;
}

export function worldToChunk(wx, wz) {
  return {
    cx: Math.floor(wx / CHUNK_SIZE),
    cz: Math.floor(wz / CHUNK_SIZE),
  };
}

export function hash2D(x, z, seed = DEFAULT_SEED) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export function hashFloat2D(x, z, seed = DEFAULT_SEED) {
  return hash2D(x, z, seed) / 4294967296;
}

export function createRng(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function valueNoise2D(x, z, seed = DEFAULT_SEED) {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;

  const u = fade(xf);
  const v = fade(zf);

  const n00 = hashFloat2D(xi, zi, seed);
  const n10 = hashFloat2D(xi + 1, zi, seed);
  const n01 = hashFloat2D(xi, zi + 1, seed);
  const n11 = hashFloat2D(xi + 1, zi + 1, seed);

  const nx0 = lerp(n00, n10, u);
  const nx1 = lerp(n01, n11, u);
  return lerp(nx0, nx1, v);
}

export function fbm2D(x, z, seed = DEFAULT_SEED, octaves = 3) {
  let total = 0;
  let amplitude = 1;
  let frequency = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    total += valueNoise2D(x * frequency, z * frequency, seed + i * 1013) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }

  return total / norm;
}

export function getBiomeAt(wx, wz, seed = DEFAULT_SEED) {
  const n = fbm2D(wx * 0.022 + 31.7, wz * 0.022 - 17.3, seed + 7919, 2);
  if (n < 0.44) return 'meadow';
  if (n < 0.64) return 'ruins';
  return 'canyon';
}

export function getTerrainHeight(wx, wz, seed = DEFAULT_SEED) {
  const bx = Math.floor(wx);
  const bz = Math.floor(wz);
  const n = fbm2D(bx * 0.042, bz * 0.042, seed, 3);
  // Map smoothly onto [minHeight, maxHeight] with gentle terraced plateaus
  const span = TERRAIN.maxHeight - TERRAIN.minHeight;
  const raw = Math.round(n * (span + 0.6) - 0.3);
  return Math.max(TERRAIN.minHeight, Math.min(TERRAIN.maxHeight, raw));
}

function isNearSpawn(wx, wz) {
  const dx = wx + 0.5 - SPAWN.x;
  const dz = wz + 0.5 - SPAWN.z;
  return dx * dx + dz * dz < SPAWN.safeRadius * SPAWN.safeRadius;
}

function localBlockKey(lx, y, lz) {
  return `${lx},${y},${lz}`;
}

/**
 * Deterministically generates terrain heights, biomes, cover blocks,
 * traps, collectibles, and patrolling NPC definitions for a chunk.
 */
export function generateChunkData(cx, cz, seed = DEFAULT_SEED) {
  const cacheId = `${seed}:${cx},${cz}`;
  const cached = chunkDataCache.get(cacheId);
  if (cached) return cached;

  const baseX = cx * CHUNK_SIZE;
  const baseZ = cz * CHUNK_SIZE;
  const heights = new Int8Array(CHUNK_SIZE * CHUNK_SIZE);
  const biomes = new Array(CHUNK_SIZE * CHUNK_SIZE);

  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      const wx = baseX + lx;
      const wz = baseZ + lz;
      const idx = lz * CHUNK_SIZE + lx;
      heights[idx] = getTerrainHeight(wx, wz, seed);
      biomes[idx] = getBiomeAt(wx, wz, seed);
    }
  }

  const heightAt = (lx, lz) => heights[lz * CHUNK_SIZE + lx];
  const biomeAt = (lx, lz) => biomes[lz * CHUNK_SIZE + lx];

  const occupied = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE); // 1 = obstacle, 2 = trap/feature, 3 = shrub
  const coverMap = new Map();
  const coverBlocks = [];
  const shrubMap = new Map();
  const shrubs = [];

  const isCellInsideMargin = (lx, lz, margin = 1) =>
    lx >= margin && lx < CHUNK_SIZE - margin && lz >= margin && lz < CHUNK_SIZE - margin;

  const canPlaceFootprint = (cells, pad = 1) => {
    for (const [lx, lz] of cells) {
      if (!isCellInsideMargin(lx, lz, 1)) return false;
      if (isNearSpawn(baseX + lx, baseZ + lz)) return false;
      for (let dz = -pad; dz <= pad; dz++) {
        for (let dx = -pad; dx <= pad; dx++) {
          const nx = lx + dx;
          const nz = lz + dz;
          if (nx < 0 || nx >= CHUNK_SIZE || nz < 0 || nz >= CHUNK_SIZE) continue;
          if (occupied[nz * CHUNK_SIZE + nx] !== 0) return false;
        }
      }
    }
    return true;
  };

  const addCoverBlock = (lx, y, lz, type) => {
    const key = localBlockKey(lx, y, lz);
    if (coverMap.has(key)) return;
    coverMap.set(key, type);
    coverBlocks.push({
      lx,
      lz,
      x: baseX + lx,
      y,
      z: baseZ + lz,
      type,
      biome: biomeAt(lx, lz),
    });
  };

  const rng = createRng(hash2D(cx, cz, seed ^ 0x517cc1b7));

  // 1. Place deterministic cover structures (low walls, hedges, pillars, arches)
  const structureCount = 4 + Math.floor(rng() * 3); // 4..6 structures per chunk
  for (let s = 0; s < structureCount; s++) {
    const roll = rng();
    const horiz = rng() < 0.5;
    const dx = horiz ? 1 : 0;
    const dz = horiz ? 0 : 1;

    if (roll < 0.22) {
      // Arch (walkable underneath: pillars at 0 and 3, lintel at top)
      for (let attempt = 0; attempt < 12; attempt++) {
        const lx = 2 + Math.floor(rng() * (CHUNK_SIZE - 6));
        const lz = 2 + Math.floor(rng() * (CHUNK_SIZE - 6));
        const foot = [
          [lx, lz],
          [lx + dx, lz + dz],
          [lx + dx * 2, lz + dz * 2],
          [lx + dx * 3, lz + dz * 3],
        ];
        if (!canPlaceFootprint(foot, 1)) continue;
        const h0 = heightAt(lx, lz);
        const h3 = heightAt(lx + dx * 3, lz + dz * 3);
        const h1 = heightAt(lx + dx, lz + dz);
        const h2 = heightAt(lx + dx * 2, lz + dz * 2);
        const minH = Math.min(h0, h1, h2, h3);
        const maxH = Math.max(h0, h1, h2, h3);
        if (maxH - minH > 1) continue;

        const lintelY = maxH + 3;
        for (let y = h0 + 1; y <= lintelY; y++) addCoverBlock(lx, y, lz, BLOCK_TYPES.ARCH);
        for (let y = h3 + 1; y <= lintelY; y++) addCoverBlock(lx + dx * 3, y, lz + dz * 3, BLOCK_TYPES.ARCH);
        addCoverBlock(lx + dx, lintelY, lz + dz, BLOCK_TYPES.ARCH);
        addCoverBlock(lx + dx * 2, lintelY, lz + dz * 2, BLOCK_TYPES.ARCH);

        occupied[lz * CHUNK_SIZE + lx] = 1;
        occupied[(lz + dz * 3) * CHUNK_SIZE + (lx + dx * 3)] = 1;
        break;
      }
    } else if (roll < 0.48) {
      // Cover pillar (1x1, 3 blocks tall)
      for (let attempt = 0; attempt < 12; attempt++) {
        const lx = 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
        const lz = 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
        if (!canPlaceFootprint([[lx, lz]], 1)) continue;
        const h = heightAt(lx, lz);
        for (let y = h + 1; y <= h + 3; y++) {
          addCoverBlock(lx, y, lz, BLOCK_TYPES.PILLAR);
        }
        occupied[lz * CHUNK_SIZE + lx] = 1;
        break;
      }
    } else if (roll < 0.74) {
      // Low wall (3..4 blocks long, height 1 or 2)
      const len = 3 + Math.floor(rng() * 2);
      const wallHeight = rng() < 0.45 ? 1 : 2;
      for (let attempt = 0; attempt < 12; attempt++) {
        const lx = 2 + Math.floor(rng() * (CHUNK_SIZE - 6));
        const lz = 2 + Math.floor(rng() * (CHUNK_SIZE - 6));
        const cells = [];
        for (let i = 0; i < len; i++) cells.push([lx + dx * i, lz + dz * i]);
        if (!canPlaceFootprint(cells, 1)) continue;

        let minH = 99;
        let maxH = -99;
        for (const [cx0, cz0] of cells) {
          const ch = heightAt(cx0, cz0);
          if (ch < minH) minH = ch;
          if (ch > maxH) maxH = ch;
        }
        if (maxH - minH > 1) continue;

        for (const [cx0, cz0] of cells) {
          const ch = heightAt(cx0, cz0);
          for (let y = ch + 1; y <= ch + wallHeight; y++) {
            addCoverBlock(cx0, y, cz0, BLOCK_TYPES.WALL);
          }
          occupied[cz0 * CHUNK_SIZE + cx0] = 1;
        }
        break;
      }
    } else {
      // Hedge (2..4 blocks long, 2 blocks tall)
      const len = 2 + Math.floor(rng() * 3);
      for (let attempt = 0; attempt < 12; attempt++) {
        const lx = 2 + Math.floor(rng() * (CHUNK_SIZE - 6));
        const lz = 2 + Math.floor(rng() * (CHUNK_SIZE - 6));
        const cells = [];
        for (let i = 0; i < len; i++) cells.push([lx + dx * i, lz + dz * i]);
        if (!canPlaceFootprint(cells, 1)) continue;

        for (const [cx0, cz0] of cells) {
          const ch = heightAt(cx0, cz0);
          addCoverBlock(cx0, ch + 1, cz0, BLOCK_TYPES.HEDGE);
          addCoverBlock(cx0, ch + 2, cz0, BLOCK_TYPES.HEDGE);
          occupied[cz0 * CHUNK_SIZE + cx0] = 1;
        }
        break;
      }
    }
  }

  // Helper to check walkable cells for traps, collectibles, and NPC patrol paths
  const isWalkableLocal = (lx, lz) => {
    if (lx < 1 || lx >= CHUNK_SIZE - 1 || lz < 1 || lz >= CHUNK_SIZE - 1) return false;
    return occupied[lz * CHUNK_SIZE + lx] === 0;
  };

  // 2. Place Timed Spike Pads (2-3 per chunk)
  const traps = [];
  const spikeCount = 2 + Math.floor(rng() * 2);
  for (let i = 0; i < spikeCount; i++) {
    for (let attempt = 0; attempt < 16; attempt++) {
      const lx = 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
      const lz = 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
      if (!isWalkableLocal(lx, lz)) continue;
      if (isNearSpawn(baseX + lx, baseZ + lz)) continue;
      const h = heightAt(lx, lz);
      occupied[lz * CHUNK_SIZE + lx] = 2;
      traps.push({
        id: `spike:${cx},${cz}:${i}`,
        type: 'spike',
        x: baseX + lx + 0.5,
        y: h + 1,
        z: baseZ + lz + 0.5,
        bx: baseX + lx,
        bz: baseZ + lz,
        phaseOffset: rng() * 4.5,
      });
      break;
    }
  }

  // 3. Place Sweeping/Toggling Laser Beams (1 per chunk)
  const laserTargetCount = 1 + (rng() < 0.35 ? 1 : 0);
  for (let i = 0; i < laserTargetCount; i++) {
    for (let attempt = 0; attempt < 24; attempt++) {
      const horiz = rng() < 0.5;
      const dx = horiz ? 1 : 0;
      const dz = horiz ? 0 : 1;
      const span = 3 + Math.floor(rng() * 3); // 3..5 blocks between emitters
      const lx = 2 + Math.floor(rng() * (CHUNK_SIZE - 4 - dx * span));
      const lz = 2 + Math.floor(rng() * (CHUNK_SIZE - 4 - dz * span));

      const baseH = heightAt(lx, lz);
      let valid = true;
      for (let k = 0; k <= span; k++) {
        const cx0 = lx + dx * k;
        const cz0 = lz + dz * k;
        if (!isWalkableLocal(cx0, cz0)) {
          valid = false;
          break;
        }
        if (isNearSpawn(baseX + cx0, baseZ + cz0)) {
          valid = false;
          break;
        }
        if (heightAt(cx0, cz0) !== baseH) {
          valid = false;
          break;
        }
      }
      if (!valid) continue;

      // Mark emitters as occupied so NPCs don't walk through them
      occupied[lz * CHUNK_SIZE + lx] = 2;
      occupied[(lz + dz * span) * CHUNK_SIZE + (lx + dx * span)] = 2;

      traps.push({
        id: `laser:${cx},${cz}:${i}`,
        type: 'laser',
        x1: baseX + lx + 0.5,
        z1: baseZ + lz + 0.5,
        x2: baseX + lx + dx * span + 0.5,
        z2: baseZ + lz + dz * span + 0.5,
        y: baseH + 1,
        axis: horiz ? 'x' : 'z',
        phaseOffset: rng() * 4.3,
      });
      break;
    }
  }

  // 4. Place Patrolling Stealth NPCs (1-2 per chunk) with 2-4 connected walkable waypoints
  const npcs = [];
  const npcTargetCount = cx === 0 && cz === 0 ? 2 : 1 + (rng() < 0.45 ? 1 : 0);

  const isSegmentWalkable = (ax, az, bx0, bz0) => {
    const steps = Math.max(Math.abs(bx0 - ax), Math.abs(bz0 - az));
    if (steps === 0) return false;
    const sx = Math.sign(bx0 - ax);
    const sz = Math.sign(bz0 - az);
    let prevH = heightAt(ax, az);
    for (let k = 0; k <= steps; k++) {
      const cx0 = ax + sx * k;
      const cz0 = az + sz * k;
      if (cx0 < 1 || cx0 >= CHUNK_SIZE - 1 || cz0 < 1 || cz0 >= CHUNK_SIZE - 1) return false;
      if (occupied[cz0 * CHUNK_SIZE + cx0] === 1) return false;
      if (isNearSpawn(baseX + cx0, baseZ + cz0)) return false;
      const h = heightAt(cx0, cz0);
      if (Math.abs(h - prevH) > 1) return false;
      prevH = h;
    }
    return true;
  };

  for (let n = 0; n < npcTargetCount; n++) {
    let placedWaypoints = null;

    for (let attempt = 0; attempt < 30; attempt++) {
      // Bias first NPC in chunk (0,0) into the player's forward view corridor
      const sx =
        cx === 0 && cz === 0 && n === 0 && attempt < 10
          ? 6 + Math.floor(rng() * 5)
          : 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
      const sz =
        cx === 0 && cz === 0 && n === 0 && attempt < 10
          ? 6 + Math.floor(rng() * 5)
          : 2 + Math.floor(rng() * (CHUNK_SIZE - 4));

      if (occupied[sz * CHUNK_SIZE + sx] === 1 || isNearSpawn(baseX + sx, baseZ + sz)) continue;

      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      // Shuffle dirs deterministically
      for (let d = dirs.length - 1; d > 0; d--) {
        const j = Math.floor(rng() * (d + 1));
        const tmp = dirs[d];
        dirs[d] = dirs[j];
        dirs[j] = tmp;
      }

      // Try to build a 2-4 waypoint patrol path
      const desiredLen = 3 + Math.floor(rng() * 2); // 3..4 waypoints preferred
      const path = [[sx, sz]];
      let curX = sx;
      let curZ = sz;
      let lastDirIdx = -1;

      for (let step = 1; step < desiredLen; step++) {
        let extended = false;
        for (let d = 0; d < dirs.length; d++) {
          if (d === lastDirIdx) continue;
          const [ddx, ddz] = dirs[d];
          const dist = 3 + Math.floor(rng() * 4); // 3..6 blocks
          const nx = curX + ddx * dist;
          const nz = curZ + ddz * dist;
          if (!isSegmentWalkable(curX, curZ, nx, nz)) continue;
          if (path.some(([px, pz]) => px === nx && pz === nz)) continue;
          path.push([nx, nz]);
          curX = nx;
          curZ = nz;
          lastDirIdx = d;
          extended = true;
          break;
        }
        if (!extended) break;
      }

      if (path.length >= 2) {
        placedWaypoints = path.map(([lx, lz]) => ({
          x: baseX + lx + 0.5,
          y: heightAt(lx, lz) + 1,
          z: baseZ + lz + 0.5,
        }));
        break;
      }
    }

    if (placedWaypoints) {
      npcs.push({
        id: `npc:${cx},${cz}:${n}`,
        waypoints: placedWaypoints,
        speed: NPC.patrolSpeed,
        phaseOffset: rng(),
      });
    }
  }

  // 5. Place Collectibles (2-3 gold cubes near traps or patrol routes)
  const collectibles = [];
  const collectibleCount = 2 + Math.floor(rng() * 2);
  const usedCollectibleCells = new Set();

  for (let c = 0; c < collectibleCount; c++) {
    let placed = false;
    // Prefer placing near a trap or NPC waypoint
    const anchor =
      c === 0 && traps.length > 0
        ? { x: Math.floor(traps[0].x ?? traps[0].x1), z: Math.floor(traps[0].z ?? traps[0].z1) }
        : c === 1 && npcs.length > 0
          ? {
              x: Math.floor(npcs[0].waypoints[0].x),
              z: Math.floor(npcs[0].waypoints[0].z),
            }
          : null;

    for (let attempt = 0; attempt < 20; attempt++) {
      let lx;
      let lz;
      if (anchor && attempt < 10) {
        const ox = Math.floor(rng() * 5) - 2;
        const oz = Math.floor(rng() * 5) - 2;
        lx = anchor.x - baseX + ox;
        lz = anchor.z - baseZ + oz;
      } else {
        lx = 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
        lz = 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
      }

      if (!isWalkableLocal(lx, lz)) continue;
      if (isNearSpawn(baseX + lx, baseZ + lz)) continue;
      const cellKey = `${lx},${lz}`;
      if (usedCollectibleCells.has(cellKey)) continue;

      usedCollectibleCells.add(cellKey);
      const h = heightAt(lx, lz);
      collectibles.push({
        id: `gold:${cx},${cz}:${c}`,
        x: baseX + lx + 0.5,
        y: h + 1 + 0.85,
        z: baseZ + lz + 0.5,
      });
      placed = true;
      break;
    }

    if (!placed) continue;
  }

  // 6. Place Walk-Through Hiding Shrubs (5-7 per chunk) near cover and patrol routes
  const shrubTargetCount = cx === 0 && cz === 0 ? 7 : 5 + Math.floor(rng() * 3);
  for (let s = 0; s < shrubTargetCount; s++) {
    for (let attempt = 0; attempt < 22; attempt++) {
      // Guarantee visible shrubs in chunk (0,0) forward of spawn for immediate stealth options
      const lx =
        cx === 0 && cz === 0 && s < 2 && attempt < 12
          ? 5 + Math.floor(rng() * 5)
          : 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
      const lz =
        cx === 0 && cz === 0 && s < 2 && attempt < 12
          ? 5 + Math.floor(rng() * 5)
          : 2 + Math.floor(rng() * (CHUNK_SIZE - 4));

      if (!isWalkableLocal(lx, lz)) continue;
      if (isNearSpawn(baseX + lx, baseZ + lz)) continue;

      const h = heightAt(lx, lz);
      const y = h + 1;
      const key = localBlockKey(lx, y, lz);
      if (coverMap.has(key) || shrubMap.has(key)) continue;

      occupied[lz * CHUNK_SIZE + lx] = 3;
      const shrubObj = {
        lx,
        lz,
        x: baseX + lx,
        y,
        z: baseZ + lz,
        type: BLOCK_TYPES.SHRUB,
        biome: biomeAt(lx, lz),
      };
      shrubMap.set(key, shrubObj);
      shrubs.push(shrubObj);
      break;
    }
  }

  const chunkData = {
    cx,
    cz,
    seed,
    baseX,
    baseZ,
    heights,
    biomes,
    coverMap,
    coverBlocks,
    shrubMap,
    shrubs,
    traps,
    collectibles,
    npcs,
  };

  if (chunkDataCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = chunkDataCache.keys().next().value;
    chunkDataCache.delete(oldestKey);
  }
  chunkDataCache.set(cacheId, chunkData);

  return chunkData;
}

export function clearChunkDataCache() {
  chunkDataCache.clear();
}

/**
 * Returns the block type at integer world coordinates (wx, wy, wz).
 */
export function getBlockAt(wx, wy, wz, seed = DEFAULT_SEED) {
  const bx = Math.floor(wx);
  const by = Math.floor(wy);
  const bz = Math.floor(wz);

  if (by < 0) return BLOCK_TYPES.GROUND;

  const { cx, cz } = worldToChunk(bx, bz);
  const chunk = generateChunkData(cx, cz, seed);
  const lx = bx - chunk.baseX;
  const lz = bz - chunk.baseZ;
  const h = chunk.heights[lz * CHUNK_SIZE + lx];

  if (by <= h) return BLOCK_TYPES.GROUND;

  const key = localBlockKey(lx, by, lz);
  const cover = chunk.coverMap.get(key);
  if (cover !== undefined) return cover;
  if (chunk.shrubMap.has(key)) return BLOCK_TYPES.SHRUB;
  return BLOCK_TYPES.AIR;
}

export function isSolidBlockType(type) {
  return type !== BLOCK_TYPES.AIR && type !== BLOCK_TYPES.SHRUB;
}

export function isBlockSolidAt(wx, wy, wz, seed = DEFAULT_SEED) {
  return isSolidBlockType(getBlockAt(wx, wy, wz, seed));
}

/**
 * Returns the integer shrub cell { x, y, z, biome } if (wx, wy, wz) lies inside a shrub, or null.
 */
export function getShrubAt(wx, wy, wz, seed = DEFAULT_SEED) {
  const bx = Math.floor(wx);
  const by = Math.floor(wy);
  const bz = Math.floor(wz);
  if (by < 0) return null;

  const { cx, cz } = worldToChunk(bx, bz);
  const chunk = generateChunkData(cx, cz, seed);
  const lx = bx - chunk.baseX;
  const lz = bz - chunk.baseZ;
  return chunk.shrubMap.get(localBlockKey(lx, by, lz)) || null;
}

/**
 * Checks whether the 3D segment from origin to target intersects a sphere (e.g., smoke cloud).
 */
export function segmentIntersectsSphere(origin, target, center, radius) {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dz = target.z - origin.z;
  const lenSq = dx * dx + dy * dy + dz * dz;
  if (lenSq < 1e-8) {
    const ox = origin.x - center.x;
    const oy = origin.y - center.y;
    const oz = origin.z - center.z;
    return ox * ox + oy * oy + oz * oz <= radius * radius;
  }

  let t =
    ((center.x - origin.x) * dx +
      (center.y - origin.y) * dy +
      (center.z - origin.z) * dz) /
    lenSq;
  t = Math.max(0, Math.min(1, t));

  const closestX = origin.x + t * dx;
  const closestY = origin.y + t * dy;
  const closestZ = origin.z + t * dz;

  const distSq =
    (closestX - center.x) ** 2 +
    (closestY - center.y) ** 2 +
    (closestZ - center.z) ** 2;
  return distSq <= radius * radius;
}

/**
 * Returns true if any active smoke cloud intersects the sight segment.
 */
export function isSegmentBlockedBySmoke(origin, target, smokeClouds = []) {
  if (!smokeClouds || smokeClouds.length === 0) return false;
  for (const cloud of smokeClouds) {
    if (cloud.radius > 0 && segmentIntersectsSphere(origin, target, cloud, cloud.radius)) {
      return true;
    }
  }
  return false;
}

/**
 * 3D grid DDA line-of-sight traversal (Amanatides & Woo).
 * Returns true if no solid voxel blocks the segment from origin to target.
 */
export function hasLineOfSight(origin, target, isSolidFn) {
  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;
  const tx = target.x;
  const ty = target.y;
  const tz = target.z;

  const dx = tx - ox;
  const dy = ty - oy;
  const dz = tz - oz;

  let x = Math.floor(ox);
  let y = Math.floor(oy);
  let z = Math.floor(oz);

  const endX = Math.floor(tx);
  const endY = Math.floor(ty);
  const endZ = Math.floor(tz);

  if (isSolidFn(x, y, z)) return false;
  if (x === endX && y === endY && z === endZ) return true;

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  const tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity;

  let tMaxX =
    dx > 0
      ? (x + 1 - ox) / dx
      : dx < 0
        ? (ox - x) / -dx
        : Infinity;
  let tMaxY =
    dy > 0
      ? (y + 1 - oy) / dy
      : dy < 0
        ? (oy - y) / -dy
        : Infinity;
  let tMaxZ =
    dz > 0
      ? (z + 1 - oz) / dz
      : dz < 0
        ? (oz - z) / -dz
        : Infinity;

  const maxSteps =
    Math.abs(endX - x) + Math.abs(endY - y) + Math.abs(endZ - z) + 8;

  for (let i = 0; i < maxSteps; i++) {
    let tNext;
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      tNext = tMaxX;
      x += stepX;
      tMaxX += tDeltaX;
    } else if (tMaxY <= tMaxZ) {
      tNext = tMaxY;
      y += stepY;
      tMaxY += tDeltaY;
    } else {
      tNext = tMaxZ;
      z += stepZ;
      tMaxZ += tDeltaZ;
    }

    if (tNext > 1 - 1e-6) {
      return true;
    }

    if (isSolidFn(x, y, z)) {
      return false;
    }

    if (x === endX && y === endY && z === endZ) {
      return true;
    }
  }

  return true;
}

/**
 * Pure multi-stage stealth detection check:
 * 1. Distance <= effective vision range (35% shorter when sneaking)
 * 2. Shrub camouflage (invisible unless point-blank or guard was already ALERT)
 * 3. Horizontal angle <= NPC half-FOV (65 deg total)
 * 4. Smoke bomb occlusion
 * 5. Unobstructed 3D DDA line-of-sight
 */
export function checkNpcDetection(
  npcEye,
  npcForward,
  playerTarget,
  isSneaking,
  isSolidFn,
  options = {},
) {
  const { isHiddenInShrub = false, wasAlert = false, smokeClouds = [] } = options;

  const dx = playerTarget.x - npcEye.x;
  const dy = playerTarget.y - npcEye.y;
  const dz = playerTarget.z - npcEye.z;

  const distSq = dx * dx + dy * dy + dz * dz;
  const distance = Math.sqrt(distSq);
  const effectiveRange = isSneaking
    ? NPC.visionRange * NPC.sneakRangeMultiplier
    : NPC.visionRange;

  if (distSq > effectiveRange * effectiveRange) {
    return { visible: false, reason: 'range', distance };
  }

  if (isHiddenInShrub && !wasAlert && distance > NPC.shrubRevealDistance) {
    return { visible: false, reason: 'shrub', distance };
  }

  const horizDist = Math.hypot(dx, dz);
  if (horizDist > 1e-4) {
    const fwdLen = Math.hypot(npcForward.x, npcForward.z) || 1;
    const dot = (dx * npcForward.x + dz * npcForward.z) / (horizDist * fwdLen);
    const cosHalfFov = Math.cos(NPC.fovHalfRad);
    if (dot < cosHalfFov) {
      return { visible: false, reason: 'fov', distance };
    }
  }

  if (isSegmentBlockedBySmoke(npcEye, playerTarget, smokeClouds)) {
    return { visible: false, reason: 'smoke', distance };
  }

  const los = hasLineOfSight(npcEye, playerTarget, isSolidFn);
  return {
    visible: los,
    reason: los ? 'seen' : 'occluded',
    distance,
  };
}
