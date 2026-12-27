// Streaming chunk manager using THREE.InstancedMesh with clean disposal on unload.

import * as THREE from 'three';
import {
  BIOMES,
  BLOCK_TYPES,
  CHUNK_SIZE,
  DEFAULT_SEED,
  RENDER_RADIUS,
  UNLOAD_RADIUS,
} from './config.js';
import {
  chunkKey,
  generateChunkData,
  getTerrainHeight,
  hashFloat2D,
  isBlockSolidAt,
  worldToChunk,
} from './world_math.js';

const TEMP_MATRIX = new THREE.Matrix4();
const TEMP_COLOR = new THREE.Color();

function getCoverColor(type, biome) {
  const palette = BIOMES[biome] || BIOMES.meadow;
  switch (type) {
    case BLOCK_TYPES.WALL:
      return palette.wall;
    case BLOCK_TYPES.PILLAR:
      return palette.pillar;
    case BLOCK_TYPES.HEDGE:
      return palette.hedge;
    case BLOCK_TYPES.ARCH:
      return palette.arch;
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

  getGroundY(wx, wz) {
    return getTerrainHeight(Math.floor(wx), Math.floor(wz), this.seed) + 1;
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
      return data.coverMap.has(`${lx},${by},${lz}`);
    }

    return isBlockSolidAt(bx, by, bz, this.seed);
  }

  buildChunkMesh(data) {
    const instances = [];

    // Ground blocks (surface + exposed terrace cliff sides)
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = data.baseX + lx;
        const wz = data.baseZ + lz;
        const idx = lz * CHUNK_SIZE + lx;
        const h = data.heights[idx];
        const biomeKey = data.biomes[idx];
        const palette = BIOMES[biomeKey] || BIOMES.meadow;

        // Find minimum neighbor height so cliff faces are completely filled
        const hN = lz > 0 ? data.heights[(lz - 1) * CHUNK_SIZE + lx] : getTerrainHeight(wx, wz - 1, this.seed);
        const hS = lz < CHUNK_SIZE - 1 ? data.heights[(lz + 1) * CHUNK_SIZE + lx] : getTerrainHeight(wx, wz + 1, this.seed);
        const hW = lx > 0 ? data.heights[lz * CHUNK_SIZE + (lx - 1)] : getTerrainHeight(wx - 1, wz, this.seed);
        const hE = lx < CHUNK_SIZE - 1 ? data.heights[lz * CHUNK_SIZE + (lx + 1)] : getTerrainHeight(wx + 1, wz, this.seed);
        const minNeighbor = Math.min(h, hN, hS, hW, hE);
        const yStart = Math.max(0, minNeighbor);

        const jitter = (hashFloat2D(wx, wz, this.seed + 911) - 0.5) * 0.06;

        for (let y = yStart; y <= h; y++) {
          const baseHex = y === h ? palette.top : palette.sub;
          instances.push({
            x: wx + 0.5,
            y: y + 0.5,
            z: wz + 0.5,
            hex: baseHex,
            jitter,
          });
        }
      }
    }

    // Cover & obstacle blocks (low walls, hedges, pillars, arches)
    for (const block of data.coverBlocks) {
      const jitter = (hashFloat2D(block.x + block.y * 7, block.z, this.seed + 313) - 0.5) * 0.05;
      instances.push({
        x: block.x + 0.5,
        y: block.y + 0.5,
        z: block.z + 0.5,
        hex: getCoverColor(block.type, block.biome),
        jitter,
      });
    }

    // Dedicated geometry & material per chunk so unloading cleanly disposes GPU resources
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const mesh = new THREE.InstancedMesh(geometry, material, instances.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    for (let i = 0; i < instances.length; i++) {
      const item = instances[i];
      TEMP_MATRIX.makeTranslation(item.x, item.y, item.z);
      mesh.setMatrixAt(i, TEMP_MATRIX);

      TEMP_COLOR.setHex(item.hex);
      TEMP_COLOR.offsetHSL(0, 0, item.jitter);
      mesh.setColorAt(i, TEMP_COLOR);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }

    return mesh;
  }

  update(playerX, playerZ, onChunkLoaded, onChunkUnloaded) {
    const { cx, cz } = worldToChunk(playerX, playerZ);
    const centerKey = chunkKey(cx, cz);

    if (centerKey === this.lastCenterChunkKey && this.chunks.size > 0) {
      return;
    }
    this.lastCenterChunkKey = centerKey;

    // 1. Load chunks within RENDER_RADIUS (5x5 grid)
    for (let dz = -RENDER_RADIUS; dz <= RENDER_RADIUS; dz++) {
      for (let dx = -RENDER_RADIUS; dx <= RENDER_RADIUS; dx++) {
        const ncx = cx + dx;
        const ncz = cz + dz;
        const key = chunkKey(ncx, ncz);
        if (this.chunks.has(key)) continue;

        const data = generateChunkData(ncx, ncz, this.seed);
        const mesh = this.buildChunkMesh(data);
        this.scene.add(mesh);

        this.chunks.set(key, { cx: ncx, cz: ncz, data, mesh });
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
      if (onChunkUnloaded) onChunkUnloaded(key);
    }
    this.chunks.clear();
    this.lastCenterChunkKey = null;
  }
}
