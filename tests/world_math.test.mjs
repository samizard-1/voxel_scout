import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BLOCK_TYPES,
  CHUNK_SIZE,
  DEFAULT_SEED,
  FIREBALL,
  NPC,
  PLAYER,
  SPAWN,
  TERRAIN,
  TOWER,
} from '../src/config.js';
import {
  checkNpcDetection,
  checkTowerDetection,
  clearChunkDataCache,
  computeFireballIntercept,
  generateChunkData,
  getBiomeAt,
  getBlockAt,
  getTerrainHeight,
  getTerrainInfo,
  getWaterDepth,
  hasLineOfSight,
  isBlockSolidAt,
  isSegmentBlockedBySmoke,
  isWaterAt,
  segmentIntersectsSphere,
  worldToChunk,
} from '../src/world_math.js';

test('terrain height spans lowlands, foothills, mountains, and submerged water basins within bounds', () => {
  const seenHeights = new Set();
  let sawWater = false;
  let sawFoothill = false;
  let sawMountain = false;

  for (let z = -160; z <= 160; z += 4) {
    for (let x = -160; x <= 160; x += 4) {
      const h = getTerrainHeight(x, z, DEFAULT_SEED);
      assert.ok(Number.isInteger(h), `height should be an integer, got ${h}`);
      assert.ok(
        h >= TERRAIN.minHeight && h <= TERRAIN.maxHeight,
        `height ${h} out of [${TERRAIN.minHeight}, ${TERRAIN.maxHeight}] at (${x}, ${z})`,
      );
      seenHeights.add(h);
      if (h < TERRAIN.seaLevel) sawWater = true;
      if (h >= TERRAIN.foothillHeight && h < TERRAIN.mountainHeight) sawFoothill = true;
      if (h >= TERRAIN.mountainHeight) sawMountain = true;
    }
  }
  assert.ok(seenHeights.size >= 12, `terrain should produce wide vertical relief, got ${seenHeights.size} levels`);
  assert.ok(sawWater, 'terrain should generate submerged water basins below sea level');
  assert.ok(sawFoothill, 'terrain should generate foothills');
  assert.ok(sawMountain, 'terrain should generate mountain peaks');
});

test('chunk generation is strictly deterministic across cache resets', () => {
  clearChunkDataCache();
  const chunkA = generateChunkData(0, 0, DEFAULT_SEED);
  clearChunkDataCache();
  const chunkB = generateChunkData(0, 0, DEFAULT_SEED);

  assert.deepEqual(Array.from(chunkA.heights), Array.from(chunkB.heights));
  assert.deepEqual(chunkA.biomes, chunkB.biomes);
  assert.deepEqual(chunkA.coverBlocks, chunkB.coverBlocks);
  assert.deepEqual(chunkA.collectibles, chunkB.collectibles);
  assert.deepEqual(chunkA.npcs, chunkB.npcs);
  assert.deepEqual(chunkA.towers, chunkB.towers);

  // Different chunks should not be identical
  const chunkOther = generateChunkData(2, -1, DEFAULT_SEED);
  assert.notDeepEqual(Array.from(chunkA.heights), Array.from(chunkOther.heights));
});

test('generated chunks include cover, collectibles, and valid NPC patrol routes without traps or shrubs', () => {
  const chunk0 = generateChunkData(0, 0, DEFAULT_SEED);
  assert.ok(chunk0.coverBlocks.length > 0, 'chunk (0,0) should contain cover blocks');
  assert.equal(chunk0.traps, undefined, 'chunk (0,0) should not contain traps');
  assert.equal(chunk0.shrubs, undefined, 'chunk (0,0) should not contain shrubs');
  assert.equal(BLOCK_TYPES.SHRUB, undefined, 'BLOCK_TYPES.SHRUB should be removed');
  assert.ok(chunk0.collectibles.length >= 1, 'chunk (0,0) should contain collectibles');
  assert.ok(chunk0.npcs.length >= 1, 'chunk (0,0) should contain at least one patrolling NPC');

  for (const npc of chunk0.npcs) {
    assert.ok(
      npc.waypoints.length >= 2 && npc.waypoints.length <= 4,
      `NPC should have 2-4 waypoints, got ${npc.waypoints.length}`,
    );
    for (const wp of npc.waypoints) {
      // Waypoint foot position should not be inside a solid block
      assert.equal(
        isBlockSolidAt(Math.floor(wp.x), Math.floor(wp.y), Math.floor(wp.z), DEFAULT_SEED),
        false,
        `NPC waypoint (${wp.x}, ${wp.y}, ${wp.z}) must be walkable air`,
      );
      // Block directly underneath waypoint must be solid ground
      assert.equal(
        isBlockSolidAt(Math.floor(wp.x), Math.floor(wp.y) - 1, Math.floor(wp.z), DEFAULT_SEED),
        true,
        `NPC waypoint (${wp.x}, ${wp.y}, ${wp.z}) must rest on solid ground`,
      );
    }
  }
});

