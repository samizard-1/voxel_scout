// Pure deterministic math, procedural chunk generation, and 3D DDA occlusion.
// Intentionally free of Three.js and DOM imports so Node can import and test directly.

import {
  BLOCK_TYPES,
  CHUNK_SIZE,
  DEFAULT_SEED,
  FIREBALL,
  NPC,
  SPAWN,
  TERRAIN,
  TOWER,
} from './config.js';

const MAX_CACHE_ENTRIES = 240;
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

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function stretch01(v, low = 0.24, high = 0.76) {
  return clamp((v - low) / (high - low), 0, 1);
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

function ridgedFbm2D(x, z, seed = DEFAULT_SEED, octaves = 3) {
  let total = 0;
  let amplitude = 1;
  let frequency = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2D(x * frequency, z * frequency, seed + i * 1597);
    const r = 1 - Math.abs(n * 2 - 1);
    total += r * r * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }

  return total / norm;
}

/**
 * Pure domain-warped geological terrain field:
 * - Continentalness separates oceans, sunlit coasts, lowlands, pine foothills, and alpine mountains
 * - Ridged noise builds climbable terraced mountain ridges & foothills
 * - Inland lake basins and warped river channels carve lakes, valleys, and gorges
 * - Gentle spawn-zone blend keeps chunk (0,0) dry and playable with vistas nearby
 */
