import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BLOCK_TYPES,
  CHUNK_SIZE,
  DEFAULT_SEED,
  NPC,
  PLAYER,
  TERRAIN,
} from '../src/config.js';
import {
  checkNpcDetection,
  clearChunkDataCache,
  generateChunkData,
  getBiomeAt,
  getBlockAt,
  getShrubAt,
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
  assert.deepEqual(chunkA.traps, chunkB.traps);
  assert.deepEqual(chunkA.collectibles, chunkB.collectibles);
  assert.deepEqual(chunkA.npcs, chunkB.npcs);

  // Different chunks should not be identical
  const chunkOther = generateChunkData(2, -1, DEFAULT_SEED);
  assert.notDeepEqual(Array.from(chunkA.heights), Array.from(chunkOther.heights));
});

test('generated chunks include cover, traps, collectibles, and valid NPC patrol routes', () => {
  const chunk0 = generateChunkData(0, 0, DEFAULT_SEED);
  assert.ok(chunk0.coverBlocks.length > 0, 'chunk (0,0) should contain cover blocks');
  assert.ok(chunk0.traps.length >= 2, 'chunk (0,0) should contain traps');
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

test('water blocks are non-solid, rivers/lakes/oceans exist, and NPCs/traps/shrubs stay on dry land', () => {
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

      // Traps, shrubs, and NPC waypoints must rest on dry ground (>= seaLevel)
      for (const trap of chunk.traps) {
        const tx = Math.floor(trap.x ?? trap.x1);
        const tz = Math.floor(trap.z ?? trap.z1);
        assert.ok(
          getTerrainHeight(tx, tz, DEFAULT_SEED) >= TERRAIN.seaLevel,
          `trap ${trap.id} should not spawn underwater`,
        );
      }
      for (const shrub of chunk.shrubs) {
        assert.ok(
          getTerrainHeight(shrub.x, shrub.z, DEFAULT_SEED) >= TERRAIN.seaLevel,
          `shrub at (${shrub.x}, ${shrub.z}) should not spawn underwater`,
        );
      }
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

test('checkNpcDetection enforces range, sneak reduction, FOV cone, and block occlusion', () => {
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

test('shrubs are deterministic, walk-through (non-solid), and discoverable via getShrubAt', () => {
  clearChunkDataCache();
  const chunk0 = generateChunkData(0, 0, DEFAULT_SEED);
  assert.ok(chunk0.shrubs.length >= 4, `expected >= 4 shrubs in chunk (0,0), got ${chunk0.shrubs.length}`);

  for (const shrub of chunk0.shrubs) {
    assert.equal(getBlockAt(shrub.x, shrub.y, shrub.z, DEFAULT_SEED), BLOCK_TYPES.SHRUB);
    assert.equal(
      isBlockSolidAt(shrub.x, shrub.y, shrub.z, DEFAULT_SEED),
      false,
      `shrub at (${shrub.x}, ${shrub.y}, ${shrub.z}) must be walk-through`,
    );
    const found = getShrubAt(shrub.x + 0.4, shrub.y + 0.2, shrub.z + 0.6, DEFAULT_SEED);
    assert.ok(found, 'getShrubAt should resolve points inside shrub volume');
    assert.equal(found.x, shrub.x);
    assert.equal(found.y, shrub.y);
    assert.equal(found.z, shrub.z);
  }
});

test('shrub hiding and smoke bombs occlude NPC detection cleanly', () => {
  const noWalls = () => false;
  const npcEye = { x: 0.5, y: 2.5, z: 0.5 };
  const forward = { x: 0, z: 1 };
  const playerTarget = { x: 0.5, y: 1.9, z: 5.0 };

  // Crouching inside a shrub hides player from patrolling/suspicious NPCs
  const shrubHidden = checkNpcDetection(npcEye, forward, playerTarget, true, noWalls, {
    isHiddenInShrub: true,
    wasAlert: false,
  });
  assert.equal(shrubHidden.visible, false);
  assert.equal(shrubHidden.reason, 'shrub');

  // If NPC was already ALERT and watched them dive in, they can still be spotted
  const shrubWhileAlert = checkNpcDetection(npcEye, forward, playerTarget, true, noWalls, {
    isHiddenInShrub: true,
    wasAlert: true,
  });
  assert.equal(shrubWhileAlert.visible, true);

  // Point-blank NPC bumps into player even in a shrub
  const pointBlank = checkNpcDetection(
    npcEye,
    forward,
    { x: 0.5, y: 2.0, z: 1.2 },
    true,
    noWalls,
    { isHiddenInShrub: true, wasAlert: false },
  );
  assert.equal(pointBlank.visible, true);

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