test('getBlockAt matches terrain heights and cover blocks consistently', () => {
  const chunk = generateChunkData(1, -1, DEFAULT_SEED);
  const bx = chunk.baseX + 3;
  const bz = chunk.baseZ + 5;
  const h = getTerrainHeight(bx, bz, DEFAULT_SEED);

  assert.equal(getBlockAt(bx, -1, bz, DEFAULT_SEED), BLOCK_TYPES.GROUND);
  assert.equal(getBlockAt(bx, h, bz, DEFAULT_SEED), BLOCK_TYPES.GROUND);
  assert.equal(getBlockAt(bx, h + 10, bz, DEFAULT_SEED), BLOCK_TYPES.AIR);

  for (const block of chunk.coverBlocks) {
    assert.equal(
      getBlockAt(block.x, block.y, block.z, DEFAULT_SEED),
      block.type,
      `cover block at (${block.x}, ${block.y}, ${block.z}) should match getBlockAt`,
    );
  }
});

test('worldToChunk and biome lookup handle negative coordinates cleanly', () => {
  assert.deepEqual(worldToChunk(0, 0), { cx: 0, cz: 0 });
  assert.deepEqual(worldToChunk(CHUNK_SIZE - 1, CHUNK_SIZE - 1), { cx: 0, cz: 0 });
  assert.deepEqual(worldToChunk(-1, -1), { cx: -1, cz: -1 });
  assert.deepEqual(worldToChunk(-CHUNK_SIZE, -CHUNK_SIZE - 1), { cx: -1, cz: -2 });

  const validBiomes = new Set([
    'ocean',
    'beach',
    'meadow',
    'ruins',
    'canyon',
    'foothills',
    'alpine',
  ]);
  const seenBiomes = new Set();
  for (let z = -160; z <= 160; z += 8) {
    for (let x = -160; x <= 160; x += 8) {
      const b = getBiomeAt(x, z, DEFAULT_SEED);
      assert.ok(validBiomes.has(b), `unexpected biome ${b}`);
      seenBiomes.add(b);
    }
  }
  assert.ok(seenBiomes.size >= 6, `expected diverse biomes, only saw: ${Array.from(seenBiomes).join(', ')}`);
});