export function getTerrainInfo(wx, wz, seed = DEFAULT_SEED) {
  const bx = Math.floor(wx);
  const bz = Math.floor(wz);

  // Domain warp so coastlines, mountain ranges, and rivers curve organically
  const warpX = (fbm2D(bx * 0.014 + 13.7, bz * 0.014 - 9.2, seed + 1301, 2) - 0.5) * 26;
  const warpZ = (fbm2D(bx * 0.014 - 21.4, bz * 0.014 + 17.8, seed + 2609, 2) - 0.5) * 26;
  const ux = bx + warpX;
  const uz = bz + warpZ;

  // 1. Macro continentalness [0..1] (oceans -> coast -> plains -> foothills -> mountains)
  const contRaw = fbm2D(ux * 0.0115 + 4.3, uz * 0.0115 - 6.1, seed + 101, 3);
  const cont = stretch01(contRaw, 0.25, 0.75);

  // 2. Ridged mountain & foothill relief [0..1]
  const ridge = clamp(ridgedFbm2D(ux * 0.021 - 8.4, uz * 0.021 + 12.6, seed + 2027, 3), 0, 1);
  const detail = fbm2D(bx * 0.048, bz * 0.048, seed + 4099, 2);

  // 3. Regional climate (meadow / ruins / canyon in lowlands)
  const climate = stretch01(
    fbm2D(ux * 0.016 + 31.7, uz * 0.016 - 17.3, seed + 7919, 2),
    0.25,
    0.75,
  );

  // 4. Base elevation curve from continentalness + mountain ridge amplification
  let rawH;
  if (cont < 0.27) {
    // Ocean basin rising smoothly toward coastline
    const t = smoothstep(0.05, 0.27, cont);
    rawH = lerp(0.5, TERRAIN.seaLevel - 0.4, t) + (detail - 0.5) * 1.4;
  } else if (cont < 0.37) {
    // Coastline & sunlit beaches
    const t = smoothstep(0.27, 0.37, cont);
    rawH = lerp(TERRAIN.seaLevel - 0.4, TERRAIN.seaLevel + 1.4, t) + (detail - 0.5) * 0.8;
  } else if (cont < 0.58) {
    // Rolling lowland valleys (meadows, sunlit ruins, canyon floors)
    const t = smoothstep(0.37, 0.58, cont);
    rawH = lerp(TERRAIN.seaLevel + 1.1, TERRAIN.foothillHeight - 0.5, t) + (detail - 0.5) * 2.2;
  } else if (cont < 0.76) {
    // Foothills & terraced highlands
    const t = smoothstep(0.58, 0.76, cont);
    const foothillLift = lerp(0.5, 5.8, t) * (0.55 + ridge * 0.65);
    rawH = TERRAIN.foothillHeight - 0.8 + foothillLift + (detail - 0.5) * 1.8;
  } else {
    // Dramatic alpine mountain ranges
    const t = smoothstep(0.76, 0.98, cont);
    const peakLift = lerp(5.2, 13.8, t) * (0.48 + ridge * 0.85);
    rawH = TERRAIN.foothillHeight + 0.5 + peakLift + (detail - 0.5) * 1.4;
  }

  // 5. Inland lake basins in lowland/midland areas
  const lakeField = stretch01(
    fbm2D(ux * 0.023 - 15.2, uz * 0.023 + 27.9, seed + 6133, 2),
    0.25,
    0.75,
  );
  let isLake = false;
  if (cont >= 0.34 && cont <= 0.68 && lakeField < 0.22) {
    const lakeT = smoothstep(0.22, 0.06, lakeField);
    const lakeBed = lerp(TERRAIN.seaLevel - 0.8, TERRAIN.seaLevel - 3.0, lakeT);
    rawH = lerp(rawH, lakeBed, lakeT * 0.92);
    if (lakeT > 0.3) isLake = true;
  }

  // 6. Domain-warped carved rivers & gorges
  const riverField = fbm2D(ux * 0.0125 + 41.2, uz * 0.0125 - 29.6, seed + 5113, 2);
  const riverDist = Math.abs(riverField - 0.5);
  const riverWidth = 0.036;
  const valleyWidth = 0.088;
  let isRiver = false;

  if (cont > 0.24 && riverDist < valleyWidth) {
    // Carve valley banks down toward river level (creating canyon gorges in foothills/mountains)
    const valleyT = smoothstep(valleyWidth, riverWidth, riverDist);
    const bankTarget = TERRAIN.seaLevel + 1.2 + Math.max(0, cont - 0.6) * 2.5;
    rawH = lerp(rawH, Math.min(rawH, bankTarget), valleyT * 0.68);

    if (riverDist < riverWidth) {
      const chanT = smoothstep(riverWidth, 0.008, riverDist);
      const bedTarget = lerp(TERRAIN.seaLevel - 0.8, TERRAIN.seaLevel - 2.3, chanT);
      rawH = lerp(rawH, bedTarget, chanT * 0.96);
      if (chanT > 0.35) isRiver = true;
    }
  }

  // 7. Keep spawn plateau dry and navigable while preserving nearby scenic terrain
  const sdx = bx + 0.5 - SPAWN.x;
  const sdz = bz + 0.5 - SPAWN.z;
  const spawnDist = Math.hypot(sdx, sdz);
  if (spawnDist < 15) {
    const safeT = smoothstep(15, 7, spawnDist);
    const spawnFloor = TERRAIN.seaLevel + 1.2 + (detail - 0.5) * 0.9;
    rawH = lerp(rawH, spawnFloor, safeT);
    if (safeT > 0.5) {
      isLake = false;
      isRiver = false;
    }
  }

  // Subtle climbable terracing on high mountain slopes so shinobi wall-climb reaches ledges naturally
  if (rawH > TERRAIN.foothillHeight + 1) {
    const above = rawH - TERRAIN.foothillHeight;
    const stepSize = 2.0;
    const terraced =
      TERRAIN.foothillHeight +
      Math.floor(above / stepSize) * stepSize +
      smoothstep(0.25, 0.85, (above % stepSize) / stepSize) * stepSize;
    rawH = lerp(rawH, terraced, 0.35);
  }

  const height = clamp(Math.round(rawH), TERRAIN.minHeight, TERRAIN.maxHeight);
  const isWater = height < TERRAIN.seaLevel;
  const waterDepth = isWater ? TERRAIN.seaLevel - height : 0;
  const isOcean = isWater && cont < 0.31 && !isRiver && !isLake;

  // Determine elevation + hydrology + climate biome
  let biome;
  if (isOcean) {
    biome = 'ocean';
  } else if (height >= TERRAIN.mountainHeight) {
    biome = 'alpine';
  } else if (height >= TERRAIN.foothillHeight) {
    biome = climate > 0.72 && height < TERRAIN.mountainHeight - 1 ? 'canyon' : 'foothills';
  } else if (isWater) {
    biome = 'beach';
  } else if (height === TERRAIN.seaLevel && (cont < 0.38 || isRiver || isLake || lakeField < 0.28 || riverDist < 0.055)) {
    biome = 'beach';
  } else if (climate < 0.44) {
    biome = 'meadow';
  } else if (climate < 0.72) {
    biome = 'ruins';
  } else {
    biome = 'canyon';
  }

  return {
    height,
    biome,
    isWater,
    waterDepth,
    isRiver: isWater && isRiver,
    isLake: isWater && isLake,
    isOcean,
    continentalness: cont,
    ridge,
  };
}

export function getBiomeAt(wx, wz, seed = DEFAULT_SEED) {
  return getTerrainInfo(wx, wz, seed).biome;
}

export function getTerrainHeight(wx, wz, seed = DEFAULT_SEED) {
  return getTerrainInfo(wx, wz, seed).height;
}

export function getWaterDepth(wx, wz, seed = DEFAULT_SEED) {
  const h = getTerrainHeight(wx, wz, seed);
  return h < TERRAIN.seaLevel ? TERRAIN.seaLevel - h : 0;
}

export function isWaterAt(wx, wy, wz, seed = DEFAULT_SEED) {
  const by = Math.floor(wy);
  const h = getTerrainHeight(wx, wz, seed);
  return h < TERRAIN.seaLevel && by > h && by <= TERRAIN.seaLevel;
}

