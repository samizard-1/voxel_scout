// Streaming chunk manager using THREE.InstancedMesh with clean disposal on unload.
// Renders elevation/slope-shaded terrain, cliffs, snowcaps, bridges, trees, boulders,
// shoreline reeds, hiding shrubs, and a separate translucent water surface mesh.

import * as THREE from 'three';
import {
  BIOMES,
  BLOCK_TYPES,
  CHUNK_SIZE,
  COLORS,
  DEFAULT_SEED,
  RENDER_RADIUS,
  TERRAIN,
  UNLOAD_RADIUS,
} from './config.js';
import {
  chunkKey,
  generateChunkData,
  getShrubAt as getShrubAtMath,
  getTerrainHeight,
  getWaterDepth,
  getWaterSurfaceY,
  hashFloat2D,
  isBlockSolidAt,
  worldToChunk,
} from './world_math.js';

const TEMP_MATRIX = new THREE.Matrix4();
const TEMP_POS = new THREE.Vector3();
const TEMP_QUAT = new THREE.Quaternion();
const TEMP_SCALE = new THREE.Vector3();
const TEMP_COLOR = new THREE.Color();

function getCoverColor(block) {
  const palette = BIOMES[block.biome] || BIOMES.meadow;
  switch (block.type) {
    case BLOCK_TYPES.WALL:
      return palette.wall;
    case BLOCK_TYPES.PILLAR:
      return palette.pillar;
    case BLOCK_TYPES.HEDGE:
      return palette.hedge;
    case BLOCK_TYPES.ARCH:
      return palette.arch;
    case BLOCK_TYPES.BRIDGE:
      return COLORS.bridgePlank;
    case BLOCK_TYPES.WOOD:
      return block.isPiling ? COLORS.bridgePost : palette.trunk || COLORS.bridgePost;
    case BLOCK_TYPES.LEAVES:
      return block.highlight
        ? palette.leavesHighlight || palette.shrubHighlight
        : palette.leaves || palette.hedge;
    case BLOCK_TYPES.ROCK:
      return palette.rock || COLORS.cliffStone;
    default:
      return palette.wall;
  }
}

export class VoxelWorld {
  constructor(scene, seed = DEFAULT_SEED) {
    this.scene = scene;
    this.seed = seed;
    this.chunks = new Map();
    this.lastCenterChunkKey = null;
  }

  getLoadedChunkCount() {
    return this.chunks.size;
  }

  getWaterSurfaceY() {
    return getWaterSurfaceY();
  }

  getWaterCellCount() {
    let total = 0;
    for (const entry of this.chunks.values()) {
      total += entry.data.waterCells ? entry.data.waterCells.length : 0;
    }
    return total;
  }

  getBridgeTopY(wx, wz) {
    const bx = Math.floor(wx);
    const bz = Math.floor(wz);
    const { cx, cz } = worldToChunk(bx, bz);
    const entry = this.chunks.get(chunkKey(cx, cz));
    const data = entry ? entry.data : generateChunkData(cx, cz, this.seed);
    const lx = bx - data.baseX;
    const lz = bz - data.baseZ;
    const topY = data.bridgeTops ? data.bridgeTops.get(`${lx},${lz}`) : undefined;
    return topY !== undefined ? topY : null;
  }

  getGroundY(wx, wz) {
    const bridgeY = this.getBridgeTopY(wx, wz);
    if (bridgeY !== null) return bridgeY;
    return getTerrainHeight(Math.floor(wx), Math.floor(wz), this.seed) + 1;
  }

  getWaterDepthAt(wx, wz) {
    // Bridges keep feet dry above water
    if (this.getBridgeTopY(wx, wz) !== null) return 0;
    const bx = Math.floor(wx);
    const bz = Math.floor(wz);
    const { cx, cz } = worldToChunk(bx, bz);
    const entry = this.chunks.get(chunkKey(cx, cz));
    if (entry) {
      const data = entry.data;
      const lx = bx - data.baseX;
      const lz = bz - data.baseZ;
      const h = data.heights[lz * CHUNK_SIZE + lx];
      return h < TERRAIN.seaLevel ? TERRAIN.seaLevel - h : 0;
    }
    return getWaterDepth(bx, bz, this.seed);
  }