test('water blocks are non-solid, rivers/lakes/oceans exist, and NPCs stay on dry land', () => {
  let sawWaterCell = false;
  let sawBridge = false;
  let sawTree = false;
  let sawReed = false;

  for (let cz = -3; cz <= 3; cz++) {
    for (let cx = -3; cx <= 3; cx++) {
      const chunk = generateChunkData(cx, cz, DEFAULT_SEED);

      if (chunk.waterCells.length > 0) {
        sawWaterCell = true;
        const wc = chunk.waterCells[0];
        const expectedDepth = TERRAIN.seaLevel - wc.bottomY;
        assert.equal(getWaterDepth(wc.x, wc.z, DEFAULT_SEED), expectedDepth);
        assert.equal(isWaterAt(wc.x, TERRAIN.seaLevel, wc.z, DEFAULT_SEED), true);
        // Unless bridged right on this cell, water at sea level must be WATER and non-solid
        if (!chunk.bridgeTops.has(`${wc.lx},${wc.lz}`)) {
          assert.equal(getBlockAt(wc.x, TERRAIN.seaLevel, wc.z, DEFAULT_SEED), BLOCK_TYPES.WATER);
          assert.equal(isBlockSolidAt(wc.x, TERRAIN.seaLevel, wc.z, DEFAULT_SEED), false);
        }
      }

      if (chunk.bridges.length > 0) {
        sawBridge = true;
        for (const b of chunk.bridges) {
          for (const cell of b.cells) {
            assert.equal(getBlockAt(cell.x, cell.y, cell.z, DEFAULT_SEED), BLOCK_TYPES.BRIDGE);
            assert.equal(isBlockSolidAt(cell.x, cell.y, cell.z, DEFAULT_SEED), true);
          }
        }
      }

      if (chunk.trees.length > 0) sawTree = true;
      if (chunk.reeds.length > 0) {
        sawReed = true;
        const reed = chunk.reeds[0];
        assert.equal(getBlockAt(reed.x, reed.y, reed.z, DEFAULT_SEED), BLOCK_TYPES.REED);
        assert.equal(isBlockSolidAt(reed.x, reed.y, reed.z, DEFAULT_SEED), false);
      }

      // NPC waypoints must rest on dry ground (>= seaLevel)
      for (const npc of chunk.npcs) {
        for (const wp of npc.waypoints) {
          const info = getTerrainInfo(Math.floor(wp.x), Math.floor(wp.z), DEFAULT_SEED);
          assert.equal(info.isWater, false, `NPC ${npc.id} waypoint must be on dry land`);
        }
      }
    }
  }

  assert.ok(sawWaterCell, 'expected water cells within 7x7 starting region');
  assert.ok(sawBridge, 'expected procedural bridges across narrow water crossings');
  assert.ok(sawTree, 'expected biome-appropriate trees');
  assert.ok(sawReed, 'expected shoreline reeds');
});

test('hasLineOfSight returns true in open space and false when occluded by a solid block', () => {
  const wallSet = new Set(['5,2,0', '5,3,0']);
  const isSolid = (x, y, z) => wallSet.has(`${x},${y},${z}`);

  // Clear horizontal path with no obstacles
  assert.equal(
    hasLineOfSight({ x: 1.5, y: 2.5, z: 3.5 }, { x: 9.5, y: 2.5, z: 3.5 }, isSolid),
    true,
  );

  // Blocked horizontally by solid wall at x=5, y=2, z=0
  assert.equal(
    hasLineOfSight({ x: 1.5, y: 2.5, z: 0.5 }, { x: 8.5, y: 2.5, z: 0.5 }, isSolid),
    false,
  );

  // Clear when passing above the wall (y=4.5 > wall top at y=4)
  assert.equal(
    hasLineOfSight({ x: 1.5, y: 4.5, z: 0.5 }, { x: 8.5, y: 4.5, z: 0.5 }, isSolid),
    true,
  );

  // Diagonal ray passing right through (5, 2, 0) is occluded
  assert.equal(
    hasLineOfSight({ x: 3.5, y: 2.5, z: -1.5 }, { x: 7.5, y: 2.5, z: 2.5 }, isSolid),
    false,
  );

  // Diagonal ray missing (5, 2, 0) stays unobstructed
  assert.equal(
    hasLineOfSight({ x: 3.5, y: 2.5, z: 1.5 }, { x: 7.5, y: 2.5, z: 4.5 }, isSolid),
    true,
  );

  // Low cover hides crouching eye height (y=1.9) behind a 1-block wall at y=1, while standing eye (y=2.6) clears it
  const lowWall = (x, y, z) => x === 4 && y === 1 && z === 0;
  assert.equal(
    hasLineOfSight({ x: 1.5, y: 1.5, z: 0.5 }, { x: 7.5, y: 1.5, z: 0.5 }, lowWall),
    false,
  );
  assert.equal(
    hasLineOfSight({ x: 1.5, y: 2.5, z: 0.5 }, { x: 7.5, y: 2.5, z: 0.5 }, lowWall),
    true,
  );
});