export function getWaterSurfaceY() {
  return TERRAIN.seaLevel + 0.78;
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
 * Deterministically generates terrain heights, biomes, water columns, bridges,
 * trees/boulders/reeds, cover blocks, collectibles, and patrolling NPCs for a chunk.
 */
export function generateChunkData(cx, cz, seed = DEFAULT_SEED) {
  const cacheId = `${seed}:${cx},${cz}`;
  const cached = chunkDataCache.get(cacheId);
  if (cached) return cached;

  const baseX = cx * CHUNK_SIZE;
  const baseZ = cz * CHUNK_SIZE;
  const heights = new Int8Array(CHUNK_SIZE * CHUNK_SIZE);
  const biomes = new Array(CHUNK_SIZE * CHUNK_SIZE);
  const waterCells = [];

  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      const wx = baseX + lx;
      const wz = baseZ + lz;
      const idx = lz * CHUNK_SIZE + lx;
      const info = getTerrainInfo(wx, wz, seed);
      heights[idx] = info.height;
      biomes[idx] = info.biome;
      if (info.isWater) {
        waterCells.push({
          lx,
          lz,
          x: wx,
          z: wz,
          bottomY: info.height,
          depth: info.waterDepth,
          isOcean: info.isOcean,
        });
      }
    }
  }

  const heightAt = (lx, lz) => heights[lz * CHUNK_SIZE + lx];
  const biomeAt = (lx, lz) => biomes[lz * CHUNK_SIZE + lx];
  const isDryLocal = (lx, lz) => heightAt(lx, lz) >= TERRAIN.seaLevel;

  // 0 = free, 1 = solid obstacle/tree/boulder, 2 = bridge, 3 = reed
  const occupied = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);
  const coverMap = new Map();
  const coverBlocks = [];
  const bridgeTops = new Map(); // `${lx},${lz}` -> top walkable Y (blockY + 1)
  const reedMap = new Map();
  const reeds = [];

  const isCellInsideMargin = (lx, lz, margin = 1) =>
    lx >= margin && lx < CHUNK_SIZE - margin && lz >= margin && lz < CHUNK_SIZE - margin;

  const canPlaceFootprint = (cells, pad = 1, requireDry = true) => {
    for (const [lx, lz] of cells) {
      if (!isCellInsideMargin(lx, lz, 1)) return false;
      if (isNearSpawn(baseX + lx, baseZ + lz)) return false;
      if (requireDry && !isDryLocal(lx, lz)) return false;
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

  const addCoverBlock = (lx, y, lz, type, extra = null) => {
    if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE) return;
    const key = localBlockKey(lx, y, lz);
    if (coverMap.has(key)) return;
    coverMap.set(key, type);
    const entry = {
      lx,
      lz,
      x: baseX + lx,
      y,
      z: baseZ + lz,
      type,
      biome: biomeAt(lx, lz),
    };
    if (extra) Object.assign(entry, extra);
    coverBlocks.push(entry);
  };

  const rng = createRng(hash2D(cx, cz, seed ^ 0x517cc1b7));

  // 0. Procedural Bridges & Stepping Stones across narrow water channels (rivers & coves)
  const bridges = [];
  if (waterCells.length >= 4 && waterCells.length < CHUNK_SIZE * CHUNK_SIZE - 8) {
    const tryBridgeAxis = (horiz) => {
      const scanLines = [];
      for (let line = 3; line <= CHUNK_SIZE - 4; line += 2) {
        scanLines.push(line);
      }
      // Shuffle scan lines deterministically
      for (let i = scanLines.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = scanLines[i];
        scanLines[i] = scanLines[j];
        scanLines[j] = tmp;
      }

      for (const line of scanLines) {
        // Find a contiguous water span of 2..7 blocks bounded by dry banks on both ends
        let spanStart = -1;
        for (let pos = 1; pos < CHUNK_SIZE - 1; pos++) {
          const lx = horiz ? pos : line;
          const lz = horiz ? line : pos;
          const isWater = !isDryLocal(lx, lz);

          if (isWater && spanStart === -1) {
            const prevLx = horiz ? pos - 1 : line;
            const prevLz = horiz ? line : pos - 1;
            const bankH = heightAt(prevLx, prevLz);
            if (bankH >= TERRAIN.seaLevel && bankH <= TERRAIN.seaLevel + 2) {
              spanStart = pos;
            }
          } else if (!isWater && spanStart !== -1) {
            const spanEnd = pos - 1;
            const spanLen = spanEnd - spanStart + 1;
            const bankEndH = heightAt(lx, lz);
            const bankStartH = heightAt(horiz ? spanStart - 1 : line, horiz ? line : spanStart - 1);

            if (
              spanLen >= 2 &&
              spanLen <= 7 &&
              bankEndH >= TERRAIN.seaLevel &&
              bankEndH <= TERRAIN.seaLevel + 2 &&
              Math.abs(bankEndH - bankStartH) <= 1
            ) {
              // Build bridge deck flush with lower shore (at least seaLevel)
              const deckY = Math.max(TERRAIN.seaLevel, Math.min(bankStartH, bankEndH));
              let deckWidth = spanLen >= 3 ? 2 : 1;

              const laneFits = (wOffset) => {
                for (let p = spanStart; p <= spanEnd; p++) {
                  const bx = horiz ? p : line + wOffset;
                  const bz = horiz ? line + wOffset : p;
                  if (bx <= 0 || bx >= CHUNK_SIZE - 1 || bz <= 0 || bz >= CHUNK_SIZE - 1) return false;
                  if (occupied[bz * CHUNK_SIZE + bx] !== 0) return false;
                  if (heightAt(bx, bz) >= deckY) return false;
                }
                return true;
              };

              let canBuild = laneFits(0);
              if (canBuild && deckWidth === 2 && !laneFits(1)) {
                deckWidth = 1;
              }

              if (canBuild) {
                const cells = [];
                for (let p = spanStart; p <= spanEnd; p++) {
                  for (let w = 0; w < deckWidth; w++) {
                    const bx = horiz ? p : line + w;
                    const bz = horiz ? line + w : p;
                    const bedH = heightAt(bx, bz);
                    addCoverBlock(bx, deckY, bz, BLOCK_TYPES.BRIDGE, { axis: horiz ? 'x' : 'z' });
                    bridgeTops.set(`${bx},${bz}`, deckY + 1);
                    occupied[bz * CHUNK_SIZE + bx] = 2;
                    cells.push({ x: baseX + bx, y: deckY, z: baseZ + bz });

                    // Corner support pilings into riverbed at bridge ends
                    if ((p === spanStart || p === spanEnd) && bedH < deckY) {
                      for (let py = bedH + 1; py < deckY; py++) {
                        addCoverBlock(bx, py, bz, BLOCK_TYPES.WOOD, { isPiling: true });
                      }
                    }
                  }
                }

                // Mark shore entry cells so obstacles don't block bridge approaches
                const startEntryX = horiz ? spanStart - 1 : line;
                const startEntryZ = horiz ? line : spanStart - 1;
                const endEntryX = horiz ? spanEnd + 1 : line;
                const endEntryZ = horiz ? line : spanEnd + 1;
                if (occupied[startEntryZ * CHUNK_SIZE + startEntryX] === 0) {
                  occupied[startEntryZ * CHUNK_SIZE + startEntryX] = 2;
                }
                if (occupied[endEntryZ * CHUNK_SIZE + endEntryX] === 0) {
                  occupied[endEntryZ * CHUNK_SIZE + endEntryX] = 2;
                }

                bridges.push({
                  axis: horiz ? 'x' : 'z',
                  deckY,
                  width: deckWidth,
                  length: spanLen,
                  cells,
                });
                return true;
              }
            }
            spanStart = -1;
          }
        }
      }
      return false;
    };

    const firstHoriz = rng() < 0.5;
    if (!tryBridgeAxis(firstHoriz)) {
      tryBridgeAxis(!firstHoriz);
    }
  }

  // 0b. Control Towers (1 guaranteed in chunk (1,1) ahead of spawn; sparse across 2x2 macro-cells)
  const towers = [];
  const macroX = Math.floor(cx / 2);
  const macroZ = Math.floor(cz / 2);
  let wantsTower = false;
  if (macroX === 0 && macroZ === 0) {
    wantsTower = cx === 1 && cz === 1;
  } else {
    const macroHash = hash2D(macroX, macroZ, seed ^ 0x3a91c5b3);
    const chosenLx = macroHash & 1;
    const chosenLz = (macroHash >>> 1) & 1;
    const spawnRoll = ((macroHash >>> 8) & 0xff) / 255;
    wantsTower = cx === macroX * 2 + chosenLx && cz === macroZ * 2 + chosenLz && spawnRoll < 0.78;
  }

  if (wantsTower) {
    const candidates = [];
    for (let lz = 3; lz <= CHUNK_SIZE - 4; lz++) {
      for (let lx = 3; lx <= CHUNK_SIZE - 4; lx++) {
        candidates.push([lx, lz]);
      }
    }

    if (cx === 1 && cz === 1) {
      candidates.sort(
        (a, b) =>
          Math.hypot(a[0] - 6, a[1] - 6) - Math.hypot(b[0] - 6, b[1] - 6),
      );
    } else {
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = candidates[i];
        candidates[i] = candidates[j];
        candidates[j] = tmp;
      }
    }

    for (const [tlx, tlz] of candidates) {
      const foot = [];
      let minH = 99;
      let maxH = -99;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const lx = tlx + dx;
          const lz = tlz + dz;
          foot.push([lx, lz]);
          const ch = heightAt(lx, lz);
          if (ch < minH) minH = ch;
          if (ch > maxH) maxH = ch;
        }
      }

      if (maxH - minH > 2) continue;
      if (!canPlaceFootprint(foot, 1, true)) continue;

      const baseTop = maxH + 1;
      const platformY = baseTop + TOWER.shaftHeight - 1;

      // Foundation fill up to baseTop (corners trimmed at baseTop)
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const lx = tlx + dx;
          const lz = tlz + dz;
          const isCorner = Math.abs(dx) === 1 && Math.abs(dz) === 1;
          const groundH = heightAt(lx, lz);
          for (let y = groundH + 1; y <= baseTop; y++) {
            const useTrim = y === baseTop && isCorner;
            addCoverBlock(
              lx,
              y,
              lz,
              useTrim ? BLOCK_TYPES.TOWER_TRIM : BLOCK_TYPES.TOWER_STONE,
            );
          }
        }
      }

      // Solid masonry shaft with mid-band corner trim and alternating masonry accent
      for (let y = baseTop + 1; y < platformY; y++) {
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const lx = tlx + dx;
            const lz = tlz + dz;
            const isCorner = Math.abs(dx) === 1 && Math.abs(dz) === 1;
            if (isCorner && y === baseTop + 2) {
              addCoverBlock(lx, y, lz, BLOCK_TYPES.TOWER_TRIM);
            } else {
              const isAccent = !isCorner && ((dx + dz + y) & 1) === 0;
              addCoverBlock(lx, y, lz, BLOCK_TYPES.TOWER_STONE, { isAccent });
            }
          }
        }
      }

      // Lookout platform: stone center, trimmed outer rim (keep platformY + 1 open for clear sightlines)
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const lx = tlx + dx;
          const lz = tlz + dz;
          const isCenter = dx === 0 && dz === 0;
          addCoverBlock(
            lx,
            platformY,
            lz,
            isCenter ? BLOCK_TYPES.TOWER_STONE : BLOCK_TYPES.TOWER_TRIM,
          );
          occupied[lz * CHUNK_SIZE + lx] = 1;
        }
      }

      towers.push({
        id: `tower:${cx},${cz}:0`,
        x: baseX + tlx + 0.5,
        y: platformY + 1,
        z: baseZ + tlz + 0.5,
        baseY: maxH + 1,
        platformY,
        initialYaw: cx === 1 && cz === 1 ? -Math.PI * 0.75 - 0.25 : rng() * Math.PI * 2,
        scanDir: cx === 1 && cz === 1 ? 1 : rng() < 0.5 ? 1 : -1,
      });
      break;
    }
  }

  // 1. Place deterministic cover structures (low walls, hedges, pillars, arches) on dry land
  const structureCount = 3 + Math.floor(rng() * 3); // 3..5 structures per dry chunk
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
        if (!canPlaceFootprint(foot, 1, true)) continue;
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
        if (!canPlaceFootprint([[lx, lz]], 1, true)) continue;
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
        if (!canPlaceFootprint(cells, 1, true)) continue;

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
      // Hedge (2..4 blocks long, 2 blocks tall; skip alpine snow/beach sand)
      const len = 2 + Math.floor(rng() * 3);
      for (let attempt = 0; attempt < 12; attempt++) {
        const lx = 2 + Math.floor(rng() * (CHUNK_SIZE - 6));
        const lz = 2 + Math.floor(rng() * (CHUNK_SIZE - 6));
        const cells = [];
        for (let i = 0; i < len; i++) cells.push([lx + dx * i, lz + dz * i]);
        if (!canPlaceFootprint(cells, 1, true)) continue;
        const b0 = biomeAt(lx, lz);
        if (b0 === 'alpine' || b0 === 'beach') continue;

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

  // 1b. Biome- & Altitude-Specific Natural Scenery Props (Trees, Boulders, Shoreline Reeds)
  const trees = [];
  const treeTargetCount = 3 + Math.floor(rng() * 4); // 3..6 trees attempted per chunk
  for (let t = 0; t < treeTargetCount; t++) {
    for (let attempt = 0; attempt < 14; attempt++) {
      // Keep margin >= 2 so 3x3 canopies remain cleanly inside this chunk
      const lx = 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
      const lz = 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
      if (!canPlaceFootprint([[lx, lz]], 2, true)) continue;

      const h = heightAt(lx, lz);
      const b = biomeAt(lx, lz);
      if (b === 'ocean' || b === 'beach' || b === 'canyon') continue;
      if (h >= TERRAIN.snowHeight) continue; // Above timberline on snowy peaks
      if (b === 'ruins' && rng() < 0.45) continue;

      const isPine = b === 'foothills' || b === 'alpine' || (b === 'meadow' && h >= TERRAIN.foothillHeight - 1);
      const trunkHeight = isPine ? 3 + Math.floor(rng() * 2) : 3;

      for (let y = h + 1; y <= h + trunkHeight; y++) {
        addCoverBlock(lx, y, lz, BLOCK_TYPES.WOOD, { treeStyle: isPine ? 'pine' : 'oak' });
      }

      if (isPine) {
        // Tiered conical pine foliage starting at h + 3 so player walks underneath cleanly
        const baseLeafY = h + 3;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dz === 0 && baseLeafY <= h + trunkHeight) continue;
            addCoverBlock(lx + dx, baseLeafY, lz + dz, BLOCK_TYPES.LEAVES, {
              treeStyle: 'pine',
              highlight: Math.abs(dx) + Math.abs(dz) === 1,
            });
          }
        }
        // Mid cross layer
        const midY = baseLeafY + 1;
        for (const [dx, dz] of [
          [0, 0],
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          addCoverBlock(lx + dx, midY, lz + dz, BLOCK_TYPES.LEAVES, {
            treeStyle: 'pine',
            highlight: dx === 0 && dz === 0,
          });
        }
        // Crisp pine spire tip
        addCoverBlock(lx, midY + 1, lz, BLOCK_TYPES.LEAVES, { treeStyle: 'pine', highlight: true });
      } else {
        // Broad blocky meadow/ruins oak canopy (3x3x2 with trimmed upper corners)
        const baseLeafY = h + 3;
        for (let dy = 0; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dy === 1 && Math.abs(dx) === 1 && Math.abs(dz) === 1) continue;
              if (dy === 0 && dx === 0 && dz === 0) continue;
              addCoverBlock(lx + dx, baseLeafY + dy, lz + dz, BLOCK_TYPES.LEAVES, {
                treeStyle: 'oak',
                highlight: dy === 1,
              });
            }
          }
        }
        addCoverBlock(lx, baseLeafY + 2, lz, BLOCK_TYPES.LEAVES, { treeStyle: 'oak', highlight: true });
      }

      occupied[lz * CHUNK_SIZE + lx] = 1;
      trees.push({ x: baseX + lx, y: h + 1, z: baseZ + lz, style: isPine ? 'pine' : 'oak', biome: b });
      break;
    }
  }

  // Boulders / rock outcrops on slopes, foothills, alpine ridges, and canyons
  const boulderTargetCount = 2 + Math.floor(rng() * 3);
  for (let r = 0; r < boulderTargetCount; r++) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const lx = 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
      const lz = 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
      if (!canPlaceFootprint([[lx, lz]], 1, true)) continue;
      const b = biomeAt(lx, lz);
      const h = heightAt(lx, lz);
      if (b !== 'foothills' && b !== 'alpine' && b !== 'canyon' && h < TERRAIN.foothillHeight - 1 && rng() < 0.7) {
        continue;
      }

      addCoverBlock(lx, h + 1, lz, BLOCK_TYPES.ROCK);
      if (rng() < 0.45 && h < TERRAIN.maxHeight - 1) {
        addCoverBlock(lx, h + 2, lz, BLOCK_TYPES.ROCK);
      }
      occupied[lz * CHUNK_SIZE + lx] = 1;
      break;
    }
  }

  // Shoreline reeds along water edges (non-solid decorative lakeside/riverbank flora)
  for (let lz = 1; lz < CHUNK_SIZE - 1; lz++) {
    for (let lx = 1; lx < CHUNK_SIZE - 1; lx++) {
      if (occupied[lz * CHUNK_SIZE + lx] !== 0) continue;
      if (isNearSpawn(baseX + lx, baseZ + lz)) continue;
      const h = heightAt(lx, lz);
      if (h !== TERRAIN.seaLevel && h !== TERRAIN.seaLevel + 1) continue;

      const nearWater =
        !isDryLocal(lx - 1, lz) ||
        !isDryLocal(lx + 1, lz) ||
        !isDryLocal(lx, lz - 1) ||
        !isDryLocal(lx, lz + 1);
      if (!nearWater) continue;

      if (hashFloat2D(baseX + lx, baseZ + lz, seed + 9311) < 0.28) {
        const y = h + 1;
        const key = localBlockKey(lx, y, lz);
        if (coverMap.has(key)) continue;
        occupied[lz * CHUNK_SIZE + lx] = 3;
        const reedObj = {
          lx,
          lz,
          x: baseX + lx,
          y,
          z: baseZ + lz,
          type: BLOCK_TYPES.REED,
          biome: biomeAt(lx, lz),
        };
        reedMap.set(key, reedObj);
        reeds.push(reedObj);
      }
    }
  }

  // Helper to check dry, walkable cells for collectibles and NPC patrol paths
  const isWalkableLocal = (lx, lz) => {
    if (lx < 1 || lx >= CHUNK_SIZE - 1 || lz < 1 || lz >= CHUNK_SIZE - 1) return false;
    if (!isDryLocal(lx, lz)) return false;
    return occupied[lz * CHUNK_SIZE + lx] === 0;
  };

  // 2. Place Patrolling Stealth NPCs (1-2 per dry chunk) with 2-4 connected dry walkable waypoints
  const npcs = [];
  const npcTargetCount = cx === 0 && cz === 0 ? 2 : 1 + (rng() < 0.45 ? 1 : 0);

  const isSegmentWalkable = (ax, az, bx0, bz0) => {
    const steps = Math.max(Math.abs(bx0 - ax), Math.abs(bz0 - az));
    if (steps === 0) return false;
    const sx = Math.sign(bx0 - ax);
    const sz = Math.sign(bz0 - az);
    if (!isDryLocal(ax, az)) return false;
    let prevH = heightAt(ax, az);
    for (let k = 0; k <= steps; k++) {
      const cx0 = ax + sx * k;
      const cz0 = az + sz * k;
      if (cx0 < 1 || cx0 >= CHUNK_SIZE - 1 || cz0 < 1 || cz0 >= CHUNK_SIZE - 1) return false;
      if (!isDryLocal(cx0, cz0)) return false;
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

    for (let attempt = 0; attempt < 32; attempt++) {
      const sx =
        cx === 0 && cz === 0 && n === 0 && attempt < 12
          ? 6 + Math.floor(rng() * 5)
          : 2 + Math.floor(rng() * (CHUNK_SIZE - 4));
      const sz =
        cx === 0 && cz === 0 && n === 0 && attempt < 12
          ? 6 + Math.floor(rng() * 5)
          : 2 + Math.floor(rng() * (CHUNK_SIZE - 4));

      if (!isDryLocal(sx, sz) || occupied[sz * CHUNK_SIZE + sx] === 1 || isNearSpawn(baseX + sx, baseZ + sz)) {
        continue;
      }

      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (let d = dirs.length - 1; d > 0; d--) {
        const j = Math.floor(rng() * (d + 1));
        const tmp = dirs[d];
        dirs[d] = dirs[j];
        dirs[j] = tmp;
      }

      const desiredLen = 3 + Math.floor(rng() * 2);
      const path = [[sx, sz]];
      let curX = sx;
      let curZ = sz;
      let lastDirIdx = -1;

      for (let step = 1; step < desiredLen; step++) {
        let extended = false;
        for (let d = 0; d < dirs.length; d++) {
          if (d === lastDirIdx) continue;
          const [ddx, ddz] = dirs[d];
          const dist = 3 + Math.floor(rng() * 4);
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

  // 3. Place Collectibles (2-3 gold cubes near patrol routes, bridges, or high peaks)
  const collectibles = [];
  const collectibleCount = 2 + Math.floor(rng() * 2);
  const usedCollectibleCells = new Set();

  // Bonus mountain summit / ridge peak target if chunk has high terrain
  let peakCell = null;
  let peakH = TERRAIN.foothillHeight + 1;
  for (let lz = 2; lz < CHUNK_SIZE - 2; lz++) {
    for (let lx = 2; lx < CHUNK_SIZE - 2; lx++) {
      if (occupied[lz * CHUNK_SIZE + lx] !== 0) continue;
      const h = heightAt(lx, lz);
      if (h > peakH) {
        peakH = h;
        peakCell = { lx, lz, h };
      }
    }
  }

  for (let c = 0; c < collectibleCount; c++) {
    if (c === 0 && peakCell && !isNearSpawn(baseX + peakCell.lx, baseZ + peakCell.lz)) {
      const cellKey = `${peakCell.lx},${peakCell.lz}`;
      usedCollectibleCells.add(cellKey);
      collectibles.push({
        id: `gold:${cx},${cz}:${c}`,
        x: baseX + peakCell.lx + 0.5,
        y: peakCell.h + 1 + 0.85,
        z: baseZ + peakCell.lz + 0.5,
      });
      continue;
    }

    const anchor =
      c === 1 && npcs.length > 0
        ? {
            x: Math.floor(npcs[0].waypoints[0].x),
            z: Math.floor(npcs[0].waypoints[0].z),
          }
        : null;

    for (let attempt = 0; attempt < 22; attempt++) {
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
    waterCells,
    bridges,
    bridgeTops,
    trees,
    coverMap,
    coverBlocks,
    reedMap,
    reeds,
    collectibles,
    npcs,
    towers,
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
  if (chunk.reedMap && chunk.reedMap.has(key)) return BLOCK_TYPES.REED;
  if (h < TERRAIN.seaLevel && by <= TERRAIN.seaLevel) return BLOCK_TYPES.WATER;
  return BLOCK_TYPES.AIR;
}

export function isSolidBlockType(type) {
  return (
    type !== BLOCK_TYPES.AIR &&
    type !== BLOCK_TYPES.WATER &&
    type !== BLOCK_TYPES.REED
  );
}

export function isBlockSolidAt(wx, wy, wz, seed = DEFAULT_SEED) {
  return isSolidBlockType(getBlockAt(wx, wy, wz, seed));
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
 * 2. Horizontal angle <= NPC half-FOV (65 deg total)
 * 3. Smoke bomb occlusion
 * 4. Unobstructed 3D DDA line-of-sight
 */
export function checkNpcDetection(
  npcEye,
  npcForward,
  playerTarget,
  isSneaking,
  isSolidFn,
  options = {},
) {
  const { smokeClouds = [] } = options;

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

/**
 * Pure multi-stage detection check for Control Tower mage enemies:
 * 1. 3D distance <= effective vision range (reduced when sneaking)
 * 2. Horizontal angle <= TOWER half-FOV (skipped when ignoreFov is true)
 * 3. Smoke bomb occlusion
 * 4. Unobstructed 3D DDA line-of-sight
 */
export function checkTowerDetection(
  towerEye,
  towerForward,
  playerTarget,
  isSneaking,
  isSolidFn,
  options = {},
) {
  const { smokeClouds = [], ignoreFov = false } = options;

  const dx = playerTarget.x - towerEye.x;
  const dy = playerTarget.y - towerEye.y;
  const dz = playerTarget.z - towerEye.z;

  const distSq = dx * dx + dy * dy + dz * dz;
  const distance = Math.sqrt(distSq);
  const effectiveRange = isSneaking
    ? TOWER.visionRange * TOWER.sneakRangeMultiplier
    : TOWER.visionRange;

  if (distSq > effectiveRange * effectiveRange) {
    return { visible: false, reason: 'range', distance };
  }

  if (!ignoreFov) {
    const horizDist = Math.hypot(dx, dz);
    if (horizDist > 1e-4) {
      const fwdLen = Math.hypot(towerForward.x, towerForward.z) || 1;
      const dot = (dx * towerForward.x + dz * towerForward.z) / (horizDist * fwdLen);
      const cosHalfFov = Math.cos(TOWER.fovHalfRad);
      if (dot < cosHalfFov) {
        return { visible: false, reason: 'fov', distance };
      }
    }
  }

  if (isSegmentBlockedBySmoke(towerEye, playerTarget, smokeClouds)) {
    return { visible: false, reason: 'smoke', distance };
  }

  const los = hasLineOfSight(towerEye, playerTarget, isSolidFn);
  return {
    visible: los,
    reason: los ? 'seen' : 'occluded',
    distance,
  };
}

function solveQuadraticTime(rx, ry, rz, vx, vy, vz, speed) {
  const c = rx * rx + ry * ry + rz * rz;
  if (c < 1e-8) return 0;

  const a = vx * vx + vy * vy + vz * vz - speed * speed;
  const b = 2 * (rx * vx + ry * vy + rz * vz);

  if (Math.abs(a) < 1e-6) {
    return b < -1e-6 ? -c / b : null;
  }

  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;

  const sqrtD = Math.sqrt(disc);
  const t1 = (-b - sqrtD) / (2 * a);
  const t2 = (-b + sqrtD) / (2 * a);

  let best = null;
  if (t1 > 1e-6) best = t1;
  if (t2 > 1e-6 && (best === null || t2 < best)) best = t2;
  return best;
}

/**
 * Solves exact 3D linear intercept for a fireball launched at `origin` with
 * constant speed `projectileSpeed` against a target moving at constant velocity.
 * Falls back to direct aim when no positive real intercept exists.
 */
export function computeFireballIntercept(
  origin,
  targetPos,
  targetVel,
  projectileSpeed = FIREBALL.speed,
  options = {},
) {
  const vx = targetVel && Number.isFinite(targetVel.x) ? targetVel.x : 0;
  const vy = targetVel && Number.isFinite(targetVel.y) ? targetVel.y : 0;
  const vz = targetVel && Number.isFinite(targetVel.z) ? targetVel.z : 0;
  const speed = Math.max(1e-4, projectileSpeed);

  let targetY = targetPos.y;
  let rx = targetPos.x - origin.x;
  let ry = targetY - origin.y;
  let rz = targetPos.z - origin.z;

  let t = solveQuadraticTime(rx, ry, rz, vx, vy, vz, speed);

  if (
    t !== null &&
    t > 1e-6 &&
    options.grounded &&
    typeof options.getGroundY === 'function'
  ) {
    const bodyOffsetY = options.bodyOffsetY || 0;
    const predX = targetPos.x + vx * t;
    const predZ = targetPos.z + vz * t;
    const groundY = options.getGroundY(predX, predZ);
    if (Math.abs(groundY - (targetPos.y - bodyOffsetY)) <= 3) {
      targetY = groundY + bodyOffsetY;
      ry = targetY - origin.y;
      const refinedT = solveQuadraticTime(rx, ry, rz, vx, vy, vz, speed);
      if (refinedT !== null && refinedT > 1e-6) {
        t = refinedT;
      } else {
        targetY = targetPos.y;
        ry = targetY - origin.y;
      }
    }
  }

  if (t !== null && t > 1e-6) {
    const ix = targetPos.x + vx * t;
    const iy = targetY + vy * t;
    const iz = targetPos.z + vz * t;
    const dx = ix - origin.x;
    const dy = iy - origin.y;
    const dz = iz - origin.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    return {
      vx: (dx / len) * speed,
      vy: (dy / len) * speed,
      vz: (dz / len) * speed,
      interceptTime: t,
      interceptPoint: { x: ix, y: iy, z: iz },
      hasExactIntercept: true,
    };
  }

  // Fallback: direct aim at current target position
  const dist = Math.hypot(rx, ry, rz) || 1;
  return {
    vx: (rx / dist) * speed,
    vy: (ry / dist) * speed,
    vz: (rz / dist) * speed,
    interceptTime: dist / speed,
    interceptPoint: { x: targetPos.x, y: targetY, z: targetPos.z },
    hasExactIntercept: false,
  };
}
