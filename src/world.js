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

const WATER_COLOR_FOAM = new THREE.Color(COLORS.waterFoam);
const WATER_COLOR_SHALLOW = new THREE.Color(COLORS.waterShallow);
const WATER_COLOR_MID = new THREE.Color(COLORS.waterMid);
const WATER_COLOR_DEEP = new THREE.Color(COLORS.waterDeep);

function sampleSmoothWaterColor(avgDepth, touchesLand, outColor) {
  if (avgDepth <= 1.0) {
    outColor.copy(WATER_COLOR_SHALLOW);
  } else if (avgDepth <= 2.1) {
    outColor.copy(WATER_COLOR_SHALLOW).lerp(WATER_COLOR_MID, (avgDepth - 1.0) / 1.1);
  } else {
    const t = Math.min(1, (avgDepth - 2.1) / 1.5);
    outColor.copy(WATER_COLOR_MID).lerp(WATER_COLOR_DEEP, t);
  }

  // Soft continuous coastal foam sheen right where water meets dry land
  if (touchesLand && avgDepth < 0.85) {
    const foamT = Math.max(0, 1 - avgDepth / 0.85) * 0.42;
    outColor.lerp(WATER_COLOR_FOAM, foamT);
  }
  return outColor;
}

function createWaterMaterial(waterUniforms) {
  const mat = new THREE.MeshPhongMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.78,
    shininess: 72,
    specular: new THREE.Color(0xd8f6ff),
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  mat.customProgramCacheKey = () => 'voxel-scout-seamless-water-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = waterUniforms.uTime;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        float calcWaterWave(vec2 p, float t) {
          float w1 = sin(p.x * 0.58 + p.y * 0.42 + t * 2.0) * 0.032;
          float w2 = sin(p.x * -0.44 + p.y * 0.76 + t * 1.55) * 0.024;
          float w3 = cos((p.x - p.y) * 1.05 - t * 2.45) * 0.014;
          return w1 + w2 + w3;
        }`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `float dwdx =
          cos(position.x * 0.58 + position.z * 0.42 + uTime * 2.0) * (0.032 * 0.58) +
          cos(position.x * -0.44 + position.z * 0.76 + uTime * 1.55) * (0.024 * -0.44) -
          sin((position.x - position.z) * 1.05 - uTime * 2.45) * (0.014 * 1.05);
        float dwdz =
          cos(position.x * 0.58 + position.z * 0.42 + uTime * 2.0) * (0.032 * 0.42) +
          cos(position.x * -0.44 + position.z * 0.76 + uTime * 1.55) * (0.024 * 0.76) +
          sin((position.x - position.z) * 1.05 - uTime * 2.45) * (0.014 * 1.05);
        vec3 objectNormal = normalize(vec3(-dwdx * 2.6, 1.0, -dwdz * 2.6));`,
      )
      .replace(
        '#include <begin_vertex>',
        `float waveY = calcWaterWave(position.xz, uTime);
        vec3 transformed = vec3(position.x, position.y + waveY, position.z);`,
      );
  };

  return mat;
}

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
    this.waterUniforms = {
      uTime: { value: 0 },
    };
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

    // 5. Build opaque terrain/props InstancedMesh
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

    // 6. Seamless continuous water surface mesh (shared vertices, no internal voxel side walls)
    let waterMesh = null;
    if (data.waterCells && data.waterCells.length > 0) {
      const waterSurfaceY = getWaterSurfaceY();
      const gridStride = CHUNK_SIZE + 1;
      const vertIndexMap = new Int32Array(gridStride * gridStride).fill(-1);
      const positions = [];
      const normals = [];
      const colors = [];
      const indices = [];

      const depthAtCell = (lx, lz) => {
        const h = heightLookup(lx, lz, data.baseX + lx, data.baseZ + lz);
        return h < TERRAIN.seaLevel ? TERRAIN.seaLevel - h : 0;
      };

      const getOrCreateVertex = (gx, gz) => {
        const mapIdx = gz * gridStride + gx;
        const existing = vertIndexMap[mapIdx];
        if (existing !== -1) return existing;

        const wx = data.baseX + gx;
        const wz = data.baseZ + gz;

        // Smooth depth & shoreline color interpolated across the 4 cells sharing this vertex
        const d00 = depthAtCell(gx - 1, gz - 1);
        const d10 = depthAtCell(gx, gz - 1);
        const d01 = depthAtCell(gx - 1, gz);
        const d11 = depthAtCell(gx, gz);
        const avgDepth = (d00 + d10 + d01 + d11) * 0.25;
        const touchesLand = d00 === 0 || d10 === 0 || d01 === 0 || d11 === 0;

        sampleSmoothWaterColor(avgDepth, touchesLand, TEMP_COLOR);

        const idx = positions.length / 3;
        positions.push(wx, waterSurfaceY, wz);
        normals.push(0, 1, 0);
        colors.push(TEMP_COLOR.r, TEMP_COLOR.g, TEMP_COLOR.b);
        vertIndexMap[mapIdx] = idx;
        return idx;
      };

      for (const wc of data.waterCells) {
        const v00 = getOrCreateVertex(wc.lx, wc.lz);
        const v10 = getOrCreateVertex(wc.lx + 1, wc.lz);
        const v01 = getOrCreateVertex(wc.lx, wc.lz + 1);
        const v11 = getOrCreateVertex(wc.lx + 1, wc.lz + 1);
        indices.push(v00, v01, v10, v10, v01, v11);
      }

      const waterGeo = new THREE.BufferGeometry();
      waterGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      waterGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      waterGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      waterGeo.setIndex(indices);
      waterGeo.computeBoundingSphere();

      const waterMat = createWaterMaterial(this.waterUniforms);
      waterMesh = new THREE.Mesh(waterGeo, waterMat);
      waterMesh.castShadow = false;
      waterMesh.receiveShadow = true;
      waterMesh.renderOrder = 1;
    }

    return { mesh, waterMesh };
  }

  updateWaterAnimation(elapsed) {
    this.waterUniforms.uTime.value = elapsed;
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
