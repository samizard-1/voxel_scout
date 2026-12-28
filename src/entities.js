// Floating gold collectibles and patrolling stealth NPCs.

import * as THREE from 'three';
import { COLORS, NPC } from './config.js';
import { checkNpcDetection } from './world_math.js';

function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) m.dispose();
      } else {
        obj.material.dispose();
      }
    }
  });
}

export class EntityManager {
  constructor(scene, world, sfx, options = {}) {
    this.scene = scene;
    this.world = world;
    this.sfx = sfx;
    this.noEnemies = Boolean(options.noEnemies);

    this.chunkBuckets = new Map();
    this.collectedIds = new Set();

    this.elapsed = 0;
    this.stealthState = 'PATROL';
    this.stealthMeter = 0;
  }

  getNpcCount() {
    let count = 0;
    for (const bucket of this.chunkBuckets.values()) count += bucket.npcs.length;
    return count;
  }

  getCollectibleCount() {
    let count = 0;
    for (const bucket of this.chunkBuckets.values()) {
      for (const c of bucket.collectibles) {
        if (!c.collected) count++;
      }
    }
    return count;
  }

  addChunkEntities(chunkKey, chunkData) {
    if (this.chunkBuckets.has(chunkKey)) return;

    const bucket = {
      collectibles: [],
      npcs: [],
    };

    for (const colDef of chunkData.collectibles) {
      if (this.collectedIds.has(colDef.id)) continue;
      bucket.collectibles.push(this._createCollectible(colDef));
    }

    if (!this.noEnemies) {
      for (const npcDef of chunkData.npcs) {
        bucket.npcs.push(this._createNpc(npcDef));
      }
    }

    this.chunkBuckets.set(chunkKey, bucket);
  }

  removeChunkEntities(chunkKey) {
    const bucket = this.chunkBuckets.get(chunkKey);
    if (!bucket) return;

    for (const c of bucket.collectibles) {
      if (!c.collected) {
        this.scene.remove(c.group);
        disposeGroup(c.group);
      }
    }
    for (const n of bucket.npcs) {
      this.scene.remove(n.group);
      disposeGroup(n.group);
    }

    this.chunkBuckets.delete(chunkKey);
  }

  resetAll(worldRef) {
    this.collectedIds.clear();
    this.elapsed = 0;
    this.stealthState = 'PATROL';
    this.stealthMeter = 0;

    // Rebuild all currently loaded chunk entities cleanly
    const loadedEntries = Array.from(worldRef.chunks.entries());
    for (const [key] of loadedEntries) {
      this.removeChunkEntities(key);
    }
    for (const [key, entry] of loadedEntries) {
      this.addChunkEntities(key, entry.data);
    }
  }