test('checkNpcDetection enforces range, sneak reduction, FOV angle, and block occlusion', () => {
  const noWalls = () => false;
  const npcEye = { x: 0.5, y: 2.5, z: 0.5 };
  const forward = { x: 0, z: 1 };

  // Directly in front within standing range -> seen
  const standingDist = NPC.visionRange - 1.5; // 9.5m
  assert.equal(
    checkNpcDetection(npcEye, forward, { x: 0.5, y: 2.5, z: 0.5 + standingDist }, false, noWalls).visible,
    true,
  );

  // Same distance while sneaking (> 65% of vision range) -> out of range!
  const sneakCheck = checkNpcDetection(
    npcEye,
    forward,
    { x: 0.5, y: 1.9, z: 0.5 + standingDist },
    true,
    noWalls,
  );
  assert.equal(sneakCheck.visible, false);
  assert.equal(sneakCheck.reason, 'range');

  // Outside 65-degree FOV (at 90 degrees to the side) -> not seen
  const sideCheck = checkNpcDetection(
    npcEye,
    forward,
    { x: 4.5, y: 2.5, z: 0.5 },
    false,
    noWalls,
  );
  assert.equal(sideCheck.visible, false);
  assert.equal(sideCheck.reason, 'fov');

  // Directly in front and in range, but cover block between them -> occluded
  const wallAtZ4 = (x, y, z) => x === 0 && y === 2 && z === 4;
  const occludedCheck = checkNpcDetection(
    npcEye,
    forward,
    { x: 0.5, y: 2.5, z: 6.5 },
    false,
    wallAtZ4,
  );
  assert.equal(occludedCheck.visible, false);
  assert.equal(occludedCheck.reason, 'occluded');
});

test('smoke bombs occlude NPC detection cleanly', () => {
  const noWalls = () => false;
  const npcEye = { x: 0.5, y: 2.5, z: 0.5 };
  const forward = { x: 0, z: 1 };
  const playerTarget = { x: 0.5, y: 1.9, z: 5.0 };

  // Active smoke cloud between NPC and player blocks line of sight
  const smokeClouds = [{ x: 0.5, y: 2.0, z: 2.8, radius: 2.0 }];
  assert.equal(segmentIntersectsSphere(npcEye, playerTarget, smokeClouds[0], 2.0), true);
  assert.equal(isSegmentBlockedBySmoke(npcEye, playerTarget, smokeClouds), true);

  const smokeBlocked = checkNpcDetection(npcEye, forward, playerTarget, false, noWalls, {
    smokeClouds,
  });
  assert.equal(smokeBlocked.visible, false);
  assert.equal(smokeBlocked.reason, 'smoke');

  // Player moves faster than NPCs both running and sneaking
  assert.ok(PLAYER.walkSpeed > NPC.chaseSpeed, 'ninja walkSpeed should exceed NPC chaseSpeed');
  assert.ok(PLAYER.sneakSpeed > NPC.patrolSpeed, 'ninja sneakSpeed should exceed NPC patrolSpeed');
});

test('control towers generate deterministically on dry solid ground with clear mage perch', () => {
  const chunk11 = generateChunkData(1, 1, DEFAULT_SEED);
  assert.equal(chunk11.towers.length, 1, 'chunk (1,1) should contain a guaranteed control tower');

  const spawnTower = chunk11.towers[0];
  const distFromSpawn = Math.hypot(spawnTower.x - SPAWN.x, spawnTower.z - SPAWN.z);
  assert.ok(
    distFromSpawn > TOWER.visionRange,
    `spawn tower should be outside visionRange (${TOWER.visionRange}m) at spawn, got ${distFromSpawn.toFixed(2)}m`,
  );

  let totalTowers = 0;
  for (let cz = -3; cz <= 3; cz++) {
    for (let cx = -3; cx <= 3; cx++) {
      const chunk = generateChunkData(cx, cz, DEFAULT_SEED);
      for (const block of chunk.coverBlocks) {
        if (block.type === BLOCK_TYPES.TOWER_STONE || block.type === BLOCK_TYPES.TOWER_TRIM) {
          assert.equal(getBlockAt(block.x, block.y, block.z, DEFAULT_SEED), block.type);
          assert.equal(isBlockSolidAt(block.x, block.y, block.z, DEFAULT_SEED), true);
        }
      }

      for (const t of chunk.towers) {
        totalTowers++;
        const bx = Math.floor(t.x);
        const by = Math.floor(t.y);
        const bz = Math.floor(t.z);

        assert.equal(
          getTerrainInfo(bx, bz, DEFAULT_SEED).isWater,
          false,
          `tower ${t.id} must stand on dry land`,
        );
        assert.equal(
          isBlockSolidAt(bx, by, bz, DEFAULT_SEED),
          false,
          `tower mage perch (${bx}, ${by}, ${bz}) must be open air`,
        );
        assert.equal(
          isBlockSolidAt(bx, by - 1, bz, DEFAULT_SEED),
          true,
          `tower platform beneath mage (${bx}, ${by - 1}, ${bz}) must be solid`,
        );
        assert.equal(getBlockAt(bx, by - 1, bz, DEFAULT_SEED), BLOCK_TYPES.TOWER_STONE);
      }
    }
  }

  assert.ok(totalTowers >= 3, `expected multiple control towers across 7x7 region, got ${totalTowers}`);
});