  isSolid(wx, wy, wz) {
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);

    if (by < 0) return true;

    const { cx, cz } = worldToChunk(bx, bz);
    const entry = this.chunks.get(chunkKey(cx, cz));
    if (entry) {
      const data = entry.data;
      const lx = bx - data.baseX;
      const lz = bz - data.baseZ;
      const h = data.heights[lz * CHUNK_SIZE + lx];
      if (by <= h) return true;
      // Only solid cover/bridge/tree/rock blocks collide; shrubs, reeds, and water are non-solid
      return data.coverMap.has(`${lx},${by},${lz}`);
    }

    return isBlockSolidAt(bx, by, bz, this.seed);
  }

  getShrubAt(wx, wy, wz) {
    const bx = Math.floor(wx);
    const by = Math.floor(wy);
    const bz = Math.floor(wz);
    if (by < 0) return null;

    const { cx, cz } = worldToChunk(bx, bz);
    const entry = this.chunks.get(chunkKey(cx, cz));
    if (entry) {
      const data = entry.data;
      const lx = bx - data.baseX;
      const lz = bz - data.baseZ;
      return data.shrubMap.get(`${lx},${by},${lz}`) || null;
    }

    return getShrubAtMath(bx, by, bz, this.seed);
  }

  buildChunkMeshes(data) {
    const instances = [];
    const waterInstances = [];

    const heightLookup = (lx, lz, wx, wz) => {
      if (lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE) {
        return data.heights[lz * CHUNK_SIZE + lx];
      }
      return getTerrainHeight(wx, wz, this.seed);
    };

    // 1. Ground blocks (elevation, shoreline, steep cliff, and snowcap shading)
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = data.baseX + lx;
        const wz = data.baseZ + lz;
        const idx = lz * CHUNK_SIZE + lx;
        const h = data.heights[idx];
        const biomeKey = data.biomes[idx];
        const palette = BIOMES[biomeKey] || BIOMES.meadow;

        const hN = heightLookup(lx, lz - 1, wx, wz - 1);
        const hS = heightLookup(lx, lz + 1, wx, wz + 1);
        const hW = heightLookup(lx - 1, lz, wx - 1, wz);
        const hE = heightLookup(lx + 1, lz, wx + 1, wz);
        const minNeighbor = Math.min(h, hN, hS, hW, hE);
        const slope = h - minNeighbor;
        const yStart = Math.max(0, minNeighbor);
        const bordersWater = minNeighbor < TERRAIN.seaLevel;

        const jitter = (hashFloat2D(wx, wz, this.seed + 911) - 0.5) * 0.055;

        for (let y = yStart; y <= h; y++) {
          let baseHex;
          if (h < TERRAIN.seaLevel) {
            // Submerged seabed / riverbed sand
            baseHex = COLORS.sandBed;
          } else if (y === h) {
            if (h >= TERRAIN.snowHeight) {
              baseHex = COLORS.snowTop;
            } else if (h >= TERRAIN.mountainHeight && slope >= 2) {
              baseHex = palette.cliff || COLORS.cliffStone;
            } else if (h === TERRAIN.seaLevel && (bordersWater || biomeKey === 'beach')) {
              baseHex = COLORS.sandShore;
            } else {
              baseHex = palette.top;
            }
          } else {
            // Exposed cliff & terrace side faces
            if (h >= TERRAIN.snowHeight && y === h - 1) {
              baseHex = COLORS.snowSide;
            } else if (slope >= 2 || h >= TERRAIN.foothillHeight) {
              baseHex = palette.cliff || COLORS.cliffStone;
            } else {
              baseHex = palette.sub;
            }
          }

          instances.push({
            x: wx + 0.5,
            y: y + 0.5,
            z: wz + 0.5,
            sx: 1,
            sy: 1,
            sz: 1,
            hex: baseHex,
            jitter,
          });
        }
      }
    }

    // 2. Solid cover, bridges, trees, and boulders
    for (const block of data.coverBlocks) {
      const jitter = (hashFloat2D(block.x + block.y * 7, block.z, this.seed + 313) - 0.5) * 0.05;
      const baseHex = getCoverColor(block);

      if (block.type === BLOCK_TYPES.BRIDGE) {
        // Crisp wooden plank deck flush at y + 1.0 with support rails underneath
        instances.push({
          x: block.x + 0.5,
          y: block.y + 0.88,
          z: block.z + 0.5,
          sx: 1.0,
          sy: 0.24,
          sz: 1.0,
          hex: COLORS.bridgePlank,
          jitter,
        });
        const alongX = block.axis === 'x';
        instances.push({
          x: block.x + 0.5,
          y: block.y + 0.68,
          z: block.z + (alongX ? 0.16 : 0.5),
          sx: alongX ? 1.0 : 0.16,
          sy: 0.18,
          sz: alongX ? 0.16 : 1.0,
          hex: COLORS.bridgePost,
          jitter: jitter * 0.5,
        });
        instances.push({
          x: block.x + (alongX ? 0.5 : 0.84),
          y: block.y + 0.68,
          z: block.z + (alongX ? 0.84 : 0.5),
          sx: alongX ? 1.0 : 0.16,
          sy: 0.18,
          sz: alongX ? 0.16 : 1.0,
          hex: COLORS.bridgePost,
          jitter: jitter * 0.5,
        });
      } else if (block.type === BLOCK_TYPES.WOOD) {
        const w = block.isPiling ? 0.34 : 0.74;
        instances.push({
          x: block.x + 0.5,
          y: block.y + 0.5,
          z: block.z + 0.5,
          sx: w,
          sy: 1.0,
          sz: w,
          hex: baseHex,
          jitter,
        });
      } else if (block.type === BLOCK_TYPES.ROCK) {
        instances.push({
          x: block.x + 0.5,
          y: block.y + 0.44,
          z: block.z + 0.5,
          sx: 0.92,
          sy: 0.88,
          sz: 0.92,
          hex: baseHex,
          jitter,
        });
        instances.push({
          x: block.x + 0.62,
          y: block.y + 0.9,
          z: block.z + 0.44,
          sx: 0.52,
          sy: 0.24,
          sz: 0.56,
          hex: baseHex,
          jitter: jitter + 0.03,
        });
      } else {
        instances.push({
          x: block.x + 0.5,
          y: block.y + 0.5,
          z: block.z + 0.5,
          sx: 1,
          sy: 1,
          sz: 1,
          hex: baseHex,
          jitter,
        });
      }
    }

    // 3. Walk-through leafy hiding shrubs
    for (const shrub of data.shrubs) {
      const palette = BIOMES[shrub.biome] || BIOMES.meadow;
      const jitter = (hashFloat2D(shrub.x * 3, shrub.z * 5, this.seed + 577) - 0.5) * 0.05;
      const flip = hashFloat2D(shrub.x, shrub.z, this.seed + 823) < 0.5 ? 1 : -1;
      const cx = shrub.x + 0.5;
      const cy = shrub.y;
      const cz = shrub.z + 0.5;

      instances.push({
        x: cx,
        y: cy + 0.42,
        z: cz,
        sx: 0.94,
        sy: 0.84,
        sz: 0.94,
        hex: palette.shrub,
        jitter,
      });
      instances.push({
        x: cx,
        y: cy + 0.9,
        z: cz,
        sx: 0.72,
        sy: 0.3,
        sz: 0.72,
        hex: palette.shrubHighlight,
        jitter: jitter + 0.02,
      });
      instances.push({
        x: cx + 0.32 * flip,
        y: cy + 0.34,
        z: cz + 0.3 * flip,
        sx: 0.4,
        sy: 0.52,
        sz: 0.4,
        hex: palette.shrubHighlight,
        jitter: jitter - 0.01,
      });
      instances.push({
        x: cx - 0.32 * flip,
        y: cy + 0.38,
        z: cz - 0.28 * flip,
        sx: 0.42,
        sy: 0.46,
        sz: 0.42,
        hex: palette.shrub,
        jitter: jitter + 0.015,
      });
    }

    // 4. Walk-through shoreline reeds
    if (data.reeds) {
      for (const reed of data.reeds) {
        const cx = reed.x + 0.5;
        const cy = reed.y;
        const cz = reed.z + 0.5;
        const h1 = 0.75 + hashFloat2D(reed.x, reed.z, this.seed + 419) * 0.4;
        const h2 = 0.65 + hashFloat2D(reed.z, reed.x, this.seed + 617) * 0.45;
        const jitter = (hashFloat2D(reed.x * 5, reed.z * 3, this.seed + 701) - 0.5) * 0.05;

        instances.push({
          x: cx - 0.18,
          y: cy + h1 * 0.5,
          z: cz - 0.14,
          sx: 0.11,
          sy: h1,
          sz: 0.11,
          hex: COLORS.reedBase,
          jitter,
        });
        instances.push({
          x: cx + 0.16,
          y: cy + h2 * 0.5,
          z: cz + 0.12,
          sx: 0.11,
          sy: h2,
          sz: 0.11,
          hex: COLORS.reedTip,
          jitter: jitter + 0.02,
        });
        instances.push({
          x: cx + 0.02,
          y: cy + h1 * 0.42,
          z: cz - 0.18,
          sx: 0.1,
          sy: h1 * 0.84,
          sz: 0.1,
          hex: COLORS.reedTip,
          jitter: jitter - 0.01,
        });
      }
    }

    // 5. Translucent water surface slabs (depth-tinted turquoise -> azure -> deep sea)
    const waterSurfaceY = getWaterSurfaceY();
    if (data.waterCells && data.waterCells.length > 0) {
      for (const wc of data.waterCells) {
        const jitter = (hashFloat2D(wc.x * 2, wc.z * 2, this.seed + 1423) - 0.5) * 0.03;
        let hex;
        if (wc.depth <= 1) hex = COLORS.waterShallow;
        else if (wc.depth === 2) hex = COLORS.waterMid;
        else hex = COLORS.waterDeep;

        waterInstances.push({
          x: wc.x + 0.5,
          y: waterSurfaceY - 0.1,
          z: wc.z + 0.5,
          sx: 1.0,
          sy: 0.2,
          sz: 1.0,
          hex,
          jitter,
        });

        // Crisp shoreline foam shimmer on shallow cells directly bordering dry land
        if (wc.depth === 1) {
          const bordersDry =
            heightLookup(wc.lx - 1, wc.lz, wc.x - 1, wc.z) >= TERRAIN.seaLevel ||
            heightLookup(wc.lx + 1, wc.lz, wc.x + 1, wc.z) >= TERRAIN.seaLevel ||
            heightLookup(wc.lx, wc.lz - 1, wc.x, wc.z - 1) >= TERRAIN.seaLevel ||
            heightLookup(wc.lx, wc.lz + 1, wc.x, wc.z + 1) >= TERRAIN.seaLevel;
          if (bordersDry) {
            waterInstances.push({
              x: wc.x + 0.5,
              y: waterSurfaceY + 0.01,
              z: wc.z + 0.5,
              sx: 0.92,
              sy: 0.03,
              sz: 0.92,
              hex: COLORS.waterFoam,
              jitter: 0,
            });
          }
        }
      }
    }

    // Build opaque terrain/props InstancedMesh
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const mesh = new THREE.InstancedMesh(geometry, material, instances.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    TEMP_QUAT.identity();
    for (let i = 0; i < instances.length; i++) {
      const item = instances[i];
      TEMP_POS.set(item.x, item.y, item.z);
      TEMP_SCALE.set(item.sx, item.sy, item.sz);
      TEMP_MATRIX.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      mesh.setMatrixAt(i, TEMP_MATRIX);

      TEMP_COLOR.setHex(item.hex);
      TEMP_COLOR.offsetHSL(0, 0, item.jitter);
      mesh.setColorAt(i, TEMP_COLOR);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }

    // Build translucent water InstancedMesh (only when chunk contains water)
    let waterMesh = null;
    if (waterInstances.length > 0) {
      const waterGeo = new THREE.BoxGeometry(1, 1, 1);
      const waterMat = new THREE.MeshLambertMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.74,
        depthWrite: false,
      });
      waterMesh = new THREE.InstancedMesh(waterGeo, waterMat, waterInstances.length);
      waterMesh.castShadow = false;
      waterMesh.receiveShadow = true;
      waterMesh.renderOrder = 1;

      for (let i = 0; i < waterInstances.length; i++) {
        const item = waterInstances[i];
        TEMP_POS.set(item.x, item.y, item.z);
        TEMP_SCALE.set(item.sx, item.sy, item.sz);
        TEMP_MATRIX.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        waterMesh.setMatrixAt(i, TEMP_MATRIX);

        TEMP_COLOR.setHex(item.hex);
        TEMP_COLOR.offsetHSL(0, 0, item.jitter);
        waterMesh.setColorAt(i, TEMP_COLOR);
      }

      waterMesh.instanceMatrix.needsUpdate = true;
      if (waterMesh.instanceColor) {
        waterMesh.instanceColor.needsUpdate = true;
      }
    }

    return { mesh, waterMesh };
  }

  updateWaterAnimation(elapsed) {
    const waveY = Math.sin(elapsed * 1.9) * 0.032;
    for (const entry of this.chunks.values()) {
      if (entry.waterMesh) {
        entry.waterMesh.position.y = waveY;
      }
    }
  }

  update(playerX, playerZ, onChunkLoaded, onChunkUnloaded) {
    const { cx, cz } = worldToChunk(playerX, playerZ);
    const centerKey = chunkKey(cx, cz);

    if (centerKey === this.lastCenterChunkKey && this.chunks.size > 0) {
      return;
    }
    this.lastCenterChunkKey = centerKey;

    // 1. Load chunks within RENDER_RADIUS (7x7 grid)
    for (let dz = -RENDER_RADIUS; dz <= RENDER_RADIUS; dz++) {
      for (let dx = -RENDER_RADIUS; dx <= RENDER_RADIUS; dx++) {
        const ncx = cx + dx;
        const ncz = cz + dz;
        const key = chunkKey(ncx, ncz);
        if (this.chunks.has(key)) continue;

        const data = generateChunkData(ncx, ncz, this.seed);
        const { mesh, waterMesh } = this.buildChunkMeshes(data);
        this.scene.add(mesh);
        if (waterMesh) this.scene.add(waterMesh);

        this.chunks.set(key, { cx: ncx, cz: ncz, data, mesh, waterMesh });
        if (onChunkLoaded) onChunkLoaded(key, data);
      }
    }

    // 2. Unload and dispose chunks outside UNLOAD_RADIUS (RENDER_RADIUS + 1)
    for (const [key, entry] of this.chunks.entries()) {
      const dist = Math.max(Math.abs(entry.cx - cx), Math.abs(entry.cz - cz));
      if (dist > UNLOAD_RADIUS) {
        this.scene.remove(entry.mesh);
        entry.mesh.geometry.dispose();
        entry.mesh.material.dispose();
        if (entry.waterMesh) {
          this.scene.remove(entry.waterMesh);
          entry.waterMesh.geometry.dispose();
          entry.waterMesh.material.dispose();
        }
        this.chunks.delete(key);
        if (onChunkUnloaded) onChunkUnloaded(key);
      }
    }
  }

  disposeAll(onChunkUnloaded) {
    for (const [key, entry] of this.chunks.entries()) {
      this.scene.remove(entry.mesh);
      entry.mesh.geometry.dispose();
      entry.mesh.material.dispose();
      if (entry.waterMesh) {
        this.scene.remove(entry.waterMesh);
        entry.waterMesh.geometry.dispose();
        entry.waterMesh.material.dispose();
      }
      if (onChunkUnloaded) onChunkUnloaded(key);
    }
    this.chunks.clear();
    this.lastCenterChunkKey = null;
  }
}