  _createCollectible(def) {
    const group = new THREE.Group();
    group.position.set(def.x, def.y, def.z);

    const cubeMat = new THREE.MeshLambertMaterial({
      color: COLORS.collectible,
      emissive: 0x664400,
    });
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.44, 0.44), cubeMat);
    cube.castShadow = true;
    group.add(cube);

    const glowMat = new THREE.MeshBasicMaterial({
      color: COLORS.collectibleGlow,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    const glow = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.62), glowMat);
    group.add(glow);

    this.scene.add(group);
    return {
      ...def,
      group,
      cube,
      glow,
      collected: false,
    };
  }

  _createNpc(def) {
    const group = new THREE.Group();
    const startWp = def.waypoints[0];
    group.position.set(startWp.x, startWp.y, startWp.z);

    const bodyMat = new THREE.MeshLambertMaterial({ color: COLORS.npcBody });
    const accentMat = new THREE.MeshLambertMaterial({ color: COLORS.npcAccent });
    const headMat = new THREE.MeshLambertMaterial({ color: COLORS.npcHead });
    const visorMat = new THREE.MeshBasicMaterial({ color: COLORS.npcVisorPatrol });

    // Legs
    const legGeo = new THREE.BoxGeometry(0.22, 0.62, 0.24);
    const leftLeg = new THREE.Mesh(legGeo, accentMat);
    leftLeg.position.set(-0.14, 0.31, 0);
    leftLeg.castShadow = true;
    const rightLeg = new THREE.Mesh(legGeo, accentMat);
    rightLeg.position.set(0.14, 0.31, 0);
    rightLeg.castShadow = true;
    group.add(leftLeg, rightLeg);

    // Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.68, 0.34), bodyMat);
    torso.position.set(0, 0.96, 0);
    torso.castShadow = true;
    torso.receiveShadow = true;
    group.add(torso);

    // Head
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.44, 0.46), headMat);
    head.position.set(0, 1.52, 0);
    head.castShadow = true;
    group.add(head);

    // Bright forward-facing visor on +Z local axis (matches forward = (sin(yaw), cos(yaw)))
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.08), visorMat);
    visor.position.set(0, 1.54, 0.22);
    group.add(visor);

    // Overhead status diamond (visible during SUSPICIOUS / ALERT)
    const alertBadgeMat = new THREE.MeshBasicMaterial({ color: COLORS.npcVisorSuspicious });
    const alertBadge = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), alertBadgeMat);
    alertBadge.position.set(0, 2.18, 0);
    alertBadge.visible = false;
    group.add(alertBadge);

    this.scene.add(group);

    // Compute initial facing toward waypoint 1
    let initialYaw = 0;
    if (def.waypoints.length > 1) {
      const nextWp = def.waypoints[1];
      initialYaw = Math.atan2(nextWp.x - startWp.x, nextWp.z - startWp.z);
    }

    const npc = {
      ...def,
      group,
      leftLeg,
      rightLeg,
      visorMat,
      alertBadge,
      alertBadgeMat,
      x: startWp.x,
      y: startWp.y,
      z: startWp.z,
      yaw: initialYaw,
      wpIndex: def.waypoints.length > 1 ? 1 : 0,
      wpDir: 1,
      state: 'PATROL', // 'PATROL' | 'SUSPICIOUS' | 'ALERT'
      suspicion: 0,
      alertTimer: 0,
      lastSeen: null,
      walkPhase: def.phaseOffset * Math.PI * 2,
    };

    return npc;
  }

  update(dt, player, onCollect, paused = false) {
    this.elapsed += dt;

    let maxSuspicion = 0;
    let highestState = 'PATROL';
    const isSolid = (bx, by, bz) => this.world.isSolid(bx, by, bz);

    const playerEyePos = {
      x: player.x,
      y: player.y + player.eyeHeight,
      z: player.z,
    };

    const smokeClouds = player.getActiveSmokeClouds ? player.getActiveSmokeClouds() : [];

    for (const bucket of this.chunkBuckets.values()) {
      // 1. Update Collectibles
      for (const col of bucket.collectibles) {
        if (col.collected) continue;
        col.cube.rotation.y += dt * 1.9;
        col.cube.rotation.x = Math.sin(this.elapsed * 2 + col.x) * 0.35;
        col.glow.rotation.y = -col.cube.rotation.y * 0.6;
        col.group.position.y = col.y + Math.sin(this.elapsed * 2.6 + col.x + col.z) * 0.14;

        if (!paused) {
          const dist = Math.hypot(
            player.x - col.x,
            player.y + player.height * 0.5 - col.y,
            player.z - col.z,
          );
          if (dist < 1.05) {
            col.collected = true;
            this.collectedIds.add(col.id);
            this.scene.remove(col.group);
            disposeGroup(col.group);
            if (this.sfx) this.sfx.playCollect();
            if (onCollect) onCollect(100);
          }
        }
      }

      // 2. Update Patrolling Stealth NPCs
      for (const npc of bucket.npcs) {
        this._updateNpc(npc, dt, player, playerEyePos, smokeClouds, isSolid, paused);

        if (npc.state === 'ALERT') {
          highestState = 'ALERT';
          maxSuspicion = 1;
        } else if (npc.state === 'SUSPICIOUS') {
          if (highestState !== 'ALERT') highestState = 'SUSPICIOUS';
          maxSuspicion = Math.max(maxSuspicion, npc.suspicion);
        } else {
          maxSuspicion = Math.max(maxSuspicion, npc.suspicion);
        }
      }
    }

    this.stealthState = highestState;
    this.stealthMeter = maxSuspicion;
  }

  _updateNpc(npc, dt, player, playerEyePos, smokeClouds, isSolid, paused) {
    const npcEye = { x: npc.x, y: npc.y + NPC.eyeHeight, z: npc.z };
    const npcForward = { x: Math.sin(npc.yaw), z: Math.cos(npc.yaw) };

    const detection = paused
      ? { visible: false }
      : checkNpcDetection(npcEye, npcForward, playerEyePos, player.isSneaking, isSolid, {
          smokeClouds,
        });

    const prevState = npc.state;

    if (detection.visible) {
      npc.lastSeen = { x: player.x, y: player.y, z: player.z };
      if (npc.state === 'PATROL') {
        npc.state = 'SUSPICIOUS';
        if (this.sfx) this.sfx.playSuspicious();
      }
      npc.suspicion = Math.min(1, npc.suspicion + dt / NPC.suspiciousFillTime);
      if (npc.suspicion >= 1 && npc.state !== 'ALERT') {
        npc.state = 'ALERT';
        npc.alertTimer = NPC.alertHoldDuration;
        if (this.sfx) this.sfx.playAlert();
      } else if (npc.state === 'ALERT') {
        npc.alertTimer = NPC.alertHoldDuration;
      }
    } else if (!paused) {
      if (npc.state === 'ALERT') {
        npc.alertTimer -= dt;
        if (npc.alertTimer <= 0) {
          npc.state = 'SUSPICIOUS';
          npc.suspicion = 0.65;
        }
      } else if (npc.state === 'SUSPICIOUS') {
        npc.suspicion = Math.max(0, npc.suspicion - dt * NPC.suspiciousDrainRate);
        if (npc.suspicion <= 0) {
          npc.state = 'PATROL';
          npc.lastSeen = null;
        }
      }
    }

    // Movement behavior by state
    let movedDist = 0;
    if (!paused) {
      if (npc.state === 'PATROL' && npc.waypoints.length >= 2) {
        const target = npc.waypoints[npc.wpIndex];
        const dx = target.x - npc.x;
        const dz = target.z - npc.z;
        const dist = Math.hypot(dx, dz);

        if (dist < 0.15) {
          // Ping-pong along validated walkable waypoint path
          if (npc.wpIndex === npc.waypoints.length - 1) npc.wpDir = -1;
          else if (npc.wpIndex === 0) npc.wpDir = 1;
          npc.wpIndex += npc.wpDir;
        } else {
          const step = Math.min(dist, npc.speed * dt);
          npc.x += (dx / dist) * step;
          npc.z += (dz / dist) * step;
          npc.y = this.world.getGroundY(npc.x, npc.z);
          movedDist = step;

          const desiredYaw = Math.atan2(dx, dz);
          npc.yaw = lerpAngle(npc.yaw, desiredYaw, Math.min(1, dt * 8));
        }
      } else if (npc.state === 'SUSPICIOUS' && npc.lastSeen) {
        // Hold ground and track suspicious target direction
        const dx = npc.lastSeen.x - npc.x;
        const dz = npc.lastSeen.z - npc.z;
        if (Math.hypot(dx, dz) > 0.1) {
          npc.yaw = lerpAngle(npc.yaw, Math.atan2(dx, dz), Math.min(1, dt * 7));
        }
      } else if (npc.state === 'ALERT' && npc.lastSeen) {
        const dx = npc.lastSeen.x - npc.x;
        const dz = npc.lastSeen.z - npc.z;
        const dist = Math.hypot(dx, dz);

        if (dist > 0.35) {
          const desiredYaw = Math.atan2(dx, dz);
          npc.yaw = lerpAngle(npc.yaw, desiredYaw, Math.min(1, dt * 10));

          const step = Math.min(dist, NPC.chaseSpeed * dt);
          const nx = npc.x + (dx / dist) * step;
          const nz = npc.z + (dz / dist) * step;
          const nextGround = this.world.getGroundY(nx, nz);
          const nextWaterDepth = this.world.getWaterDepthAt ? this.world.getWaterDepthAt(nx, nz) : 0;

          // Step only if dry (or bridged), unobstructed, and height step <= 1 block
          if (
            nextWaterDepth === 0 &&
            Math.abs(nextGround - npc.y) <= 1 &&
            !this.world.isSolid(nx, nextGround + 0.5, nz) &&
            !this.world.isSolid(nx, nextGround + 1.4, nz)
          ) {
            npc.x = nx;
            npc.z = nz;
            npc.y = nextGround;
            movedDist = step;
          }
        }

        // Catch player check
        const playerDist = Math.hypot(player.x - npc.x, player.z - npc.z);
        if (playerDist < NPC.catchDistance && Math.abs(player.y - npc.y) < 1.5) {
          player.takeDamage(1, player.x - npc.x, player.z - npc.z);
        }
      }
    }

    // Sync mesh & walk animation
    npc.group.position.set(npc.x, npc.y, npc.z);
    npc.group.rotation.y = npc.yaw;

    if (movedDist > 0.002) {
      npc.walkPhase += movedDist * 3.8;
      const swing = Math.sin(npc.walkPhase) * 0.42;
      npc.leftLeg.rotation.x = swing;
      npc.rightLeg.rotation.x = -swing;
    } else {
      npc.leftLeg.rotation.x *= 0.85;
      npc.rightLeg.rotation.x *= 0.85;
    }

    // Visual state colors (visor and overhead badge)
    if (npc.state !== prevState || npc.state !== 'PATROL') {
      if (npc.state === 'ALERT') {
        npc.visorMat.color.setHex(COLORS.npcVisorAlert);
        npc.alertBadge.visible = true;
        npc.alertBadgeMat.color.setHex(COLORS.npcVisorAlert);
        npc.alertBadge.rotation.y += dt * 5;
      } else if (npc.state === 'SUSPICIOUS') {
        npc.visorMat.color.setHex(COLORS.npcVisorSuspicious);
        npc.alertBadge.visible = true;
        npc.alertBadgeMat.color.setHex(COLORS.npcVisorSuspicious);
        npc.alertBadge.rotation.y += dt * 3;
      } else {
        npc.visorMat.color.setHex(COLORS.npcVisorPatrol);
        npc.alertBadge.visible = false;
      }
    }
  }
}

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}