test('checkTowerDetection enforces range, sneak reduction, FOV, ignoreFov, smoke, and occlusion', () => {
  const noWalls = () => false;
  const towerEye = { x: 0.5, y: 12.5, z: 0.5 };
  const forward = { x: 0, z: 1 };

  // Directly ahead within standing range -> seen
  assert.equal(
    checkTowerDetection(towerEye, forward, { x: 0.5, y: 2.5, z: 22.5 }, false, noWalls).visible,
    true,
  );

  // Outside standing range -> not seen
  const beyondRange = checkTowerDetection(
    towerEye,
    forward,
    { x: 0.5, y: 2.5, z: 0.5 + TOWER.visionRange + 2 },
    false,
    noWalls,
  );
  assert.equal(beyondRange.visible, false);
  assert.equal(beyondRange.reason, 'range');

  // Within standing range but outside reduced sneak range -> not seen
  const sneakDist = TOWER.visionRange * ((1 + TOWER.sneakRangeMultiplier) * 0.5);
  const sneakCheck = checkTowerDetection(
    towerEye,
    forward,
    { x: 0.5, y: 1.9, z: 0.5 + sneakDist },
    true,
    noWalls,
  );
  assert.equal(sneakCheck.visible, false);
  assert.equal(sneakCheck.reason, 'range');

  // Outside FOV (directly behind tower) -> missed normally, seen when ignoreFov is true
  const behindPos = { x: 0.5, y: 2.5, z: -12.5 };
  const fovMiss = checkTowerDetection(towerEye, forward, behindPos, false, noWalls);
  assert.equal(fovMiss.visible, false);
  assert.equal(fovMiss.reason, 'fov');

  const ignoreFovHit = checkTowerDetection(towerEye, forward, behindPos, false, noWalls, {
    ignoreFov: true,
  });
  assert.equal(ignoreFovHit.visible, true);
  assert.equal(ignoreFovHit.reason, 'seen');

  // Smoke cloud blocks line of sight
  const smokeClouds = [{ x: 0.5, y: 7.5, z: 10.5, radius: 2.5 }];
  const smokeCheck = checkTowerDetection(
    towerEye,
    forward,
    { x: 0.5, y: 2.5, z: 20.5 },
    false,
    noWalls,
    { smokeClouds },
  );
  assert.equal(smokeCheck.visible, false);
  assert.equal(smokeCheck.reason, 'smoke');

  // Solid wall occludes line of sight
  const ceiling = (x, y, z) => x === 0 && y === 7 && z === 10;
  const occludedCheck = checkTowerDetection(
    towerEye,
    forward,
    { x: 0.5, y: 2.5, z: 20.5 },
    false,
    ceiling,
  );
  assert.equal(occludedCheck.visible, false);
  assert.equal(occludedCheck.reason, 'occluded');
});

