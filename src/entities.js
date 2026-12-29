// Floating gold collectibles, patrolling stealth NPCs, control tower mages, and fireballs.

import * as THREE from 'three';
import { COLORS, FIREBALL, NPC, PLAYER, TOWER } from './config.js';
import {
  checkNpcDetection,
  checkTowerDetection,
  computeFireballIntercept,
} from './world_math.js';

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
    this.fireballs = [];
    this.vfx = [];

    this.elapsed = 0;
    this.stealthState = 'PATROL';
    this.stealthMeter = 0;

    this.towerAlertActive = false;
    this.towerWarningTimer = 0;
    this.towerSpottedByCount = 0;
    this._wasTowerAlert = false;
  }

  getNpcCount() {
    let count = 0;
    for (const bucket of this.chunkBuckets.values()) count += bucket.npcs.length;
    return count;
  }

  getTowerCount() {
    let count = 0;
    for (const bucket of this.chunkBuckets.values()) count += bucket.towers.length;
    return count;
  }

  getActiveFireballCount() {
    return this.fireballs.length;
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
      towers: [],
    };

    for (const colDef of chunkData.collectibles) {
      if (this.collectedIds.has(colDef.id)) continue;
      bucket.collectibles.push(this._createCollectible(colDef));
    }

    if (!this.noEnemies) {
      for (const npcDef of chunkData.npcs) {
        bucket.npcs.push(this._createNpc(npcDef));
      }
      if (chunkData.towers) {
        for (const towerDef of chunkData.towers) {
          bucket.towers.push(this._createTowerEnemy(towerDef));
        }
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
    for (const t of bucket.towers) {
      this.scene.remove(t.group);
      disposeGroup(t.group);
    }

    this.chunkBuckets.delete(chunkKey);
  }

  resetAll(worldRef) {
    this.collectedIds.clear();
    this.elapsed = 0;
    this.stealthState = 'PATROL';
    this.stealthMeter = 0;
    this.towerAlertActive = false;
    this.towerWarningTimer = 0;
    this.towerSpottedByCount = 0;
    this._wasTowerAlert = false;

    for (const fb of this.fireballs) {
      this.scene.remove(fb.group);
      disposeGroup(fb.group);
    }
    this.fireballs = [];

    for (const p of this.vfx) {
      this.scene.remove(p.mesh);
      if (p.mesh.geometry) p.mesh.geometry.dispose();
      if (p.mesh.material) p.mesh.material.dispose();
    }
    this.vfx = [];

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

  _createTowerEnemy(def) {
    const group = new THREE.Group();
    group.position.set(def.x, def.y, def.z);

    // 4 decorative corner parapet merlons with glowing beacon crystals
    const parapetMat = new THREE.MeshLambertMaterial({ color: COLORS.towerParapet });
    const beaconMat = new THREE.MeshBasicMaterial({ color: COLORS.towerBeaconIdle });
    const merlonGeo = new THREE.BoxGeometry(0.34, 0.42, 0.34);
    const beaconGeo = new THREE.BoxGeometry(0.22, 0.22, 0.22);

    for (const [ox, oz] of [
      [-1.32, -1.32],
      [1.32, -1.32],
      [-1.32, 1.32],
      [1.32, 1.32],
    ]) {
      const merlon = new THREE.Mesh(merlonGeo, parapetMat);
      merlon.position.set(ox, 0.21, oz);
      merlon.castShadow = true;
      merlon.receiveShadow = true;
      group.add(merlon);

      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.set(ox, 0.54, oz);
      group.add(beacon);
    }

    // Rotating mage pivot (+Z is forward)
    const magePivot = new THREE.Group();
    magePivot.rotation.y = def.initialYaw;
    group.add(magePivot);

    const robeMat = new THREE.MeshLambertMaterial({ color: COLORS.towerMageRobe });
    const trimMat = new THREE.MeshLambertMaterial({ color: COLORS.towerMageTrim });
    const hoodMat = new THREE.MeshLambertMaterial({ color: COLORS.towerMageHood });
    const skinMat = new THREE.MeshLambertMaterial({ color: COLORS.towerMageSkin });
    const eyeMat = new THREE.MeshBasicMaterial({ color: COLORS.towerMageEyeIdle });
    const staffWoodMat = new THREE.MeshLambertMaterial({ color: COLORS.towerStaffWood });
    const staffGoldMat = new THREE.MeshLambertMaterial({ color: COLORS.towerStaffGold });

    // Lower robe skirt
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.72, 0.52), robeMat);
    skirt.position.set(0, 0.36, 0);
    skirt.castShadow = true;
    skirt.receiveShadow = true;
    magePivot.add(skirt);

    const hemTrim = new THREE.Mesh(new THREE.BoxGeometry(0.71, 0.1, 0.55), trimMat);
    hemTrim.position.set(0, 0.08, 0);
    magePivot.add(hemTrim);

    // Upper torso & shoulder mantle
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.64, 0.38), robeMat);
    torso.position.set(0, 1.04, 0);
    torso.castShadow = true;
    magePivot.add(torso);

    const mantle = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.18, 0.48), hoodMat);
    mantle.position.set(0, 1.32, 0);
    mantle.castShadow = true;
    magePivot.add(mantle);

    const sash = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.58, 0.4), trimMat);
    sash.position.set(0, 0.96, 0);
    magePivot.add(sash);

    // Hooded head & tall blocky mage crown
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), skinMat);
    head.position.set(0, 1.62, 0);
    head.castShadow = true;
    magePivot.add(head);

    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.48, 0.5), hoodMat);
    hood.position.set(0, 1.66, -0.04);
    hood.castShadow = true;
    magePivot.add(hood);

    const crownBand = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.1, 0.52), trimMat);
    crownBand.position.set(0, 1.88, -0.02);
    magePivot.add(crownBand);

    const spireMid = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.24, 0.34), hoodMat);
    spireMid.position.set(0, 2.04, -0.04);
    spireMid.castShadow = true;
    magePivot.add(spireMid);

    const spireTip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.18), trimMat);
    spireTip.position.set(0, 2.25, -0.04);
    magePivot.add(spireTip);

    // Forward-facing glowing visor eyes (+Z)
    const eyes = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.08), eyeMat);
    eyes.position.set(0, 1.64, 0.21);
    magePivot.add(eyes);

    // Left arm
    const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.56, 0.22), robeMat);
    leftArm.position.set(-0.42, 1.04, 0.04);
    leftArm.castShadow = true;
    magePivot.add(leftArm);

    // Right arm holding tall blocky Fire Staff
    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.42, 1.24, 0.02);
    magePivot.add(rightArmPivot);

    const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.56, 0.22), robeMat);
    rightArm.position.set(0, -0.22, 0.14);
    rightArm.rotation.x = -0.35;
    rightArm.castShadow = true;
    rightArmPivot.add(rightArm);

    const staffGroup = new THREE.Group();
    staffGroup.position.set(0.06, -0.06, 0.42);
    rightArmPivot.add(staffGroup);

    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.09, 2.05, 0.09), staffWoodMat);
    shaft.position.set(0, 0.12, 0);
    shaft.castShadow = true;
    staffGroup.add(shaft);

    const lowerRing = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.09, 0.15), staffGoldMat);
    lowerRing.position.set(0, 0.85, 0);
    staffGroup.add(lowerRing);

    const headCradle = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.22), staffGoldMat);
    headCradle.position.set(0, 1.12, 0);
    staffGroup.add(headCradle);

    const orbMat = new THREE.MeshBasicMaterial({ color: COLORS.fireballCore });
    const orbMesh = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.26), orbMat);
    orbMesh.position.set(0, 1.32, 0);
    staffGroup.add(orbMesh);

    const orbGlowMat = new THREE.MeshBasicMaterial({
      color: COLORS.fireballOuter,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    const orbGlowMesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), orbGlowMat);
    orbGlowMesh.position.set(0, 1.32, 0);
    staffGroup.add(orbGlowMesh);

    // Overhead spinning alert diamond
    const alertBadgeMat = new THREE.MeshBasicMaterial({ color: COLORS.towerConeAlert });
    const alertBadge = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), alertBadgeMat);
    alertBadge.position.set(0, 2.65, 0);
    alertBadge.visible = false;
    magePivot.add(alertBadge);

    // Translucent downward-pitched vision cone opening along +Z
    const coneLen = 11.5;
    const coneRadius = 6.2;
    const coneGeo = new THREE.ConeGeometry(coneRadius, coneLen, 18, 1, true);
    coneGeo.translate(0, -coneLen * 0.5, 0);
    coneGeo.rotateX(-Math.PI * 0.5);

    const coneMat = new THREE.MeshBasicMaterial({
      color: COLORS.towerConeIdle,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const conePivot = new THREE.Group();
    conePivot.position.set(0, TOWER.mageEyeHeight, 0.12);
    conePivot.rotation.x = 0.24;
    const coneMesh = new THREE.Mesh(coneGeo, coneMat);
    conePivot.add(coneMesh);
    magePivot.add(conePivot);

    this.scene.add(group);

    return {
      ...def,
      group,
      magePivot,
      rightArmPivot,
      orbMesh,
      orbMat,
      orbGlowMesh,
      orbGlowMat,
      eyeMat,
      beaconMat,
      coneMat,
      alertBadge,
      alertBadgeMat,
      yaw: def.initialYaw,
      state: 'SCANNING',
      seesPlayer: false,
      alertTimer: 0,
      lastSeen: null,
      isCharging: false,
      chargeTimer: 0,
      fireCooldownTimer: 0.25,
    };
  }

  _spawnFireball(tower, player) {
    const origin = {
      x: tower.x + Math.sin(tower.yaw) * TOWER.staffForwardOffset,
      y: tower.y + TOWER.staffTipHeight,
      z: tower.z + Math.cos(tower.yaw) * TOWER.staffForwardOffset,
    };
    const bodyOffsetY = player.height * 0.52;
    const targetPos = {
      x: player.x,
      y: player.y + bodyOffsetY,
      z: player.z,
    };
    const freezeVel = player.isClimbing || player.isMantling || player.isDashing;
    const targetVel = freezeVel
      ? { x: 0, y: 0, z: 0 }
      : { x: player.vx, y: 0, z: player.vz };

    const intercept = computeFireballIntercept(
      origin,
      targetPos,
      targetVel,
      FIREBALL.speed,
      {
        grounded: player.grounded,
        bodyOffsetY,
        getGroundY: (wx, wz) => this.world.getGroundY(wx, wz),
      },
    );

    const group = new THREE.Group();
    group.position.set(origin.x, origin.y, origin.z);

    const core = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.32, 0.32),
      new THREE.MeshBasicMaterial({ color: COLORS.fireballCore }),
    );
    const outer = new THREE.Mesh(
      new THREE.BoxGeometry(0.52, 0.52, 0.52),
      new THREE.MeshBasicMaterial({
        color: COLORS.fireballOuter,
        transparent: true,
        opacity: 0.85,
      }),
    );
    const glow = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.68, 0.68),
      new THREE.MeshBasicMaterial({
        color: COLORS.fireballGlow,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      }),
    );
    group.add(core, outer, glow);
    this.scene.add(group);

    this.fireballs.push({
      group,
      core,
      outer,
      glow,
      x: origin.x,
      y: origin.y,
      z: origin.z,
      vx: intercept.vx,
      vy: intercept.vy,
      vz: intercept.vz,
      age: 0,
      trailTimer: 0,
    });

    if (this.sfx && this.sfx.playFireballCast) {
      this.sfx.playFireballCast();
    }
  }

  _spawnFireVfx(x, y, z, count, isImpact = false) {
    for (let i = 0; i < count; i++) {
      const size = isImpact ? 0.14 + Math.random() * 0.16 : 0.12 + Math.random() * 0.1;
      const color = i % 2 === 0 ? COLORS.fireballOuter : COLORS.fireballCore;
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: isImpact ? 0.95 : 0.78,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mat);
      mesh.position.set(x, y, z);
      this.scene.add(mesh);

      const speed = isImpact ? 3.2 + Math.random() * 4.0 : 0.8 + Math.random() * 1.1;
      const angle = Math.random() * Math.PI * 2;
      const elev = isImpact ? (Math.random() - 0.25) * 4.5 : Math.random() * 1.1;
      this.vfx.push({
        mesh,
        mat,
        vx: Math.cos(angle) * speed * (isImpact ? 1 : 0.35),
        vy: elev,
        vz: Math.sin(angle) * speed * (isImpact ? 1 : 0.35),
        age: 0,
        maxAge: isImpact ? 0.38 + Math.random() * 0.18 : 0.3,
        baseOpacity: mat.opacity,
      });
    }
  }

  update(dt, player, onCollect, paused = false) {
    this.elapsed += dt;

    let maxSuspicion = 0;
    let highestState = 'PATROL';
    let spottingTowers = 0;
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

      // 3. Update Control Tower Mage Enemies
      for (const tower of bucket.towers) {
        this._updateTower(tower, dt, player, playerEyePos, smokeClouds, isSolid, paused);
        if (tower.seesPlayer) {
          spottingTowers++;
        }
      }
    }

    // 4. Update tower warning state & audio cue
    this.towerSpottedByCount = spottingTowers;
    if (!paused) {
      if (spottingTowers > 0) {
        this.towerWarningTimer = TOWER.warningLingerDuration;
      } else {
        this.towerWarningTimer = Math.max(0, this.towerWarningTimer - dt);
      }
    } else if (spottingTowers === 0) {
      this.towerWarningTimer = 0;
    }

    this.towerAlertActive = this.towerWarningTimer > 0;
    if (this.towerAlertActive && !this._wasTowerAlert && !paused) {
      if (this.sfx && this.sfx.playTowerSpotted) {
        this.sfx.playTowerSpotted();
      }
    }
    this._wasTowerAlert = this.towerAlertActive;

    if (this.towerAlertActive) {
      highestState = 'ALERT';
      maxSuspicion = 1;
    }

    // 5. Update active fireballs and VFX
    this._updateFireballs(dt, player, paused);
    this._updateVfx(dt);

    this.stealthState = highestState;
    this.stealthMeter = maxSuspicion;
  }

  _updateTower(tower, dt, player, playerEyePos, smokeClouds, isSolid, paused) {
    const towerEye = { x: tower.x, y: tower.y + TOWER.mageEyeHeight, z: tower.z };
    const towerForward = { x: Math.sin(tower.yaw), z: Math.cos(tower.yaw) };

    const detection = paused
      ? { visible: false }
      : checkTowerDetection(towerEye, towerForward, playerEyePos, player.isSneaking, isSolid, {
          smokeClouds,
          ignoreFov: tower.state === 'ALERT',
        });

    if (detection.visible) {
      tower.seesPlayer = true;
      tower.state = 'ALERT';
      tower.alertTimer = TOWER.alertHoldDuration;
      tower.lastSeen = { x: player.x, y: player.y, z: player.z };

      const desiredYaw = Math.atan2(player.x - tower.x, player.z - tower.z);
      tower.yaw = lerpAngle(tower.yaw, desiredYaw, Math.min(1, dt * 11));

      if (tower.isCharging) {
        tower.chargeTimer += dt;
        if (tower.chargeTimer >= TOWER.chargeDuration) {
          tower.isCharging = false;
          tower.chargeTimer = 0;
          tower.fireCooldownTimer = TOWER.fireCooldown;
          this._spawnFireball(tower, player);
        }
      } else {
        tower.fireCooldownTimer = Math.max(0, tower.fireCooldownTimer - dt);
        if (tower.fireCooldownTimer <= 0) {
          tower.isCharging = true;
          tower.chargeTimer = 0;
        }
      }
    } else {
      tower.seesPlayer = false;
      tower.isCharging = false;
      tower.chargeTimer = 0;

      if (!paused) {
        if (tower.state === 'ALERT') {
          tower.alertTimer -= dt;
          if (tower.lastSeen) {
            const desiredYaw = Math.atan2(tower.lastSeen.x - tower.x, tower.lastSeen.z - tower.z);
            tower.yaw = lerpAngle(tower.yaw, desiredYaw, Math.min(1, dt * 5));
          }
          if (tower.alertTimer <= 0) {
            tower.state = 'SCANNING';
            tower.lastSeen = null;
          }
        } else {
          tower.yaw += tower.scanDir * TOWER.scanSpeed * dt;
          tower.fireCooldownTimer = Math.min(0.35, Math.max(0, tower.fireCooldownTimer - dt));
        }
      }
    }

    // Visual animations & telegraphing
    tower.magePivot.rotation.y = tower.yaw;

    const chargeT = tower.isCharging
      ? Math.min(1, tower.chargeTimer / TOWER.chargeDuration)
      : 0;
    const armTarget = tower.isCharging ? -0.75 - chargeT * 0.45 : tower.state === 'ALERT' ? -0.35 : 0;
    tower.rightArmPivot.rotation.x += (armTarget - tower.rightArmPivot.rotation.x) * Math.min(1, dt * 10);

    const pulse = 1 + Math.sin(this.elapsed * (tower.isCharging ? 22 : 4) + tower.x) * 0.14;
    const orbScale = tower.isCharging ? 1.15 + chargeT * 0.95 : tower.state === 'ALERT' ? 1.15 : 0.92;
    tower.orbMesh.scale.setScalar(orbScale * pulse);
    tower.orbGlowMesh.scale.setScalar(orbScale * pulse * (tower.isCharging ? 1.35 : 1.0));
    tower.orbMesh.rotation.y += dt * (tower.isCharging ? 8 : 2);
    tower.orbGlowMesh.rotation.y -= dt * (tower.isCharging ? 6 : 1.5);
    tower.orbGlowMat.opacity = tower.isCharging ? 0.55 + chargeT * 0.35 : 0.42;

    const isAlert = tower.state === 'ALERT';
    tower.eyeMat.color.setHex(isAlert ? COLORS.towerMageEyeAlert : COLORS.towerMageEyeIdle);
    tower.beaconMat.color.setHex(isAlert ? COLORS.towerBeaconAlert : COLORS.towerBeaconIdle);
    tower.coneMat.color.setHex(isAlert ? COLORS.towerConeAlert : COLORS.towerConeIdle);
    tower.coneMat.opacity = isAlert ? 0.24 : 0.13;
    tower.alertBadge.visible = isAlert;
    if (isAlert) {
      tower.alertBadge.rotation.y += dt * 5;
      tower.alertBadgeMat.color.setHex(tower.isCharging ? COLORS.fireballCore : COLORS.towerConeAlert);
    }
  }

  _updateFireballs(dt, player, paused) {
    if (paused) return;

    const hw = PLAYER.halfWidth;
    const r = FIREBALL.hitRadius;
    const rSq = r * r;

    for (let i = this.fireballs.length - 1; i >= 0; i--) {
      const fb = this.fireballs[i];
      fb.age += dt;
      if (fb.age >= FIREBALL.maxLifetime) {
        this.scene.remove(fb.group);
        disposeGroup(fb.group);
        this.fireballs.splice(i, 1);
        continue;
      }

      let removed = false;
      const subDt = dt * 0.5;
      for (let s = 0; s < 2; s++) {
        fb.x += fb.vx * subDt;
        fb.y += fb.vy * subDt;
        fb.z += fb.vz * subDt;

        // Sphere vs player AABB collision
        const clampedX = Math.max(player.x - hw, Math.min(fb.x, player.x + hw));
        const clampedY = Math.max(player.y, Math.min(fb.y, player.y + player.height));
        const clampedZ = Math.max(player.z - hw, Math.min(fb.z, player.z + hw));
        const dx = fb.x - clampedX;
        const dy = fb.y - clampedY;
        const dz = fb.z - clampedZ;
        if (dx * dx + dy * dy + dz * dz <= rSq) {
          player.takeDamage(FIREBALL.damage, fb.vx, fb.vz);
          this._spawnFireVfx(fb.x, fb.y, fb.z, 10, true);
          if (this.sfx && this.sfx.playFireballImpact) this.sfx.playFireballImpact();
          this.scene.remove(fb.group);
          disposeGroup(fb.group);
          this.fireballs.splice(i, 1);
          removed = true;
          break;
        }

        // Solid terrain / cover collision
        if (this.world.isSolid(fb.x, fb.y, fb.z)) {
          this._spawnFireVfx(fb.x, fb.y, fb.z, 8, true);
          if (this.sfx && this.sfx.playFireballImpact) this.sfx.playFireballImpact();
          this.scene.remove(fb.group);
          disposeGroup(fb.group);
          this.fireballs.splice(i, 1);
          removed = true;
          break;
        }
      }

      if (removed) continue;

      fb.group.position.set(fb.x, fb.y, fb.z);
      fb.outer.rotation.x += dt * 7;
      fb.outer.rotation.y += dt * 9;
      fb.core.rotation.y -= dt * 6;
      fb.glow.scale.setScalar(0.92 + Math.sin(this.elapsed * 26 + i) * 0.14);

      fb.trailTimer += dt;
      if (fb.trailTimer >= FIREBALL.trailInterval) {
        fb.trailTimer = 0;
        this._spawnFireVfx(fb.x, fb.y, fb.z, 1, false);
      }
    }
  }

  _updateVfx(dt) {
    for (let i = this.vfx.length - 1; i >= 0; i--) {
      const p = this.vfx[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.scene.remove(p.mesh);
        if (p.mesh.geometry) p.mesh.geometry.dispose();
        if (p.mesh.material) p.mesh.material.dispose();
        this.vfx.splice(i, 1);
        continue;
      }

      const life = 1 - p.age / p.maxAge;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.scale.setScalar(Math.max(0.05, life));
      p.mat.opacity = life * p.baseOpacity;
    }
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
