// Agile blocky shinobi controller:
// - Slim athletic classic shinobi silhouette with teal headband (no katana)
// - Wall-scaling (Hold Space + Auto-Mantle), Double Jump with magic foot glow
// - Shadow Dash / Roll (F / Ctrl), Smoke Bomb (G), Crouch & Hide in Shrubs
// - Camera-facing superimposed ninja eyes when hidden inside a shrub

import * as THREE from 'three';
import { COLORS, PLAYER, SPAWN } from './config.js';
import { hasLineOfSight } from './world_math.js';

const CAMERA_EULER = new THREE.Euler(0, 0, 0, 'YXZ');
const CAM_TARGET = new THREE.Vector3();
const CAM_DESIRED = new THREE.Vector3();
const TMP_VEC = new THREE.Vector3();

function disposeObject3D(obj) {
  obj.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      if (Array.isArray(child.material)) {
        for (const m of child.material) m.dispose();
      } else {
        child.material.dispose();
      }
    }
  });
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngle(a, b, t) {
  const diff = (((b - a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  const next = a + diff * t;
  return (((next + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
}

export class PlayerController {
  constructor(scene, camera, domElement, world, sfx) {
    this.scene = scene;
    this.camera = camera;
    this.domElement = domElement;
    this.world = world;
    this.sfx = sfx;

    this.keys = new Set();
    this._spaceJustPressed = false;
    this._dashJustPressed = false;
    this._smokeJustPressed = false;

    this.pointerLocked = false;
    this.cameraMode = 'third'; // 'third' (default) | 'first'

    this.x = SPAWN.x;
    this.y = 2;
    this.z = SPAWN.z;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.knockVx = 0;
    this.knockVz = 0;

    this.yaw = SPAWN.initialYaw;
    this.pitch = -0.18;
    this.grounded = false;
    this.isSneaking = false;
    this.isHiddenInShrub = false;
    this.currentShrub = null;

    // Wall-scaling & mantle state (Option A)
    this.isClimbing = false;
    this.climbUsed = 0;
    this.climbWall = null; // { bx, bz, nx, nz }
    this.climbPhase = 0;
    this.climbStepTimer = 0;
    this.isMantling = false;
    this.mantleTimer = 0;
    this.mantleStart = { x: 0, y: 0, z: 0 };
    this.mantleEnd = { x: 0, y: 0, z: 0 };

    // Double jump & magic foot glow state
    this.airJumpsLeft = PLAYER.maxAirJumps;
    this.flipTimer = 0;
    this.flipDuration = 0.42;
    this.footGlowTimer = 0;
    this.lastJumpFoot = 'right';

    // Shadow Dash / Roll state
    this.isDashing = false;
    this.dashTimer = 0;
    this.dashCooldown = 0;
    this.dashDirX = 0;
    this.dashDirZ = -1;
    this.dashAfterimageTimer = 0;

    // Smoke Bomb state
    this.smokeCooldown = 0;
    this.smokeClouds = [];

    // Water traversal state (dry | wading | swimming | water_running)
    this.waterState = 'dry';
    this.waterRunStamina = PLAYER.waterRunMaxDuration;
    this.waterRippleTimer = 0;
    this.swimPhase = 0;

    // Transient VFX (magic jump bursts, dash ghosts, shrub leaves, water ripples)
    this.vfxList = [];

    // Animation timers
    this.hearts = PLAYER.maxHearts;
    this.invulnTimer = 0;
    this.walkPhase = 0;
    this.idleTime = 0;
    this.landSquash = 0;
    this.blinkTimer = 2.4;
    this.blinkDuration = 0;

    this.camPos = new THREE.Vector3();
    this.camInitialized = false;

    this.mesh = this._createCharacterMesh();
    this.scene.add(this.mesh);

    this.shrubEyesGroup = this._createShrubEyesMesh();
    this.shrubEyesGroup.visible = false;
    this.scene.add(this.shrubEyesGroup);

    this._bindEvents();
    this.reset();
  }

  get height() {
    return this.isSneaking || this.isDashing ? PLAYER.sneakHeight : PLAYER.standHeight;
  }

  get eyeHeight() {
    return this.isSneaking || this.isDashing ? PLAYER.sneakEyeHeight : PLAYER.standEyeHeight;
  }

  getActiveSmokeClouds() {
    return this.smokeClouds;
  }

  _createCharacterMesh() {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);
    this.bodyGroup = bodyGroup;

    // Secondary pivot for mid-air flips, dash rolls, and landing squash
    const animRoot = new THREE.Group();
    bodyGroup.add(animRoot);
    this.animRoot = animRoot;

    const matSuit = new THREE.MeshLambertMaterial({ color: COLORS.ninjaSuit });
    const matDark = new THREE.MeshLambertMaterial({ color: COLORS.ninjaSuitDark });
    const matWrap = new THREE.MeshLambertMaterial({ color: COLORS.ninjaWrap });
    const matTeal = new THREE.MeshLambertMaterial({ color: COLORS.ninjaHeadband });
    const matTealBright = new THREE.MeshLambertMaterial({ color: COLORS.ninjaHeadbandBright });
    const matSkin = new THREE.MeshLambertMaterial({ color: COLORS.ninjaSkin });
    const matEyeWhite = new THREE.MeshBasicMaterial({ color: COLORS.ninjaEyeWhite });
    const matPupil = new THREE.MeshBasicMaterial({ color: COLORS.ninjaEyePupil });

    // Hips root (y = 0.66) so crouch bends real hips & knees cleanly
    const hipsPivot = new THREE.Group();
    hipsPivot.position.set(0, 0.66, 0);
    animRoot.add(hipsPivot);
    this.hipsPivot = hipsPivot;

    // Helper for slim articulated ninja leg + magic foot glow aura
    const makeLeg = (sideX) => {
      const hip = new THREE.Group();
      hip.position.set(sideX, 0, 0);
      hipsPivot.add(hip);

      const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.34, 0.16), matDark);
      thigh.position.set(0, -0.17, 0);
      thigh.castShadow = true;
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.set(0, -0.33, 0);
      hip.add(knee);

      const shin = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.27, 0.145), matWrap);
      shin.position.set(0, -0.135, 0);
      shin.castShadow = true;
      knee.add(shin);

      // Tabi boot
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.21), matDark);
      boot.position.set(0, -0.29, -0.03);
      boot.castShadow = true;
      knee.add(boot);

      // Magic double-jump foot glow aura (wrapped around boot sole)
      const footGlow = new THREE.Group();
      footGlow.position.set(0, -0.31, -0.02);
      footGlow.visible = false;

      const glowMat = new THREE.MeshBasicMaterial({
        color: COLORS.magicJumpGlow,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      const glowShell = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.29), glowMat);
      footGlow.add(glowShell);

      const coreMat = new THREE.MeshBasicMaterial({
        color: COLORS.magicJumpCore,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const soleHalo = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.24, 12), coreMat);
      soleHalo.rotation.x = -Math.PI * 0.5;
      soleHalo.position.y = -0.04;
      footGlow.add(soleHalo);

      knee.add(footGlow);
      return { hip, knee, footGlow, glowMat, coreMat };
    };

    const leftLegRig = makeLeg(-0.105);
    const rightLegRig = makeLeg(0.105);
    this.leftHip = leftLegRig.hip;
    this.leftKnee = leftLegRig.knee;
    this.leftFootGlow = leftLegRig;
    this.rightHip = rightLegRig.hip;
    this.rightKnee = rightLegRig.knee;
    this.rightFootGlow = rightLegRig;

    // Slim athletic torso pivot (no backpack, no katana)
    const torsoPivot = new THREE.Group();
    torsoPivot.position.set(0, 0.02, 0);
    hipsPivot.add(torsoPivot);
    this.torsoPivot = torsoPivot;

    // Tapered athletic chest + waist
    const lowerTorso = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.2), matDark);
    lowerTorso.position.set(0, 0.11, 0);
    lowerTorso.castShadow = true;
    torsoPivot.add(lowerTorso);

    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.38, 0.23), matSuit);
    chest.position.set(0, 0.39, 0);
    chest.castShadow = true;
    chest.receiveShadow = true;
    torsoPivot.add(chest);

    // Subtle shinobi V-collar wrap on front (-Z)
    const lapelL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.03), matWrap);
    lapelL.position.set(-0.07, 0.45, -0.115);
    lapelL.rotation.z = -0.32;
    const lapelR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.03), matWrap);
    lapelR.position.set(0.07, 0.45, -0.115);
    lapelR.rotation.z = 0.32;
    torsoPivot.add(lapelL, lapelR);

    // Snug waist sash with subtle teal knot accent
    const sash = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.09, 0.245), matWrap);
    sash.position.set(0, 0.19, 0);
    torsoPivot.add(sash);

    const sashKnot = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.05), matTeal);
    sashKnot.position.set(0.13, 0.18, -0.125);
    torsoPivot.add(sashKnot);

    // Slim articulated arms with cloth forearm wraps
    const makeArm = (sideX) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(sideX, 0.52, 0);
      torsoPivot.add(shoulder);

      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.25, 0.135), matSuit);
      upper.position.set(0, -0.125, 0);
      upper.castShadow = true;
      shoulder.add(upper);

      const elbow = new THREE.Group();
      elbow.position.set(0, -0.24, 0);
      shoulder.add(elbow);

      const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.13), matWrap);
      forearm.position.set(0, -0.1, 0);
      forearm.castShadow = true;
      elbow.add(forearm);

      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.09, 0.12), matDark);
      hand.position.set(0, -0.23, 0);
      elbow.add(hand);

      return { shoulder, elbow };
    };

    const leftArmRig = makeArm(-0.265);
    const rightArmRig = makeArm(0.265);
    this.leftShoulder = leftArmRig.shoulder;
    this.leftElbow = leftArmRig.elbow;
    this.rightShoulder = rightArmRig.shoulder;
    this.rightElbow = rightArmRig.elbow;

    // Classic Shinobi Hooded Head + Teal Headband + Trailing Ribbons
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.6, 0);
    torsoPivot.add(headPivot);
    this.headPivot = headPivot;

    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.38, 0.38), matSuit);
    hood.position.set(0, 0.19, 0);
    hood.castShadow = true;
    headPivot.add(hood);

    // Lower ninja face mask
    const mask = new THREE.Mesh(new THREE.BoxGeometry(0.395, 0.15, 0.395), matDark);
    mask.position.set(0, 0.085, 0);
    headPivot.add(mask);

    // Narrow skin eye-slit across front (-Z)
    const eyeSlit = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.095, 0.02), matSkin);
    eyeSlit.position.set(0, 0.2, -0.188);
    headPivot.add(eyeSlit);

    // Crisp ninja eyes on -Z face
    const eyeGeo = new THREE.BoxGeometry(0.075, 0.05, 0.015);
    const pupilGeo = new THREE.BoxGeometry(0.036, 0.042, 0.018);

    const eyeL = new THREE.Mesh(eyeGeo, matEyeWhite);
    eyeL.position.set(-0.072, 0.2, -0.198);
    const pupilL = new THREE.Mesh(pupilGeo, matPupil);
    pupilL.position.set(-0.068, 0.2, -0.201);

    const eyeR = new THREE.Mesh(eyeGeo, matEyeWhite);
    eyeR.position.set(0.072, 0.2, -0.198);
    const pupilR = new THREE.Mesh(pupilGeo, matPupil);
    pupilR.position.set(0.068, 0.2, -0.201);
    headPivot.add(eyeL, pupilL, eyeR, pupilR);

    // Vibrant Teal Headband around brow
    const headband = new THREE.Mesh(new THREE.BoxGeometry(0.406, 0.075, 0.406), matTeal);
    headband.position.set(0, 0.285, 0);
    headband.castShadow = true;
    headPivot.add(headband);

    // Teal headband knot at back (+Z)
    const knot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.08), matTealBright);
    knot.position.set(0, 0.285, 0.22);
    headPivot.add(knot);

    // Two articulated trailing teal headband tails
    const makeRibbon = (offsetX, lengthA, lengthB) => {
      const piv = new THREE.Group();
      piv.position.set(offsetX, 0.28, 0.24);
      headPivot.add(piv);

      const seg1 = new THREE.Mesh(new THREE.BoxGeometry(0.062, lengthA, 0.022), matTeal);
      seg1.position.set(0, -lengthA * 0.5, 0);
      piv.add(seg1);

      const tipPiv = new THREE.Group();
      tipPiv.position.set(0, -lengthA, 0);
      piv.add(tipPiv);

      const seg2 = new THREE.Mesh(new THREE.BoxGeometry(0.052, lengthB, 0.02), matTealBright);
      seg2.position.set(0, -lengthB * 0.5, 0);
      tipPiv.add(seg2);

      return { piv, tipPiv };
    };

    this.ribbonL = makeRibbon(-0.04, 0.24, 0.2);
    this.ribbonR = makeRibbon(0.04, 0.2, 0.17);

    return root;
  }

  _createShrubEyesMesh() {
    const group = new THREE.Group();

    const matShadow = new THREE.MeshBasicMaterial({ color: 0x0b111c });
    const matWhite = new THREE.MeshBasicMaterial({ color: COLORS.ninjaEyeWhite });
    const matPupil = new THREE.MeshBasicMaterial({ color: COLORS.ninjaEyePupil });
    const matTealTrim = new THREE.MeshBasicMaterial({ color: COLORS.ninjaHeadband });

    // Crisp shadowed eye slit superimposed on the shrub exterior
    const slitBack = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.16, 0.02), matShadow);
    group.add(slitBack);

    // Subtle teal headband peek along top edge of the slit so it reads unmistakably as our ninja
    const browTrim = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.026, 0.024), matTealTrim);
    browTrim.position.set(0, 0.088, 0.002);
    group.add(browTrim);

    // Eye scale container for quick blinking
    const blinkGroup = new THREE.Group();
    group.add(blinkGroup);
    this.shrubEyesBlinkGroup = blinkGroup;

    const eyeGeo = new THREE.BoxGeometry(0.145, 0.082, 0.022);
    const leftEye = new THREE.Mesh(eyeGeo, matWhite);
    leftEye.position.set(-0.12, -0.005, 0.012);
    const rightEye = new THREE.Mesh(eyeGeo, matWhite);
    rightEye.position.set(0.12, -0.005, 0.012);
    blinkGroup.add(leftEye, rightEye);

    // Dark expressive pupils that glance subtly left/right
    const pupilGeo = new THREE.BoxGeometry(0.064, 0.064, 0.024);
    const leftPupil = new THREE.Mesh(pupilGeo, matPupil);
    leftPupil.position.set(-0.12, -0.005, 0.018);
    const rightPupil = new THREE.Mesh(pupilGeo, matPupil);
    rightPupil.position.set(0.12, -0.005, 0.018);
    blinkGroup.add(leftPupil, rightPupil);
    this.shrubPupilL = leftPupil;
    this.shrubPupilR = rightPupil;

    // Slight angled upper shadow lids for that narrowed sneaky ninja squint
    const lidGeo = new THREE.BoxGeometry(0.16, 0.032, 0.026);
    const lidL = new THREE.Mesh(lidGeo, matShadow);
    lidL.position.set(-0.12, 0.042, 0.018);
    lidL.rotation.z = -0.14;
    const lidR = new THREE.Mesh(lidGeo, matShadow);
    lidR.position.set(0.12, 0.042, 0.018);
    lidR.rotation.z = 0.14;
    blinkGroup.add(lidL, lidR);

    group.renderOrder = 2;
    return group;
  }

  _bindEvents() {
    this._onKeyDown = (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat) {
        if (e.code === 'KeyC') {
          this.toggleCameraMode();
        } else if (e.code === 'Space') {
          this._spaceJustPressed = true;
        } else if (e.code === 'KeyF' || e.code === 'ControlLeft' || e.code === 'ControlRight') {
          this._dashJustPressed = true;
        } else if (e.code === 'KeyG') {
          this._smokeJustPressed = true;
        }
      }
      this.keys.add(e.code);
    };

    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };

    this._onMouseMove = (e) => {
      if (!this.pointerLocked) return;
      this.yaw -= e.movementX * PLAYER.mouseSensitivity;
      this.pitch -= e.movementY * PLAYER.mouseSensitivity;
      this.pitch = Math.max(PLAYER.minPitch, Math.min(PLAYER.maxPitch, this.pitch));
    };

    this._onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === this.domElement;
    };

    this._onBlur = () => {
      this.keys.clear();
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('pointerlockchange', this._onPointerLockChange);
  }

  requestPointerLock() {
    if (this.domElement && this.domElement.requestPointerLock) {
      try {
        const result = this.domElement.requestPointerLock();
        if (result && typeof result.catch === 'function') {
          result.catch(() => {});
        }
      } catch {
        // Ignore if pointer lock is blocked in headless/automated browsers
      }
    }
  }

  toggleCameraMode() {
    this.cameraMode = this.cameraMode === 'third' ? 'first' : 'third';
    this._syncVisibility();
  }

  _clearAllVfx() {
    for (const vfx of this.vfxList) {
      this.scene.remove(vfx.group);
      disposeObject3D(vfx.group);
    }
    this.vfxList = [];

    for (const cloud of this.smokeClouds) {
      this.scene.remove(cloud.group);
      disposeObject3D(cloud.group);
    }
    this.smokeClouds = [];
  }

  reset() {
    this._clearAllVfx();

    this.x = SPAWN.x;
    this.z = SPAWN.z;
    this.y = this.world.getGroundY(this.x, this.z);
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.knockVx = 0;
    this.knockVz = 0;
    this.yaw = SPAWN.initialYaw;
    this.pitch = -0.2;
    this.grounded = true;
    this.isSneaking = false;
    this.isHiddenInShrub = false;
    this.currentShrub = null;

    this.isClimbing = false;
    this.climbUsed = 0;
    this.climbWall = null;
    this.isMantling = false;
    this.mantleTimer = 0;

    this.airJumpsLeft = PLAYER.maxAirJumps;
    this.flipTimer = 0;
    this.footGlowTimer = 0;

    this.isDashing = false;
    this.dashTimer = 0;
    this.dashCooldown = 0;
    this.smokeCooldown = 0;

    this.waterState = 'dry';
    this.waterRunStamina = PLAYER.waterRunMaxDuration;
    this.waterRippleTimer = 0;
    this.swimPhase = 0;

    this._spaceJustPressed = false;
    this._dashJustPressed = false;
    this._smokeJustPressed = false;

    this.hearts = PLAYER.maxHearts;
    this.invulnTimer = 0;
    this.landSquash = 0;
    this.camInitialized = false;

    this._syncVisibility();
    this._syncVisuals(0, 0);
    this._updateCamera(1);
    this._updateShrubEyes(0);
  }

  takeDamage(amount, knockDirX = 0, knockDirZ = 0) {
    if (this.invulnTimer > 0 || this.hearts <= 0) return false;
    this.hearts = Math.max(0, this.hearts - amount);
    this.invulnTimer = PLAYER.invulnDuration;

    // Cancel climb/mantle/dash cleanly on hit
    this.isClimbing = false;
    this.isMantling = false;
    this.isDashing = false;

    const len = Math.hypot(knockDirX, knockDirZ);
    if (len > 1e-4) {
      this.knockVx = (knockDirX / len) * PLAYER.knockbackSpeed;
      this.knockVz = (knockDirZ / len) * PLAYER.knockbackSpeed;
    } else {
      this.knockVx = Math.sin(this.yaw) * PLAYER.knockbackSpeed;
      this.knockVz = Math.cos(this.yaw) * PLAYER.knockbackSpeed;
    }
    this.vy = Math.max(this.vy, 4.8);
    this.grounded = false;

    if (this.sfx) {
      if (this.hearts === 0) this.sfx.playGameOver();
      else this.sfx.playDamage();
    }
    return true;
  }

  _collidesAt(x, y, z, h, yInset = 0.005) {
    const hw = PLAYER.halfWidth;
    const minX = Math.floor(x - hw);
    const maxX = Math.floor(x + hw);
    const minY = Math.floor(y + yInset);
    const maxY = Math.floor(y + h - 0.005);
    const minZ = Math.floor(z - hw);
    const maxZ = Math.floor(z + hw);

    for (let by = minY; by <= maxY; by++) {
      for (let bz = minZ; bz <= maxZ; bz++) {
        for (let bx = minX; bx <= maxX; bx++) {
          if (this.world.isSolid(bx, by, bz)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Detects a vertical climbable solid block directly ahead of the ninja.
   */
  _findClimbableWall(dirX, dirZ) {
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const probes = [];
    if (Math.hypot(dirX, dirZ) > 0.1) {
      probes.push([dirX, dirZ]);
    }
    probes.push([fwdX, fwdZ]);

    const probeDist = PLAYER.halfWidth + PLAYER.climbDetectDist;
    for (const [px, pz] of probes) {
      const sampleX = this.x + px * probeDist;
      const sampleZ = this.z + pz * probeDist;
      const bx = Math.floor(sampleX);
      const bz = Math.floor(sampleZ);

      // Avoid matching the block we're already centered inside
      if (bx === Math.floor(this.x) && bz === Math.floor(this.z)) continue;

      const waistY = Math.floor(this.y + 0.45);
      const chestY = Math.floor(this.y + 1.15);
      if (this.world.isSolid(bx, waistY, bz) || this.world.isSolid(bx, chestY, bz)) {
        // Compute cardinal outward face normal from wall toward player
        const dx = this.x - (bx + 0.5);
        const dz = this.z - (bz + 0.5);
        let nx = 0;
        let nz = 0;
        if (Math.abs(dx) >= Math.abs(dz)) {
          nx = dx >= 0 ? 1 : -1;
        } else {
          nz = dz >= 0 ? 1 : -1;
        }
        return { bx, bz, nx, nz };
      }
    }
    return null;
  }

  _findPlayerShrub() {
    const probes = [
      [0, 0],
      [0.14, 0],
      [-0.14, 0],
      [0, 0.14],
      [0, -0.14],
    ];
    for (const [ox, oz] of probes) {
      const s = this.world.getShrubAt(this.x + ox, this.y + 0.25, this.z + oz);
      if (s) return s;
    }
    return null;
  }

  _spawnMagicJumpBurst(x, y, z) {
    const group = new THREE.Group();
    group.position.set(x, y, z);

    // Outer luminous teal chakra ring under kicking foot
    const outerMat = new THREE.MeshBasicMaterial({
      color: COLORS.magicJumpGlow,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outerRing = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.46, 16), outerMat);
    outerRing.rotation.x = -Math.PI * 0.5;
    group.add(outerRing);

    // Bright cyan inner core flash
    const coreMat = new THREE.MeshBasicMaterial({
      color: COLORS.magicJumpCore,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerRing = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.2, 12), coreMat);
    innerRing.rotation.x = -Math.PI * 0.5;
    innerRing.position.y = 0.02;
    group.add(innerRing);

    // 8 crisp magic spark motes bursting outward from the foot
    const sparks = [];
    const sparkGeo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? COLORS.magicJumpCore : COLORS.magicJumpGlow,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      const mote = new THREE.Mesh(sparkGeo, mat);
      mote.position.set(Math.cos(angle) * 0.14, 0.03, Math.sin(angle) * 0.14);
      group.add(mote);
      sparks.push({
        mesh: mote,
        mat,
        vx: Math.cos(angle) * (2.2 + (i % 2) * 0.7),
        vy: -0.55 + (i % 3) * 0.35,
        vz: Math.sin(angle) * (2.2 + (i % 2) * 0.7),
      });
    }

    this.scene.add(group);
    this.vfxList.push({
      type: 'magicJump',
      group,
      outerRing,
      innerRing,
      outerMat,
      coreMat,
      sparks,
      age: 0,
      duration: 0.46,
    });
  }

  _spawnDashAfterimage() {
    const group = new THREE.Group();
    group.position.set(this.x, this.y, this.z);
    group.rotation.y = this.yaw;

    const ghostMat = new THREE.MeshBasicMaterial({
      color: COLORS.dashAfterimage,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });

    // Sleek crouched ninja silhouette ghost
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.52, 0.24), ghostMat);
    torso.position.set(0, 0.58, 0);
    torso.rotation.x = 0.55;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), ghostMat);
    head.position.set(0, 0.95, -0.14);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.45), ghostMat);
    tail.position.set(0, 0.96, 0.2);
    group.add(torso, head, tail);

    this.scene.add(group);
    this.vfxList.push({
      type: 'afterimage',
      group,
      mat: ghostMat,
      age: 0,
      duration: 0.28,
    });
  }

  _spawnShrubRustle(shrub) {
    const group = new THREE.Group();
    group.position.set(shrub.x + 0.5, shrub.y + 0.65, shrub.z + 0.5);

    const leaves = [];
    const leafGeo = new THREE.BoxGeometry(0.1, 0.05, 0.1);
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2 + Math.random() * 0.5;
      const mat = new THREE.MeshLambertMaterial({
        color: i % 2 === 0 ? 0x4ade80 : 0x2ea043,
      });
      const leaf = new THREE.Mesh(leafGeo, mat);
      leaf.position.set(Math.cos(angle) * 0.25, 0, Math.sin(angle) * 0.25);
      group.add(leaf);
      leaves.push({
        mesh: leaf,
        vx: Math.cos(angle) * (1.2 + Math.random() * 0.8),
        vy: 1.6 + Math.random() * 1.1,
        vz: Math.sin(angle) * (1.2 + Math.random() * 0.8),
        rotSpeed: (Math.random() - 0.5) * 9,
      });
    }

    this.scene.add(group);
    this.vfxList.push({
      type: 'leaves',
      group,
      leaves,
      age: 0,
      duration: 0.55,
    });
  }

  _spawnWaterRipple(x, y, z, intense = false) {
    const group = new THREE.Group();
    group.position.set(x, y + 0.03, z);

    const ringMat = new THREE.MeshBasicMaterial({
      color: intense ? COLORS.magicJumpGlow : COLORS.waterRunRipple,
      transparent: true,
      opacity: intense ? 0.85 : 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(intense ? 0.14 : 0.12, intense ? 0.34 : 0.26, 14),
      ringMat,
    );
    ring.rotation.x = -Math.PI * 0.5;
    group.add(ring);

    const droplets = [];
    if (intense) {
      const dropGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
      for (let i = 0; i < 5; i++) {
        const angle = (i / 5) * Math.PI * 2 + Math.random() * 0.6;
        const mat = new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? COLORS.waterSplash : COLORS.waterRunRipple,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
        });
        const drop = new THREE.Mesh(dropGeo, mat);
        drop.position.set(Math.cos(angle) * 0.14, 0.04, Math.sin(angle) * 0.14);
        group.add(drop);
        droplets.push({
          mesh: drop,
          mat,
          vx: Math.cos(angle) * (1.3 + Math.random() * 0.9),
          vy: 1.8 + Math.random() * 1.2,
          vz: Math.sin(angle) * (1.3 + Math.random() * 0.9),
        });
      }
    }

    this.scene.add(group);
    this.vfxList.push({
      type: 'waterRipple',
      group,
      ring,
      ringMat,
      droplets,
      intense,
      age: 0,
      duration: intense ? 0.42 : 0.55,
    });
  }

  _spawnSmokeBomb() {
    const cx = this.x;
    const cy = this.y + 1.05;
    const cz = this.z;
    const group = new THREE.Group();
    group.position.set(cx, cy, cz);

    const puffs = [];
    const puffCount = 14;
    for (let i = 0; i < puffCount; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / puffCount);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const dist = i < 4 ? 0.55 : 1.15 + (i % 3) * 0.32;
      const ox = Math.sin(phi) * Math.cos(theta) * dist;
      const oy = Math.cos(phi) * (dist * 0.55) + 0.15;
      const oz = Math.sin(phi) * Math.sin(theta) * dist;

      const size = 0.85 + (i % 4) * 0.28;
      const mat = new THREE.MeshLambertMaterial({
        color: i % 2 === 0 ? COLORS.smokeCloudBright : COLORS.smokeCloud,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      });
      const puff = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mat);
      puff.rotation.set(i * 0.6, i * 0.9, i * 0.4);
      group.add(puff);
      puffs.push({
        mesh: puff,
        mat,
        ox,
        oy,
        oz,
        spinX: (i % 2 === 0 ? 1 : -1) * 0.7,
        spinY: (i % 3 === 0 ? 1 : -1) * 0.9,
      });
    }

    this.scene.add(group);
    this.smokeClouds.push({
      x: cx,
      y: cy,
      z: cz,
      radius: 0.4,
      maxRadius: PLAYER.smokeRadius,
      age: 0,
      duration: PLAYER.smokeDuration,
      group,
      puffs,
    });

    if (this.sfx) this.sfx.playSmokeBomb();
  }

  _updateVfx(dt) {
    // 1. Transient bursts (magic jump, afterimages, shrub leaves)
    for (let i = this.vfxList.length - 1; i >= 0; i--) {
      const vfx = this.vfxList[i];
      vfx.age += dt;
      const t = Math.min(1, vfx.age / vfx.duration);

      if (vfx.type === 'magicJump') {
        const expand = 0.65 + t * 1.65;
        vfx.outerRing.scale.set(expand, expand, 1);
        vfx.outerRing.rotation.z += dt * 4.5;
        vfx.outerMat.opacity = (1 - t) * 0.9;

        const innerExpand = 0.7 + t * 1.25;
        vfx.innerRing.scale.set(innerExpand, innerExpand, 1);
        vfx.innerRing.rotation.z -= dt * 6;
        vfx.coreMat.opacity = (1 - t) * 0.95;

        for (const s of vfx.sparks) {
          s.mesh.position.x += s.vx * dt;
          s.mesh.position.y += s.vy * dt;
          s.mesh.position.z += s.vz * dt;
          s.mesh.rotation.y += dt * 8;
          s.mesh.scale.setScalar(Math.max(0.01, 1 - t));
          s.mat.opacity = 1 - t;
        }
      } else if (vfx.type === 'afterimage') {
        vfx.mat.opacity = (1 - t) * 0.45;
      } else if (vfx.type === 'leaves') {
        for (const leaf of vfx.leaves) {
          leaf.vy -= 7.5 * dt;
          leaf.mesh.position.x += leaf.vx * dt;
          leaf.mesh.position.y += leaf.vy * dt;
          leaf.mesh.position.z += leaf.vz * dt;
          leaf.mesh.rotation.x += leaf.rotSpeed * dt;
          leaf.mesh.rotation.z += leaf.rotSpeed * dt;
          leaf.mesh.scale.setScalar(Math.max(0.01, 1 - t));
        }
      } else if (vfx.type === 'waterRipple') {
        const expand = 0.8 + t * (vfx.intense ? 2.4 : 1.9);
        vfx.ring.scale.set(expand, expand, 1);
        vfx.ringMat.opacity = (1 - t) * (vfx.intense ? 0.85 : 0.6);
        for (const d of vfx.droplets) {
          d.vy -= 8.5 * dt;
          d.mesh.position.x += d.vx * dt;
          d.mesh.position.y += d.vy * dt;
          d.mesh.position.z += d.vz * dt;
          d.mesh.scale.setScalar(Math.max(0.01, 1 - t));
          d.mat.opacity = 1 - t;
        }
      }

      if (vfx.age >= vfx.duration) {
        this.scene.remove(vfx.group);
        disposeObject3D(vfx.group);
        this.vfxList.splice(i, 1);
      }
    }

    // 2. Active Smoke Bomb clouds (block NPC LOS + vision cones)
    for (let i = this.smokeClouds.length - 1; i >= 0; i--) {
      const cloud = this.smokeClouds[i];
      cloud.age += dt;
      const t = Math.min(1, cloud.age / cloud.duration);

      const growT = Math.min(1, cloud.age / 0.24);
      const fadeOutT = cloud.age > cloud.duration - 0.65 ? (cloud.duration - cloud.age) / 0.65 : 1;
      const easeOut = 1 - (1 - growT) ** 3;
      const scaleFactor = easeOut * Math.max(0.05, fadeOutT);

      cloud.radius = cloud.maxRadius * Math.max(0, fadeOutT > 0.15 ? easeOut : 0);

      for (const p of cloud.puffs) {
        p.mesh.position.set(
          p.ox * easeOut,
          p.oy * easeOut + t * 0.25,
          p.oz * easeOut,
        );
        p.mesh.rotation.x += p.spinX * dt;
        p.mesh.rotation.y += p.spinY * dt;
        p.mesh.scale.setScalar(Math.max(0.05, scaleFactor));
        p.mat.opacity = 0.86 * Math.max(0, fadeOutT);
      }

      if (cloud.age >= cloud.duration) {
        this.scene.remove(cloud.group);
        disposeObject3D(cloud.group);
        this.smokeClouds.splice(i, 1);
      }
    }
  }

  update(dt, paused = false) {
    this.idleTime += dt;
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    if (this.smokeCooldown > 0) this.smokeCooldown = Math.max(0, this.smokeCooldown - dt);
    if (this.flipTimer > 0) this.flipTimer = Math.max(0, this.flipTimer - dt);
    if (this.footGlowTimer > 0) this.footGlowTimer = Math.max(0, this.footGlowTimer - dt);
    if (this.landSquash > 0) this.landSquash = Math.max(0, this.landSquash - dt * 5.5);

    this._updateVfx(dt);

    if (paused) {
      this._spaceJustPressed = false;
      this._dashJustPressed = false;
      this._smokeJustPressed = false;
      this._updateCamera(dt);
      this._updateShrubEyes(dt);
      return;
    }

    const spacePressedThisFrame = this._spaceJustPressed;
    const dashPressedThisFrame = this._dashJustPressed;
    const smokePressedThisFrame = this._smokeJustPressed;
    this._spaceJustPressed = false;
    this._dashJustPressed = false;
    this._smokeJustPressed = false;

    // Q / E keyboard turning fallback
    if (this.keys.has('KeyQ')) {
      this.yaw += PLAYER.turnSpeed * dt;
    }
    if (this.keys.has('KeyE')) {
      this.yaw -= PLAYER.turnSpeed * dt;
    }

    // Smoke Bomb trigger (can cast even while sneaking or mid-air)
    if (smokePressedThisFrame && this.smokeCooldown <= 0) {
      this.smokeCooldown = PLAYER.smokeCooldown;
      this._spawnSmokeBomb();
    }

    // Sneak / Crouch state (stay crouched if standing would clip a low ceiling)
    const wantsSneak = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    if (wantsSneak && !this.isClimbing && !this.isMantling) {
      this.isSneaking = true;
    } else if (this.isSneaking) {
      if (!this._collidesAt(this.x, this.y, this.z, PLAYER.standHeight)) {
        this.isSneaking = false;
      }
    }

    // Movement input relative to camera yaw
    let moveForward = 0;
    let moveRight = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveForward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveRight += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveRight -= 1;

    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let dirX = fwdX * moveForward + rightX * moveRight;
    let dirZ = fwdZ * moveForward + rightZ * moveRight;
    const dirLen = Math.hypot(dirX, dirZ);
    if (dirLen > 1e-4) {
      dirX /= dirLen;
      dirZ /= dirLen;
    }

    // --- 1. Ledge Mantle Arc (Option A auto-mantle completion) ---
    if (this.isMantling) {
      this.mantleTimer += dt;
      const t = Math.min(1, this.mantleTimer / PLAYER.mantleDuration);
      const ease = 1 - (1 - t) * (1 - t);
      this.x = lerp(this.mantleStart.x, this.mantleEnd.x, ease);
      this.z = lerp(this.mantleStart.z, this.mantleEnd.z, ease);
      // Slight upward vault hop over the ledge lip
      this.y = lerp(this.mantleStart.y, this.mantleEnd.y, ease) + Math.sin(t * Math.PI) * 0.22;
      this.vx = 0;
      this.vy = 0;
      this.vz = 0;

      if (t >= 1) {
        this.x = this.mantleEnd.x;
        this.y = this.mantleEnd.y;
        this.z = this.mantleEnd.z;
        this.isMantling = false;
        this.grounded = true;
        this.climbUsed = 0;
        this.airJumpsLeft = PLAYER.maxAirJumps;
        this.landSquash = 0.55;
      }

      this._updateShrubState();
      this._syncVisuals(dt, 0);
      this._updateCamera(dt);
      this._updateShrubEyes(dt);
      return;
    }

    // --- 2. Shadow Dash / Roll (F or Ctrl) ---
    if (dashPressedThisFrame && this.dashCooldown <= 0 && !this.isClimbing) {
      this.isDashing = true;
      this.dashTimer = PLAYER.dashDuration;
      this.dashCooldown = PLAYER.dashCooldown;
      this.dashAfterimageTimer = 0;
      this.dashDirX = dirLen > 0.1 ? dirX : fwdX;
      this.dashDirZ = dirLen > 0.1 ? dirZ : fwdZ;

      // Dashing in water launches you onto the surface into a chakra water-run!
      const curWaterDepth = this.world.getWaterDepthAt(this.x, this.z);
      const waterSurfaceY = this.world.getWaterSurfaceY();
      if (curWaterDepth > 0 && this.y <= waterSurfaceY + 0.35) {
        this.y = Math.max(this.y, waterSurfaceY);
        this.vy = 0;
        this.grounded = true;
        this.waterState = 'water_running';
        this.waterRunStamina = Math.max(this.waterRunStamina, 1.0);
        this._spawnWaterRipple(this.x, waterSurfaceY, this.z, true);
      }

      if (this.sfx) this.sfx.playDash();
      this._spawnDashAfterimage();
    }

    if (this.isDashing) {
      this.dashTimer -= dt;
      this.dashAfterimageTimer += dt;
      if (this.dashAfterimageTimer >= 0.065) {
        this.dashAfterimageTimer = 0;
        this._spawnDashAfterimage();
      }
      if (this.dashTimer <= 0) {
        this.isDashing = false;
      }
    }

    // --- 3. Wall-Scaling (Option A: Hold Space into a wall -> climb + auto-mantle) ---
    const spaceHeld = this.keys.has('Space');
    const wallCandidate = spaceHeld && !this.isDashing ? this._findClimbableWall(dirX, dirZ) : null;

    if (this.isClimbing) {
      if (!spaceHeld || this.climbUsed >= PLAYER.climbMaxHeight || !this.climbWall) {
        this.isClimbing = false;
        this.climbWall = null;
      } else {
        // Check if we've reached the top lip of the wall -> trigger Auto-Mantle!
        const { bx, bz, nx, nz } = this.climbWall;
        const headCheckY = Math.floor(this.y + 1.05);
        const wallStillAhead =
          this.world.isSolid(bx, headCheckY, bz) || this.world.isSolid(bx, Math.floor(this.y + 0.3), bz);

        if (!wallStillAhead) {
          this.isClimbing = false;
          this.climbWall = null;
        } else {
          // Find exact top surface of this wall column right above current waist
          const topBlockY = Math.floor(this.y + 1.15);
          const clearAbove =
            !this.world.isSolid(bx, topBlockY, bz) &&
            !this.world.isSolid(bx, topBlockY + 1, bz) &&
            this.world.isSolid(bx, topBlockY - 1, bz);

          if (clearAbove) {
            // Smoothly auto-mantle onto the wall top!
            const targetX = bx + 0.5;
            const targetZ = bz + 0.5;
            const targetY = topBlockY;
            if (!this._collidesAt(targetX, targetY, targetZ, PLAYER.sneakHeight)) {
              this.isClimbing = false;
              this.climbWall = null;
              this.isMantling = true;
              this.mantleTimer = 0;
              this.mantleStart = { x: this.x, y: this.y, z: this.z };
              this.mantleEnd = { x: targetX, y: targetY, z: targetZ };
              if (this.sfx) this.sfx.playMantle();
              this._updateShrubState();
              this._syncVisuals(dt, 0);
              this._updateCamera(dt);
              this._updateShrubEyes(dt);
              return;
            }
          }

          // Climb straight up along wall face (stop if ceiling overhead)
          const stepY = PLAYER.climbSpeed * dt;
          if (!this._collidesAt(this.x, this.y + stepY, this.z, PLAYER.standHeight)) {
            this.y += stepY;
            this.climbUsed += stepY;
            this.climbPhase += dt * 13;
            this.climbStepTimer += dt;
            if (this.climbStepTimer >= 0.17) {
              this.climbStepTimer = 0;
              if (this.sfx) this.sfx.playClimbStep();
            }
          } else {
            // Hit ceiling overhang
            this.isClimbing = false;
            this.climbWall = null;
          }

          // Keep tucked nicely near wall face while climbing
          const idealX = nx !== 0 ? bx + 0.5 + nx * (0.5 + PLAYER.halfWidth + 0.04) : this.x;
          const idealZ = nz !== 0 ? bz + 0.5 + nz * (0.5 + PLAYER.halfWidth + 0.04) : this.z;
          this.x = lerp(this.x, idealX, Math.min(1, dt * 12));
          this.z = lerp(this.z, idealZ, Math.min(1, dt * 12));
          this.vx = 0;
          this.vy = 0;
          this.vz = 0;
          this.grounded = false;

          this._updateShrubState();
          this._syncVisuals(dt, 0);
          this._updateCamera(dt);
          this._updateShrubEyes(dt);
          return;
        }
      }
    }

    // Attempt to latch onto a wall when holding Space into a wall
    let startedClimbThisFrame = false;
    if (!this.isClimbing && wallCandidate && this.climbUsed < PLAYER.climbMaxHeight) {
      const { bx, bz } = wallCandidate;
      const tallWallAhead =
        this.world.isSolid(bx, Math.floor(this.y + 0.45), bz) &&
        this.world.isSolid(bx, Math.floor(this.y + 1.35), bz);

      // Latch immediately mid-air against any wall, OR from ground when pushing into a 2+ block wall
      if (!this.grounded || tallWallAhead) {
        this.isClimbing = true;
        this.isSneaking = false;
        this.climbWall = wallCandidate;
        this.climbStepTimer = 0;
        this.vy = 0;
        this.grounded = false;
        startedClimbThisFrame = true;
        if (this.sfx) this.sfx.playClimbStep();
      }
    }

    // --- 4. Water Detection, Movement, Jump, Magic Double Jump & Water-Running ---
    const prevWaterState = this.waterState;
    const waterDepthNow = this.world.getWaterDepthAt(this.x, this.z);
    const waterSurfaceY = this.world.getWaterSurfaceY();
    const prevHorizSpeed = Math.hypot(this.vx, this.vz);

    if (waterDepthNow === 0 || this.y > waterSurfaceY + 0.38 || this.isClimbing || this.isMantling) {
      this.waterState = 'dry';
      if (this.grounded && waterDepthNow === 0) {
        this.waterRunStamina = Math.min(
          PLAYER.waterRunMaxDuration,
          this.waterRunStamina + PLAYER.waterRunRechargeRate * dt,
        );
      }
    } else {
      const wantsFastRun =
        !this.isSneaking &&
        this.waterRunStamina > 0 &&
        (this.isDashing ||
          (this.waterState === 'water_running' && dirLen > 0.1) ||
          (this.waterState !== 'swimming' &&
            dirLen > 0.1 &&
            prevHorizSpeed >= PLAYER.waterRunMinEntrySpeed &&
            this.y >= waterSurfaceY - 0.5 &&
            this.vy <= 1.2));

      if (wantsFastRun) {
        if (prevWaterState !== 'water_running') {
          this._spawnWaterRipple(this.x, waterSurfaceY, this.z, true);
          if (this.sfx) this.sfx.playWaterRunSkim();
        }
        this.waterState = 'water_running';
        this.y = waterSurfaceY;
        this.vy = 0;
        this.grounded = true;
        this.airJumpsLeft = PLAYER.maxAirJumps;
        this.climbUsed = 0;
        if (!this.isDashing) {
          this.waterRunStamina = Math.max(0, this.waterRunStamina - dt);
        }
      } else if (waterDepthNow === 1) {
        this.waterState = 'wading';
      } else {
        this.waterState = 'swimming';
      }

      if (
        prevWaterState === 'dry' &&
        (this.waterState === 'wading' || this.waterState === 'swimming')
      ) {
        this._spawnWaterRipple(this.x, waterSurfaceY, this.z, true);
        if (this.sfx) this.sfx.playSplash();
      }
    }

    if (this.isDashing) {
      this.vx = this.dashDirX * PLAYER.dashSpeed;
      this.vz = this.dashDirZ * PLAYER.dashSpeed;
    } else {
      let speed;
      if (this.waterState === 'water_running') {
        speed = PLAYER.waterRunSpeed;
      } else if (this.waterState === 'swimming') {
        speed = this.isSneaking ? PLAYER.swimSpeed * 0.72 : PLAYER.swimSpeed;
      } else if (this.waterState === 'wading') {
        speed = this.isSneaking ? PLAYER.sneakSpeed * 0.82 : PLAYER.wadeSpeed;
      } else {
        speed = this.isSneaking ? PLAYER.sneakSpeed : PLAYER.walkSpeed;
      }
      this.vx = dirX * speed + this.knockVx;
      this.vz = dirZ * speed + this.knockVz;
    }

    // Decay knockback smoothly
    const knockDecay = Math.exp(-8 * dt);
    this.knockVx *= knockDecay;
    this.knockVz *= knockDecay;
    if (Math.abs(this.knockVx) < 0.05) this.knockVx = 0;
    if (Math.abs(this.knockVz) < 0.05) this.knockVz = 0;

    if (!startedClimbThisFrame && !this.isClimbing) {
      if (this.waterState === 'swimming') {
        // Buoyancy keeps shinobi afloat near the surface; Space vaults crisply out of water!
        this.grounded = false;
        this.climbUsed = 0;
        this.airJumpsLeft = PLAYER.maxAirJumps;

        if (spacePressedThisFrame) {
          this.vy = PLAYER.waterJumpVelocity;
          this.waterState = 'dry';
          this._spawnWaterRipple(this.x, waterSurfaceY, this.z, true);
          if (this.sfx) this.sfx.playSplash();
        } else {
          const targetSwimY = waterSurfaceY - PLAYER.swimSurfaceOffset;
          const depthError = targetSwimY - this.y;
          const desiredVy = Math.max(-4.5, Math.min(5.2, depthError * 6.5));
          this.vy = lerp(this.vy, desiredVy, Math.min(1, dt * 8));
        }
      } else {
        // Ground, wading, or water-running jump
        if ((spacePressedThisFrame || spaceHeld) && this.grounded) {
          this.vy = this.waterState === 'wading' ? PLAYER.waterJumpVelocity : PLAYER.jumpVelocity;
          this.grounded = false;
          if (this.waterState === 'water_running') {
            this.waterState = 'dry';
            this._spawnWaterRipple(this.x, waterSurfaceY, this.z, true);
          }
          if (this.sfx) this.sfx.playJump();
        } else if (spacePressedThisFrame && !this.grounded && this.airJumpsLeft > 0) {
          // Double Jump with glowing magic foot seal + front somersault!
          this.airJumpsLeft -= 1;
          this.vy = PLAYER.doubleJumpVelocity;
          this.flipDuration = 0.42;
          this.flipTimer = this.flipDuration;
          this.footGlowTimer = 0.44;
          this.lastJumpFoot = this.lastJumpFoot === 'right' ? 'left' : 'right';
          this._spawnMagicJumpBurst(this.x, this.y + 0.06, this.z);
          if (this.sfx) this.sfx.playDoubleJump();
        }

        // Gravity (skipped while actively skimming on water surface)
        if (this.waterState !== 'water_running') {
          this.vy -= (this.isDashing ? PLAYER.gravity * 0.45 : PLAYER.gravity) * dt;
        }
      }
    }

    // Axis-separated AABB resolution (with smooth 0.35m shore step-up while water-running)
    const curH = this.height;
    const hw = PLAYER.halfWidth;
    const wasGrounded = this.grounded;
    const shoreStepY = Math.ceil(waterSurfaceY); // seaLevel + 1 (flush beach/bridge top)

    // X axis
    const nextX = this.x + this.vx * dt;
    if (!this._collidesAt(nextX, this.y, this.z, curH)) {
      this.x = nextX;
    } else if (
      this.waterState === 'water_running' &&
      shoreStepY - this.y <= 0.35 &&
      !this._collidesAt(nextX, shoreStepY, this.z, curH)
    ) {
      this.x = nextX;
      this.y = shoreStepY;
      this.waterState = 'dry';
    } else {
      if (this.vx > 0) {
        this.x = Math.floor(nextX + hw) - hw - 0.001;
      } else if (this.vx < 0) {
        this.x = Math.floor(nextX - hw) + 1 + hw + 0.001;
      }
      this.vx = 0;
      this.knockVx = 0;
    }

    // Z axis
    const nextZ = this.z + this.vz * dt;
    if (!this._collidesAt(this.x, this.y, nextZ, curH)) {
      this.z = nextZ;
    } else if (
      this.waterState === 'water_running' &&
      shoreStepY - this.y <= 0.35 &&
      !this._collidesAt(this.x, shoreStepY, nextZ, curH)
    ) {
      this.z = nextZ;
      this.y = shoreStepY;
      this.waterState = 'dry';
    } else {
      if (this.vz > 0) {
        this.z = Math.floor(nextZ + hw) - hw - 0.001;
      } else if (this.vz < 0) {
        this.z = Math.floor(nextZ - hw) + 1 + hw + 0.001;
      }
      this.vz = 0;
      this.knockVz = 0;
    }

    // Y axis (skipped while actively skimming on water surface)
    if (this.waterState === 'water_running') {
      const nextDepth = this.world.getWaterDepthAt(this.x, this.z);
      if (nextDepth > 0) {
        this.y = waterSurfaceY;
        this.grounded = true;
      } else {
        // Smooth step up onto dry shoreline (h === seaLevel, top === seaLevel + 1)
        const shoreGround = this.world.getGroundY(this.x, this.z);
        if (shoreGround <= waterSurfaceY + 0.4 && !this._collidesAt(this.x, shoreGround, this.z, curH)) {
          this.y = shoreGround;
          this.grounded = true;
          this.waterState = 'dry';
        }
      }
    } else {
      const nextY = this.y + this.vy * dt;
      const yInset = this.vy <= 0 ? 0 : 0.005;
      if (!this._collidesAt(this.x, nextY, this.z, curH, yInset)) {
        this.y = nextY;
        this.grounded = false;
      } else {
        if (this.vy <= 0) {
          this.y = Math.floor(nextY) + 1;
          this.grounded = true;
          this.climbUsed = 0;
          this.airJumpsLeft = PLAYER.maxAirJumps;
          if (!wasGrounded && this.vy < -3.5) {
            this.landSquash = Math.min(1, Math.abs(this.vy) / 14);
          }
        } else {
          this.y = Math.floor(nextY + curH - 0.005) - curH - 0.001;
        }
        this.vy = 0;
      }
    }

    // Periodic water ripples & footsteps when moving in/on water
    const postHorizSpeed = Math.hypot(this.vx, this.vz);
    if (this.waterState !== 'dry') {
      this.waterRippleTimer += dt;
      const interval =
        this.waterState === 'water_running'
          ? 0.13
          : postHorizSpeed > 0.4
            ? 0.28
            : 0.7;
      if (this.waterRippleTimer >= interval) {
        this.waterRippleTimer = 0;
        const intense = this.waterState === 'water_running';
        this._spawnWaterRipple(this.x, waterSurfaceY, this.z, intense);
        if (this.sfx) {
          if (intense) this.sfx.playWaterRunSkim();
          else if (postHorizSpeed > 0.4) this.sfx.playWaterStep();
        }
      }
    } else {
      this.waterRippleTimer = 0;
    }

    // Safety floor clamp (below minHeight = 0)
    if (this.y < -1.5) {
      this.y = Math.max(this.world.getGroundY(this.x, this.z), waterSurfaceY);
      this.vy = 0;
      this.grounded = true;
      this.climbUsed = 0;
      this.airJumpsLeft = PLAYER.maxAirJumps;
    }

    this._updateShrubState();

    this._syncVisuals(dt, postHorizSpeed);
    this._updateCamera(dt);
    this._updateShrubEyes(dt);
  }

  _updateShrubState() {
    const prevHidden = this.isHiddenInShrub;
    const prevShrub = this.currentShrub;

    const shrub = this._findPlayerShrub();
    this.currentShrub = shrub;
    this.isHiddenInShrub =
      Boolean(shrub) && this.isSneaking && !this.isClimbing && !this.isMantling && !this.isDashing;

    if (this.isHiddenInShrub !== prevHidden) {
      const rustleTarget = this.currentShrub || prevShrub;
      if (rustleTarget) {
        this._spawnShrubRustle(rustleTarget);
      }
      if (this.sfx) this.sfx.playShrubRustle();
      this._syncVisibility();
    }
  }

  _syncVisibility() {
    const thirdPerson = this.cameraMode === 'third';
    const invulnFlash = this.invulnTimer <= 0 || Math.floor(this.invulnTimer * 16) % 2 === 0;
    this.mesh.visible = thirdPerson && !this.isHiddenInShrub && invulnFlash;
    this.shrubEyesGroup.visible = thirdPerson && this.isHiddenInShrub;
  }

  _syncVisuals(dt, horizSpeed = 0) {
    this.mesh.position.set(this.x, this.y, this.z);

    // Face the wall cleanly while climbing, else face yaw
    if (this.isClimbing && this.climbWall) {
      const wallYaw = Math.atan2(this.climbWall.nx, this.climbWall.nz);
      this.mesh.rotation.y = wallYaw;
    } else {
      this.mesh.rotation.y = this.yaw;
    }

    this._syncVisibility();

    const smooth = Math.min(1, dt * 16 || 1);

    // Magic foot glow visibility & pulse during double jump or chakra water-running!
    const isWaterRunning = this.waterState === 'water_running';
    const glowActive = this.footGlowTimer > 0 || isWaterRunning;
    const glowIntensity = isWaterRunning ? 0.78 : glowActive ? this.footGlowTimer / 0.44 : 0;

    if (isWaterRunning) {
      const pulse = 1 + Math.sin(this.idleTime * 28) * 0.14;
      for (const foot of [this.leftFootGlow, this.rightFootGlow]) {
        foot.footGlow.visible = true;
        foot.footGlow.scale.setScalar(pulse * 0.92);
        foot.glowMat.opacity = 0.72;
        foot.coreMat.opacity = 0.9;
      }
    } else {
      const activeFoot = this.lastJumpFoot === 'right' ? this.rightFootGlow : this.leftFootGlow;
      const otherFoot = this.lastJumpFoot === 'right' ? this.leftFootGlow : this.rightFootGlow;

      activeFoot.footGlow.visible = glowActive;
      otherFoot.footGlow.visible = false;
      if (glowActive) {
        const pulse = 1 + Math.sin(this.idleTime * 35) * 0.14;
        activeFoot.footGlow.scale.setScalar(pulse * (0.75 + glowIntensity * 0.45));
        activeFoot.glowMat.opacity = glowIntensity * 0.9;
        activeFoot.coreMat.opacity = glowIntensity;
      }
    }

    // Target pose parameters
    let hipY = 0.66 - this.landSquash * 0.14;
    let hipsPitch = 0;
    let torsoPitch = 0;
    let torsoRoll = 0;
    let headPitch = 0;
    let headYaw = 0;
    let lHipX = 0;
    let rHipX = 0;
    let lKneeX = 0;
    let rKneeX = 0;
    let lArmX = 0;
    let rArmX = 0;
    let lArmZ = 0.08;
    let rArmZ = -0.08;
    let lElbowX = -0.18;
    let rElbowX = -0.18;
    let animRootPitch = 0;
    let animRootY = 0;

    if (this.isDashing) {
      // Tight forward ninja shadow-roll spin
      const rollProgress = 1 - Math.max(0, this.dashTimer / PLAYER.dashDuration);
      animRootPitch = -rollProgress * Math.PI * 2;
      animRootY = 0.55;
      hipY = 0.42;
      torsoPitch = 0.7;
      lHipX = -1.1;
      rHipX = -1.1;
      lKneeX = 1.65;
      rKneeX = 1.65;
      lArmX = -0.9;
      rArmX = -0.9;
      lElbowX = -1.1;
      rElbowX = -1.1;
    } else if (this.flipTimer > 0) {
      // Snappy mid-air front somersault on double jump (kicking foot extends briefly first!)
      const flipProgress = 1 - this.flipTimer / this.flipDuration;
      animRootPitch = -flipProgress * Math.PI * 2;
      animRootY = 0.72;
      hipY = 0.56;
      torsoPitch = 0.45;
      if (this.lastJumpFoot === 'right') {
        rHipX = 0.35;
        rKneeX = 0.15;
        lHipX = -0.95;
        lKneeX = 1.45;
      } else {
        lHipX = 0.35;
        lKneeX = 0.15;
        rHipX = -0.95;
        rKneeX = 1.45;
      }
      lArmX = -0.5;
      rArmX = -0.5;
      lElbowX = -0.95;
      rElbowX = -0.95;
    } else if (this.isClimbing) {
      // Brisk hand-over-hand wall scaling animation (facing -Z wall)
      const reach = Math.sin(this.climbPhase);
      hipY = 0.62;
      torsoPitch = -0.08; // Slight lean forward toward the wall
      headPitch = 0.35; // Looking up toward the ledge!
      lArmX = 1.95 + reach * 0.58;
      rArmX = 1.95 - reach * 0.58;
      lArmZ = -0.18;
      rArmZ = 0.18;
      lElbowX = 0.68 - reach * 0.42;
      rElbowX = 0.68 + reach * 0.42;
      lHipX = 0.55 - reach * 0.45;
      rHipX = 0.55 + reach * 0.45;
      lKneeX = -0.95 + reach * 0.4;
      rKneeX = -0.95 - reach * 0.4;
    } else if (this.isMantling) {
      // Quick crouched vault up onto ledge
      hipY = 0.44;
      torsoPitch = 0.65;
      lHipX = -0.95;
      rHipX = -0.65;
      lKneeX = 1.35;
      rKneeX = 1.05;
      lArmX = -0.65;
      rArmX = -0.65;
    } else if (this.waterState === 'swimming') {
      if (horizSpeed > 0.3) {
        // Horizontal forward freestyle/crawl swimming animation at the water surface
        this.swimPhase += dt * (2.2 + horizSpeed * 0.85);
        const lPhase = this.swimPhase;
        const rPhase = this.swimPhase + Math.PI;
        const kick = Math.sin(this.swimPhase * 2.0);
        const lRecovery = Math.max(0, Math.sin(lPhase));
        const rRecovery = Math.max(0, Math.sin(rPhase));

        hipY = 0.96 + Math.sin(this.swimPhase * 2.0) * 0.025;
        hipsPitch = -1.42; // Flat horizontal prone pitch forward (-Z)
        torsoPitch = -0.05;
        torsoRoll = Math.sin(this.swimPhase) * 0.16; // Subtle freestyle shoulder roll
        headPitch = 1.1; // Lift head to look forward above the water
        headYaw = -torsoRoll * 0.7;

        // Alternating flutter kick trailing horizontally behind at the surface
        lHipX = -0.06 + kick * 0.28;
        rHipX = -0.06 - kick * 0.28;
        lKneeX = -0.14 - Math.max(0, kick) * 0.22;
        rKneeX = -0.14 - Math.max(0, -kick) * 0.22;

        // Alternating over-water freestyle crawl arm stroke
        lArmX = -lPhase;
        rArmX = -rPhase;
        lArmZ = -(0.24 + lRecovery * 0.32);
        rArmZ = 0.24 + rRecovery * 0.32;
        lElbowX = 0.2 + lRecovery * 0.68;
        rElbowX = 0.2 + rRecovery * 0.68;
      } else {
        // Upright treading water animation (arms sculling out to the sides and in front)
        this.swimPhase += dt * (2.6 + horizSpeed * 1.1);
        const stroke = Math.sin(this.swimPhase);
        const scull = Math.cos(this.swimPhase);
        const kick = Math.cos(this.swimPhase * 1.6);
        hipY = 0.62 + Math.sin(this.idleTime * 3.0) * 0.04;
        torsoPitch = 0.28;
        headPitch = -0.1;
        lHipX = -0.35 + kick * 0.45;
        rHipX = -0.35 - kick * 0.45;
        lKneeX = 0.55 + Math.max(0, -kick) * 0.4;
        rKneeX = 0.55 + Math.max(0, kick) * 0.4;
        lArmX = 0.52 + stroke * 0.26;
        rArmX = 0.52 - stroke * 0.26;
        lArmZ = -(0.62 + scull * 0.24);
        rArmZ = 0.62 - scull * 0.24;
        lElbowX = 0.42;
        rElbowX = 0.42;
      }
    } else if (!this.grounded) {
      // Agile airborne jump pose: slight forward knee raise with arms trailing slightly behind
      hipY = 0.68;
      torsoPitch = -0.18;
      headPitch = 0.14;
      lHipX = 0.78;
      rHipX = 0.48;
      lKneeX = -1.25;
      rKneeX = -0.82;
      lArmX = -0.66;
      rArmX = -0.52;
      lArmZ = -0.34;
      rArmZ = 0.34;
      lElbowX = 0.28;
      rElbowX = 0.28;
    } else if (this.isSneaking) {
      // Low sneaky crouch-prowl stance
      hipY = 0.43;
      torsoPitch = 0.58;
      headPitch = -0.45; // Eyes stay level scanning ahead
      if (horizSpeed > 0.2) {
        this.walkPhase += dt * horizSpeed * 2.4;
        const step = Math.sin(this.walkPhase);
        lHipX = -0.65 + step * 0.48;
        rHipX = -0.65 - step * 0.48;
        lKneeX = 1.05 + Math.max(0, -step) * 0.35;
        rKneeX = 1.05 + Math.max(0, step) * 0.35;
        // Poised low ninja balance arms
        lArmX = 0.35 - step * 0.32;
        rArmX = 0.35 + step * 0.32;
        lArmZ = 0.24;
        rArmZ = -0.24;
        lElbowX = -0.7;
        rElbowX = -0.7;
        hipY += Math.abs(Math.cos(this.walkPhase)) * 0.03;
      } else {
        // Still crouch readiness
        lHipX = -0.72;
        rHipX = -0.58;
        lKneeX = 1.18;
        rKneeX = 1.04;
        lArmX = 0.25;
        rArmX = 0.25;
        lArmZ = 0.22;
        rArmZ = -0.22;
        lElbowX = -0.75;
        rElbowX = -0.75;
      }
    } else if (horizSpeed > 0.3) {
      // Swift leaning-forward shinobi sprint!
      this.walkPhase += dt * horizSpeed * 2.15;
      const swing = Math.sin(this.walkPhase);
      const lift = Math.max(0, Math.cos(this.walkPhase));

      hipY = 0.62 + Math.abs(swing) * 0.045 - this.landSquash * 0.1;
      torsoPitch = -0.34; // Iconic lean-forward ninja run (-Z is forward)
      headPitch = 0.28;
      lHipX = swing * 0.72;
      rHipX = -swing * 0.72;
      lKneeX = -Math.max(0, -swing) * 0.95 - 0.14;
      rKneeX = -Math.max(0, swing) * 0.95 - 0.14;
      // Swept-back agile ninja arms behind the torso (+Z) with subtle dynamic pump
      lArmX = -1.02 - swing * 0.22;
      rArmX = -1.02 + swing * 0.22;
      lArmZ = -(0.24 + lift * 0.06);
      rArmZ = 0.24 + lift * 0.06;
      lElbowX = 0.2;
      rElbowX = 0.2;
    } else {
      // Calm stealth-ready idle breathing
      const breathe = Math.sin(this.idleTime * 2.8);
      hipY = 0.65 + breathe * 0.012 - this.landSquash * 0.14;
      torsoPitch = 0.07;
      lHipX = -0.05;
      rHipX = 0.05;
      lKneeX = 0.1 + this.landSquash * 0.6;
      rKneeX = 0.1 + this.landSquash * 0.6;
      lArmX = 0.08 + breathe * 0.03;
      rArmX = 0.08 - breathe * 0.03;
      lArmZ = 0.12;
      rArmZ = -0.12;
      lElbowX = -0.26;
      rElbowX = -0.26;
    }

    // Apply poses smoothly (direct on flip/dash spin so full 360 stays crisp)
    if (this.isDashing || this.flipTimer > 0) {
      this.animRoot.rotation.x = animRootPitch;
      this.animRoot.position.y = animRootY;
      this.hipsPivot.position.y = hipY - animRootY;
    } else {
      this.animRoot.rotation.x = lerp(this.animRoot.rotation.x, 0, smooth);
      this.animRoot.position.y = lerp(this.animRoot.position.y, 0, smooth);
      this.hipsPivot.position.y = lerp(this.hipsPivot.position.y, hipY, smooth);
    }

    this.hipsPivot.rotation.x = lerp(this.hipsPivot.rotation.x, hipsPitch, smooth);
    this.torsoPivot.rotation.x = lerp(this.torsoPivot.rotation.x, torsoPitch, smooth);
    this.torsoPivot.rotation.y = lerp(this.torsoPivot.rotation.y, torsoRoll, smooth);
    this.headPivot.rotation.x = lerp(this.headPivot.rotation.x, headPitch, smooth);
    this.headPivot.rotation.y = lerp(this.headPivot.rotation.y, headYaw, smooth);

    this.leftHip.rotation.x = lerp(this.leftHip.rotation.x, lHipX, smooth);
    this.rightHip.rotation.x = lerp(this.rightHip.rotation.x, rHipX, smooth);
    this.leftKnee.rotation.x = lerp(this.leftKnee.rotation.x, lKneeX, smooth);
    this.rightKnee.rotation.x = lerp(this.rightKnee.rotation.x, rKneeX, smooth);

    this.leftShoulder.rotation.x = lerpAngle(this.leftShoulder.rotation.x, lArmX, smooth);
    this.rightShoulder.rotation.x = lerpAngle(this.rightShoulder.rotation.x, rArmX, smooth);
    this.leftShoulder.rotation.z = lerp(this.leftShoulder.rotation.z, lArmZ, smooth);
    this.rightShoulder.rotation.z = lerp(this.rightShoulder.rotation.z, rArmZ, smooth);
    this.leftElbow.rotation.x = lerp(this.leftElbow.rotation.x, lElbowX, smooth);
    this.rightElbow.rotation.x = lerp(this.rightElbow.rotation.x, rElbowX, smooth);

    // Dynamic teal headband ribbons streaming behind (+Z) the ninja's head
    // Note: ribbons hang along -Y, so negative rotation.x streams them backward (+Z)
    const speedFactor = Math.min(1.35, (this.isDashing ? 14 : horizSpeed) / 7.5);
    const headClearance = Math.max(0, headPitch) * 0.95;
    const minBackLift = 0.22 + headClearance;
    const windLift = Math.min(1.42, minBackLift + speedFactor * 0.88 + (this.isClimbing ? 0.12 : 0));
    const flutterAmp = 0.05 + speedFactor * 0.16;
    const flutterL = Math.sin(this.idleTime * (4.5 + speedFactor * 11)) * flutterAmp;
    const flutterR = Math.cos(this.idleTime * (5.1 + speedFactor * 10.5)) * flutterAmp;

    const tipBase = -Math.min(0.18, speedFactor * 0.14);
    const lPivX = -Math.max(minBackLift, windLift + flutterL * 0.35);
    const rPivX = -Math.max(minBackLift, windLift * 0.94 + flutterR * 0.35);
    const lTipX = Math.min(0, tipBase + flutterL * 0.55);
    const rTipX = Math.min(0, tipBase + flutterR * 0.55);

    this.ribbonL.piv.rotation.x = lerp(this.ribbonL.piv.rotation.x, lPivX, smooth);
    this.ribbonL.piv.rotation.z = lerp(this.ribbonL.piv.rotation.z, -0.14 + flutterL * 0.35, smooth);
    this.ribbonL.tipPiv.rotation.x = lerp(this.ribbonL.tipPiv.rotation.x, lTipX, smooth);

    this.ribbonR.piv.rotation.x = lerp(this.ribbonR.piv.rotation.x, rPivX, smooth);
    this.ribbonR.piv.rotation.z = lerp(this.ribbonR.piv.rotation.z, 0.14 + flutterR * 0.35, smooth);
    this.ribbonR.tipPiv.rotation.x = lerp(this.ribbonR.tipPiv.rotation.x, rTipX, smooth);
  }

  _updateShrubEyes(dt) {
    if (!this.isHiddenInShrub || !this.currentShrub || this.cameraMode !== 'third') {
      this.shrubEyesGroup.visible = false;
      return;
    }

    this.shrubEyesGroup.visible = true;

    // Position the eyes cleanly on the camera-facing exterior of the shrub
    const shrubCenterX = this.currentShrub.x + 0.5;
    const shrubCenterY = this.currentShrub.y + 0.58;
    const shrubCenterZ = this.currentShrub.z + 0.5;

    TMP_VEC.set(
      this.camera.position.x - shrubCenterX,
      this.camera.position.y - shrubCenterY,
      this.camera.position.z - shrubCenterZ,
    );
    const len = TMP_VEC.length() || 1;
    TMP_VEC.divideScalar(len);

    // Offset outside the 0.94-wide bush shell toward camera so eyes sit crisply on top of foliage
    const offsetDist = 0.57;
    this.shrubEyesGroup.position.set(
      shrubCenterX + TMP_VEC.x * offsetDist,
      shrubCenterY + TMP_VEC.y * 0.18,
      shrubCenterZ + TMP_VEC.z * offsetDist,
    );
    this.shrubEyesGroup.lookAt(this.camera.position);

    // Periodic natural blink
    if (this.blinkDuration > 0) {
      this.blinkDuration = Math.max(0, this.blinkDuration - dt);
      const blinkProgress = Math.sin((this.blinkDuration / 0.13) * Math.PI);
      this.shrubEyesBlinkGroup.scale.y = Math.max(0.08, 1 - blinkProgress * 0.92);
    } else {
      this.shrubEyesBlinkGroup.scale.y = 1;
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkDuration = 0.13;
        this.blinkTimer = 2.1 + Math.random() * 2.2;
      }
    }

    // Subtle sneaky pupil glance left/right
    const glance = Math.sin(this.idleTime * 1.45) * 0.022;
    this.shrubPupilL.position.x = -0.12 + glance;
    this.shrubPupilR.position.x = 0.12 + glance;
  }

  _updateCamera(dt) {
    const eyeY = this.y + this.eyeHeight;

    if (this.cameraMode === 'first') {
      this.camera.position.set(this.x, eyeY, this.z);
      CAMERA_EULER.set(this.pitch, this.yaw, 0, 'YXZ');
      this.camera.quaternion.setFromEuler(CAMERA_EULER);
      return;
    }

    // Smooth 3rd-person follow camera with simple wall pull-in
    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);
    const backX = Math.sin(this.yaw) * cosPitch;
    const backZ = Math.cos(this.yaw) * cosPitch;
    const upOffset = Math.max(1.1, PLAYER.thirdPersonHeight - sinPitch * 2.5);

    const headPos = { x: this.x, y: eyeY, z: this.z };
    let dist = PLAYER.thirdPersonDistance;

    // Pull camera in if a solid block sits directly between player head and camera
    const isSolid = (bx, by, bz) => this.world.isSolid(bx, by, bz);
    for (let step = 0; step < 5; step++) {
      const candidate = {
        x: this.x + backX * dist,
        y: eyeY + upOffset * (dist / PLAYER.thirdPersonDistance),
        z: this.z + backZ * dist,
      };
      if (hasLineOfSight(headPos, candidate, isSolid)) {
        break;
      }
      dist = Math.max(1.8, dist - 1.0);
    }

    CAM_DESIRED.set(
      this.x + backX * dist,
      eyeY + upOffset * (dist / PLAYER.thirdPersonDistance),
      this.z + backZ * dist,
    );

    if (!this.camInitialized) {
      this.camPos.copy(CAM_DESIRED);
      this.camInitialized = true;
    } else {
      const smooth = 1 - Math.exp(-12 * dt);
      this.camPos.lerp(CAM_DESIRED, smooth);
    }

    this.camera.position.copy(this.camPos);
    CAM_TARGET.set(
      this.x - Math.sin(this.yaw) * 1.4,
      eyeY + 0.15,
      this.z - Math.cos(this.yaw) * 1.4,
    );
    this.camera.lookAt(CAM_TARGET);
  }
}