test('computeFireballIntercept hits stationary and constant-velocity players and is dodgeable', () => {
  const origin = { x: 22.5, y: 13.25, z: 22.5 };
  const target = { x: 10.5, y: 7.9, z: 12.5 };

  // 1. Stationary player
  const still = computeFireballIntercept(origin, target, { x: 0, y: 0, z: 0 }, FIREBALL.speed);
  assert.equal(still.hasExactIntercept, true);
  const stillDist = Math.hypot(
    target.x - origin.x,
    target.y - origin.y,
    target.z - origin.z,
  );
  assert.ok(Math.abs(still.interceptTime - stillDist / FIREBALL.speed) < 0.001);
  assert.ok(
    Math.hypot(
      origin.x + still.vx * still.interceptTime - target.x,
      origin.y + still.vy * still.interceptTime - target.y,
      origin.z + still.vz * still.interceptTime - target.z,
    ) < 0.01,
  );

  // 2. Constant-velocity player running perpendicular at PLAYER.walkSpeed
  const perpVel = { x: PLAYER.walkSpeed, y: 0, z: 0 };
  const perp = computeFireballIntercept(origin, target, perpVel, FIREBALL.speed);
  assert.equal(perp.hasExactIntercept, true);
  assert.ok(Math.abs(Math.hypot(perp.vx, perp.vy, perp.vz) - FIREBALL.speed) < 0.001);
  const tp = perp.interceptTime;
  const perpMiss = Math.hypot(
    origin.x + perp.vx * tp - (target.x + perpVel.x * tp),
    origin.y + perp.vy * tp - (target.y + perpVel.y * tp),
    origin.z + perp.vz * tp - (target.z + perpVel.z * tp),
  );
  assert.ok(perpMiss < 0.01, `expected perpendicular intercept error < 0.01, got ${perpMiss}`);

  // 3. Constant-velocity player running straight away at PLAYER.walkSpeed
  const rdx = target.x - origin.x;
  const rdz = target.z - origin.z;
  const rlen = Math.hypot(rdx, rdz);
  const awayVel = { x: (rdx / rlen) * PLAYER.walkSpeed, y: 0, z: (rdz / rlen) * PLAYER.walkSpeed };
  const away = computeFireballIntercept(origin, target, awayVel, FIREBALL.speed);
  assert.equal(away.hasExactIntercept, true);
  const ta = away.interceptTime;
  const awayMiss = Math.hypot(
    origin.x + away.vx * ta - (target.x + awayVel.x * ta),
    origin.y + away.vy * ta - (target.y + awayVel.y * ta),
    origin.z + away.vz * ta - (target.z + awayVel.z * ta),
  );
  assert.ok(awayMiss < 0.01, `expected retreating intercept error < 0.01, got ${awayMiss}`);

  // 4. Constant-velocity player sneaking diagonally
  const diagVel = { x: PLAYER.sneakSpeed * Math.SQRT1_2, y: 0, z: -PLAYER.sneakSpeed * Math.SQRT1_2 };
  const diag = computeFireballIntercept(origin, target, diagVel, FIREBALL.speed);
  assert.equal(diag.hasExactIntercept, true);
  const td = diag.interceptTime;
  const diagMiss = Math.hypot(
    origin.x + diag.vx * td - (target.x + diagVel.x * td),
    origin.y + diag.vy * td - (target.y + diagVel.y * td),
    origin.z + diag.vz * td - (target.z + diagVel.z * td),
  );
  assert.ok(diagMiss < 0.01, `expected diagonal sneak intercept error < 0.01, got ${diagMiss}`);

  // 5. Dodging player stops/changes direction at 0.4 * t -> cleanly dodges fireball
  const tSplit = tp * 0.4;
  const dodgerPos = {
    x: target.x + perpVel.x * tSplit,
    y: target.y,
    z: target.z + perpVel.z * tSplit,
  };
  const fbPosAtArrival = {
    x: origin.x + perp.vx * tp,
    y: origin.y + perp.vy * tp,
    z: origin.z + perp.vz * tp,
  };
  const dodgeSep = Math.hypot(
    fbPosAtArrival.x - dodgerPos.x,
    fbPosAtArrival.y - dodgerPos.y,
    fbPosAtArrival.z - dodgerPos.z,
  );
  assert.ok(
    dodgeSep > FIREBALL.hitRadius + PLAYER.halfWidth,
    `expected stopping player to dodge cleanly (sep=${dodgeSep.toFixed(2)})`,
  );

  // 6. Uncatchable target retreating faster than fireball speed -> finite direct aim fallback
  const fastAway = { x: (rdx / rlen) * (FIREBALL.speed + 8), y: 0, z: (rdz / rlen) * (FIREBALL.speed + 8) };
  const fallback = computeFireballIntercept(origin, target, fastAway, FIREBALL.speed);
  assert.equal(fallback.hasExactIntercept, false);
  assert.ok(Number.isFinite(fallback.vx) && Number.isFinite(fallback.vy) && Number.isFinite(fallback.vz));
  assert.ok(Math.abs(Math.hypot(fallback.vx, fallback.vy, fallback.vz) - FIREBALL.speed) < 0.001);
});
