// Timed traps (spike pads & sweeping/toggling lasers), floating gold collectibles,
// and patrolling stealth NPCs with occluded ground-projected vision cones.

import * as THREE from 'three';
import { COLORS, NPC, PLAYER, TRAPS } from './config.js';
import { checkNpcDetection } from './world_math.js';

const CONE_SEGMENTS = 18;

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

function pointToSegmentDist2D(px, pz, x1, z1, x2, z2) {
  const vx = x2 - x1;
  const vz = z2 - z1;
  const wx = px - x1;
  const wz = pz - z1;
  const lenSq = vx * vx + vz * vz;
  let t = lenSq > 1e-6 ? (wx * vx + wz * vz) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * vx;
  const projZ = z1 + t * vz;
  return {
    dist: Math.hypot(px - projX, pz - projZ),
    nx: px - projX,
    nz: pz - projZ,
  };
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

  getTrapCount() {
    let count = 0;
    for (const bucket of this.chunkBuckets.values()) count += bucket.traps.length;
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
      traps: [],
      collectibles: [],
      npcs: [],
    };

    for (const trapDef of chunkData.traps) {
      if (trapDef.type === 'spike') {
        bucket.traps.push(this._createSpikeTrap(trapDef));
      } else if (trapDef.type === 'laser') {
        bucket.traps.push(this._createLaserTrap(trapDef));
      }
    }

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

    for (const t of bucket.traps) {
      this.scene.remove(t.group);
      disposeGroup(t.group);
    }
    for (const c of bucket.collectibles) {
      if (!c.collected) {
        this.scene.remove(c.group);
        disposeGroup(c.group);
      }
    }
    for (const n of bucket.npcs) {
      this.scene.remove(n.group);
      disposeGroup(n.group);
      this.scene.remove(n.coneMesh);
      n.coneMesh.geometry.dispose();
      n.coneMesh.material.dispose();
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

  _createSpikeTrap(def) {
    const group = new THREE.Group();
    group.position.set(def.x, def.y, def.z);

    const padMat = new THREE.MeshLambertMaterial({ color: COLORS.spikeBase });
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.08, 0.92), padMat);
    pad.position.y = 0.04;
    pad.receiveShadow = true;
    group.add(pad);

    const trimMat = new THREE.MeshBasicMaterial({ color: COLORS.spikeBase });
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.04, 0.96), trimMat);
    trim.position.y = 0.025;
    group.add(trim);

    // 4 crisp blocky spikes in a 2x2 grid
    const spikesGroup = new THREE.Group();
    const spikeMat = new THREE.MeshLambertMaterial({ color: COLORS.spikeMetal });
    const offsets = [
      [-0.22, -0.22],
      [0.22, -0.22],
      [-0.22, 0.22],
      [0.22, 0.22],
    ];
    for (const [ox, oz] of offsets) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.65, 4), spikeMat);
      spike.position.set(ox, 0.32, oz);
      spike.castShadow = true;
      spikesGroup.add(spike);
    }
    spikesGroup.scale.y = 0.05;
    spikesGroup.visible = false;
    group.add(spikesGroup);

    this.scene.add(group);
    return {
      ...def,
      group,
      padMat,
      trimMat,
      spikesGroup,
      prevState: 'idle',
    };
  }

  _createLaserTrap(def) {
    const group = new THREE.Group();
    const emitterMat = new THREE.MeshLambertMaterial({ color: COLORS.laserEmitter });
    const lensMat = new THREE.MeshBasicMaterial({ color: COLORS.laserWarning });

    const makeEmitter = (ex, ez) => {
      const post = new THREE.Group();
      post.position.set(ex, def.y, ez);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 1.15, 0.46), emitterMat);
      body.position.y = 0.575;
      body.castShadow = true;
      body.receiveShadow = true;
      post.add(body);

      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.22, 0.52), lensMat);
      lens.position.y = 0.85;
      post.add(lens);
      group.add(post);
    };

    makeEmitter(def.x1, def.z1);
    makeEmitter(def.x2, def.z2);

    const midX = (def.x1 + def.x2) * 0.5;
    const midZ = (def.z1 + def.z2) * 0.5;
    const span = Math.hypot(def.x2 - def.x1, def.z2 - def.z1);

    const beamGeo =
      def.axis === 'x'
        ? new THREE.BoxGeometry(span, 0.14, 0.14)
        : new THREE.BoxGeometry(0.14, 0.14, span);
    const beamMat = new THREE.MeshBasicMaterial({
      color: COLORS.laserBeam,
      transparent: true,
      opacity: 0.92,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(midX, def.y + 0.85, midZ);
    group.add(beam);

    const haloGeo =
      def.axis === 'x'
        ? new THREE.BoxGeometry(span, 0.28, 0.28)
        : new THREE.BoxGeometry(0.28, 0.28, span);
    const haloMat = new THREE.MeshBasicMaterial({
      color: COLORS.laserBeam,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.set(midX, def.y + 0.85, midZ);
    group.add(halo);

    this.scene.add(group);
    return {
      ...def,
      group,
      lensMat,
      beam,
      beamMat,
      halo,
      beamY: def.y + 0.85,
      prevState: 'off',
    };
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
    const alertBadgeMat = new THREE.MeshBasicMaterial({ color: COLORS.coneSuspicious });
    const alertBadge = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), alertBadgeMat);
    alertBadge.position.set(0, 2.18, 0);
    alertBadge.visible = false;
    group.add(alertBadge);

    this.scene.add(group);

    // Ground-projected vision cone mesh (triangle fan in world space)
    const vertexCount = CONE_SEGMENTS + 2;
    const positions = new Float32Array(vertexCount * 3);
    const indices = [];
    for (let i = 1; i <= CONE_SEGMENTS; i++) {
      indices.push(0, i, i + 1);
    }
    const coneGeo = new THREE.BufferGeometry();
    coneGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    coneGeo.setIndex(indices);

    const coneMat = new THREE.MeshBasicMaterial({
      color: COLORS.conePatrol,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const coneMesh = new THREE.Mesh(coneGeo, coneMat);
    coneMesh.frustumCulled = false;
    this.scene.add(coneMesh);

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
      coneMesh,
      coneGeo,
      coneMat,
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

    this._updateNpcConeGeometry(npc, NPC.visionRange);
    return npc;
  }

  _updateNpcConeGeometry(npc, range, smokeClouds = []) {
    const posAttr = npc.coneGeo.getAttribute('position');
    const arr = posAttr.array;

    const originX = npc.x;
    const originZ = npc.z;
    const eyeY = npc.y + NPC.eyeHeight;
    const groundOffsetY = npc.y + 0.14;

    arr[0] = originX;
    arr[1] = groundOffsetY;
    arr[2] = originZ;

    const startAngle = npc.yaw - NPC.fovHalfRad;
    const stepAngle = (NPC.fovHalfRad * 2) / CONE_SEGMENTS;
    const stepSize = 0.4;

    for (let i = 0; i <= CONE_SEGMENTS; i++) {
      const angle = startAngle + stepAngle * i;
      const dx = Math.sin(angle);
      const dz = Math.cos(angle);

      let hitDist = range;
      for (let d = 0.5; d <= range; d += stepSize) {
        const sx = originX + dx * d;
        const sz = originZ + dz * d;
        if (this.world.isSolid(sx, eyeY, sz)) {
          hitDist = Math.max(0.35, d - 0.15);
          break;
        }
        // Clip vision cone cleanly against active smoke bomb clouds
        let smokeHit = false;
        for (const cloud of smokeClouds) {
          if (cloud.radius <= 0) continue;
          const cdx = sx - cloud.x;
          const cdy = eyeY - cloud.y;
          const cdz = sz - cloud.z;
          if (cdx * cdx + cdy * cdy + cdz * cdz <= cloud.radius * cloud.radius) {
            hitDist = Math.max(0.35, d - 0.1);
            smokeHit = true;
            break;
          }
        }
        if (smokeHit) break;
      }

      const vx = originX + dx * hitDist;
      const vz = originZ + dz * hitDist;
      // Keep cone hovering slightly above local terrain or water surface without dipping underwater
      const localGround = this.world.getGroundY(vx, vz);
      const waterTop = this.world.getWaterSurfaceY ? this.world.getWaterSurfaceY() : 0;
      const surfaceY = Math.max(localGround, waterTop);
      const vy = Math.min(npc.y + 0.85, Math.max(npc.y - 0.6, surfaceY)) + 0.14;

      const idx = (i + 1) * 3;
      arr[idx] = vx;
      arr[idx + 1] = vy;
      arr[idx + 2] = vz;
    }

    posAttr.needsUpdate = true;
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

    const effectiveConeRange = player.isSneaking
      ? NPC.visionRange * NPC.sneakRangeMultiplier
      : NPC.visionRange;
    const smokeClouds = player.getActiveSmokeClouds ? player.getActiveSmokeClouds() : [];

    for (const bucket of this.chunkBuckets.values()) {
      // 1. Update Traps
      for (const trap of bucket.traps) {
        if (trap.type === 'spike') {
          this._updateSpikeTrap(trap, player, paused);
        } else if (trap.type === 'laser') {
          this._updateLaserTrap(trap, player, paused);
        }
      }

      // 2. Update Collectibles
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

      // 3. Update Patrolling Stealth NPCs
      for (const npc of bucket.npcs) {
        this._updateNpc(
          npc,
          dt,
          player,
          playerEyePos,
          effectiveConeRange,
          smokeClouds,
          isSolid,
          paused,
        );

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

  _updateSpikeTrap(trap, player, paused) {
    const cfg = TRAPS.spike;
    const cycle = cfg.idleDuration + cfg.warningDuration + cfg.activeDuration;
    const t = (this.elapsed + trap.phaseOffset) % cycle;

    let state = 'idle';
    if (t >= cfg.idleDuration + cfg.warningDuration) {
      state = 'active';
    } else if (t >= cfg.idleDuration) {
      state = 'warning';
    }

    if (state === 'idle') {
      trap.padMat.color.setHex(COLORS.spikeBase);
      trap.trimMat.color.setHex(COLORS.spikeBase);
      trap.spikesGroup.visible = false;
      trap.spikesGroup.scale.y = 0.05;
    } else if (state === 'warning') {
      const pulse = 0.5 + 0.5 * Math.sin((t - cfg.idleDuration) * Math.PI * 8);
      trap.padMat.color.setHex(pulse > 0.45 ? COLORS.spikeWarning : 0xd97706);
      trap.trimMat.color.setHex(COLORS.spikeWarning);
      trap.spikesGroup.visible = true;
      trap.spikesGroup.scale.y = 0.14 + pulse * 0.08;
    } else {
      trap.padMat.color.setHex(COLORS.spikeActive);
      trap.trimMat.color.setHex(COLORS.spikeActive);
      trap.spikesGroup.visible = true;
      const extendT = Math.min(1, (t - cfg.idleDuration - cfg.warningDuration) / 0.12);
      trap.spikesGroup.scale.y = 0.2 + extendT * 0.85;

      if (trap.prevState !== 'active' && this.sfx) {
        const dist = Math.hypot(player.x - trap.x, player.z - trap.z);
        if (dist < 14) this.sfx.playTrapClick();
      }

      if (!paused) {
        const dx = player.x - trap.x;
        const dz = player.z - trap.z;
        if (
          Math.abs(dx) < 0.55 &&
          Math.abs(dz) < 0.55 &&
          player.y >= trap.y - 0.2 &&
          player.y <= trap.y + 0.72
        ) {
          player.takeDamage(1, dx, dz);
        }
      }
    }

    trap.prevState = state;
  }

  _updateLaserTrap(trap, player, paused) {
    const cfg = TRAPS.laser;
    const cycle = cfg.offDuration + cfg.warningDuration + cfg.onDuration;
    const t = (this.elapsed + trap.phaseOffset) % cycle;

    let state = 'off';
    if (t >= cfg.offDuration + cfg.warningDuration) {
      state = 'on';
    } else if (t >= cfg.offDuration) {
      state = 'warning';
    }

    if (state === 'off') {
      trap.beam.visible = false;
      trap.halo.visible = false;
      trap.lensMat.color.setHex(0x64748b);
    } else if (state === 'warning') {
      const blink = Math.floor((t - cfg.offDuration) * 14) % 2 === 0;
      trap.beam.visible = blink;
      trap.beam.scale.set(1, 0.35, 0.35);
      trap.beamMat.color.setHex(COLORS.laserWarning);
      trap.halo.visible = false;
      trap.lensMat.color.setHex(COLORS.laserWarning);
    } else {
      trap.beam.visible = true;
      trap.beam.scale.set(1, 1, 1);
      trap.beamMat.color.setHex(COLORS.laserBeam);
      trap.halo.visible = true;
      trap.lensMat.color.setHex(COLORS.laserBeam);

      if (trap.prevState !== 'on' && this.sfx) {
        const midX = (trap.x1 + trap.x2) * 0.5;
        const midZ = (trap.z1 + trap.z2) * 0.5;
        if (Math.hypot(player.x - midX, player.z - midZ) < 14) {
          this.sfx.playTrapClick();
        }
      }

      if (!paused) {
        const hitY =
          player.y <= trap.beamY + 0.14 && player.y + player.height >= trap.beamY - 0.14;
        if (hitY) {
          const seg = pointToSegmentDist2D(
            player.x,
            player.z,
            trap.x1,
            trap.z1,
            trap.x2,
            trap.z2,
          );
          if (seg.dist < PLAYER.halfWidth + 0.12) {
            player.takeDamage(1, seg.nx, seg.nz);
          }
        }
      }
    }

    trap.prevState = state;
  }

  _updateNpc(npc, dt, player, playerEyePos, effectiveConeRange, smokeClouds, isSolid, paused) {
    const npcEye = { x: npc.x, y: npc.y + NPC.eyeHeight, z: npc.z };
    const npcForward = { x: Math.sin(npc.yaw), z: Math.cos(npc.yaw) };

    const detection = paused
      ? { visible: false }
      : checkNpcDetection(npcEye, npcForward, playerEyePos, player.isSneaking, isSolid, {
          isHiddenInShrub: player.isHiddenInShrub,
          wasAlert: npc.state === 'ALERT',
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

    // Visual state colors (visor, overhead badge, vision cone)
    if (npc.state !== prevState || npc.state !== 'PATROL') {
      if (npc.state === 'ALERT') {
        npc.visorMat.color.setHex(COLORS.npcVisorAlert);
        npc.coneMat.color.setHex(COLORS.coneAlert);
        npc.coneMat.opacity = 0.42;
        npc.alertBadge.visible = true;
        npc.alertBadgeMat.color.setHex(COLORS.coneAlert);
        npc.alertBadge.rotation.y += dt * 5;
      } else if (npc.state === 'SUSPICIOUS') {
        npc.visorMat.color.setHex(COLORS.npcVisorSuspicious);
        npc.coneMat.color.setHex(COLORS.coneSuspicious);
        npc.coneMat.opacity = 0.36;
        npc.alertBadge.visible = true;
        npc.alertBadgeMat.color.setHex(COLORS.coneSuspicious);
        npc.alertBadge.rotation.y += dt * 3;
      } else {
        npc.visorMat.color.setHex(COLORS.npcVisorPatrol);
        npc.coneMat.color.setHex(COLORS.conePatrol);
        npc.coneMat.opacity = 0.3;
        npc.alertBadge.visible = false;
      }
    }

    // Update occluded ground-projected vision cone
    this._updateNpcConeGeometry(npc, effectiveConeRange, smokeClouds);
  }
}

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}
