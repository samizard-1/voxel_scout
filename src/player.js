// Blocky scout character controller with AABB solid-block collision,
// Pointer Lock mouse look + Q/E keyboard turn, Shift sneak, and C camera toggle.

import * as THREE from 'three';
import { COLORS, PLAYER, SPAWN } from './config.js';
import { hasLineOfSight } from './world_math.js';

const CAMERA_EULER = new THREE.Euler(0, 0, 0, 'YXZ');
const CAM_TARGET = new THREE.Vector3();
const CAM_DESIRED = new THREE.Vector3();

export class PlayerController {
  constructor(scene, camera, domElement, world, sfx) {
    this.scene = scene;
    this.camera = camera;
    this.domElement = domElement;
    this.world = world;
    this.sfx = sfx;

    this.keys = new Set();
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

    this.hearts = PLAYER.maxHearts;
    this.invulnTimer = 0;
    this.walkPhase = 0;
    this.camPos = new THREE.Vector3();
    this.camInitialized = false;

    this.mesh = this._createCharacterMesh();
    this.scene.add(this.mesh);

    this._bindEvents();
    this.reset();
  }

  get height() {
    return this.isSneaking ? PLAYER.sneakHeight : PLAYER.standHeight;
  }

  get eyeHeight() {
    return this.isSneaking ? PLAYER.sneakEyeHeight : PLAYER.standEyeHeight;
  }

  _createCharacterMesh() {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);
    this.bodyGroup = bodyGroup;

    const matBody = new THREE.MeshLambertMaterial({ color: COLORS.playerBody });
    const matTrim = new THREE.MeshLambertMaterial({ color: COLORS.playerTrim });
    const matHead = new THREE.MeshLambertMaterial({ color: COLORS.playerHead });
    const matPack = new THREE.MeshLambertMaterial({ color: COLORS.playerPack });
    const matEye = new THREE.MeshBasicMaterial({ color: 0x1e293b });

    // Legs (pivoted at hip y = 0.62)
    const legGeo = new THREE.BoxGeometry(0.22, 0.62, 0.24);
    this.leftLeg = new THREE.Mesh(legGeo, matTrim);
    this.leftLeg.position.set(-0.14, 0.31, 0);
    this.leftLeg.castShadow = true;
    bodyGroup.add(this.leftLeg);

    this.rightLeg = new THREE.Mesh(legGeo, matTrim);
    this.rightLeg.position.set(0.14, 0.31, 0);
    this.rightLeg.castShadow = true;
    bodyGroup.add(this.rightLeg);

    // Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.64, 0.3), matBody);
    torso.position.set(0, 0.94, 0);
    torso.castShadow = true;
    torso.receiveShadow = true;
    bodyGroup.add(torso);

    // Scout backpack (on +Z local back since character faces -Z)
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.44, 0.18), matPack);
    pack.position.set(0, 0.95, 0.22);
    pack.castShadow = true;
    bodyGroup.add(pack);

    // Arms
    const armGeo = new THREE.BoxGeometry(0.16, 0.56, 0.2);
    this.leftArm = new THREE.Mesh(armGeo, matBody);
    this.leftArm.position.set(-0.36, 0.94, 0);
    this.leftArm.castShadow = true;
    bodyGroup.add(this.leftArm);

    this.rightArm = new THREE.Mesh(armGeo, matBody);
    this.rightArm.position.set(0.36, 0.94, 0);
    this.rightArm.castShadow = true;
    bodyGroup.add(this.rightArm);

    // Head
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.44, 0.44), matHead);
    head.position.set(0, 1.48, 0);
    head.castShadow = true;
    bodyGroup.add(head);

    // Scout cap + brim facing -Z
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.14, 0.48), matTrim);
    cap.position.set(0, 1.72, 0);
    cap.castShadow = true;
    bodyGroup.add(cap);

    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.06, 0.18), matTrim);
    brim.position.set(0, 1.66, -0.26);
    bodyGroup.add(brim);

    // Eyes on -Z face
    const eyeGeo = new THREE.BoxGeometry(0.07, 0.08, 0.04);
    const eyeL = new THREE.Mesh(eyeGeo, matEye);
    eyeL.position.set(-0.1, 1.5, -0.22);
    const eyeR = new THREE.Mesh(eyeGeo, matEye);
    eyeR.position.set(0.1, 1.5, -0.22);
    bodyGroup.add(eyeL, eyeR);

    return root;
  }

  _bindEvents() {
    this._onKeyDown = (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat && e.code === 'KeyC') {
        this.toggleCameraMode();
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
        this.domElement.requestPointerLock();
      } catch {
        // Ignore if pointer lock is blocked in headless/automated browsers
      }
    }
  }

  toggleCameraMode() {
    this.cameraMode = this.cameraMode === 'third' ? 'first' : 'third';
    this.mesh.visible = this.cameraMode === 'third';
  }

  reset() {
    this.x = SPAWN.x;
    this.z = SPAWN.z;
    this.y = this.world.getGroundY(this.x, this.z) + 0.02;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.knockVx = 0;
    this.knockVz = 0;
    this.yaw = SPAWN.initialYaw;
    this.pitch = -0.2;
    this.grounded = true;
    this.isSneaking = false;
    this.hearts = PLAYER.maxHearts;
    this.invulnTimer = 0;
    this.camInitialized = false;
    this.mesh.visible = this.cameraMode === 'third';
    this._syncVisuals(0);
    this._updateCamera(1);
  }

  takeDamage(amount, knockDirX = 0, knockDirZ = 0) {
    if (this.invulnTimer > 0 || this.hearts <= 0) return false;
    this.hearts = Math.max(0, this.hearts - amount);
    this.invulnTimer = PLAYER.invulnDuration;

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

  _collidesAt(x, y, z, h) {
    const hw = PLAYER.halfWidth;
    const minX = Math.floor(x - hw);
    const maxX = Math.floor(x + hw);
    const minY = Math.floor(y + 0.02);
    const maxY = Math.floor(y + h - 0.02);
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

  update(dt, paused = false) {
    if (this.invulnTimer > 0) {
      this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    }

    if (paused) {
      this._updateCamera(dt);
      return;
    }

    // Q / E keyboard turning fallback
    if (this.keys.has('KeyQ')) {
      this.yaw += PLAYER.turnSpeed * dt;
    }
    if (this.keys.has('KeyE')) {
      this.yaw -= PLAYER.turnSpeed * dt;
    }

    // Sneak / Crouch state (keep crouched if standing would clip a low ceiling)
    const wantsSneak = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    if (wantsSneak) {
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

    const speed = this.isSneaking ? PLAYER.sneakSpeed : PLAYER.walkSpeed;
    this.vx = dirX * speed + this.knockVx;
    this.vz = dirZ * speed + this.knockVz;

    // Decay knockback smoothly
    const knockDecay = Math.exp(-8 * dt);
    this.knockVx *= knockDecay;
    this.knockVz *= knockDecay;
    if (Math.abs(this.knockVx) < 0.05) this.knockVx = 0;
    if (Math.abs(this.knockVz) < 0.05) this.knockVz = 0;

    // Jump
    if (this.keys.has('Space') && this.grounded) {
      this.vy = PLAYER.jumpVelocity;
      this.grounded = false;
      if (this.sfx) this.sfx.playJump();
    }

    // Gravity
    this.vy -= PLAYER.gravity * dt;

    // Axis-separated AABB resolution
    const curH = this.height;
    const hw = PLAYER.halfWidth;

    // X axis
    const nextX = this.x + this.vx * dt;
    if (!this._collidesAt(nextX, this.y, this.z, curH)) {
      this.x = nextX;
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
    } else {
      if (this.vz > 0) {
        this.z = Math.floor(nextZ + hw) - hw - 0.001;
      } else if (this.vz < 0) {
        this.z = Math.floor(nextZ - hw) + 1 + hw + 0.001;
      }
      this.vz = 0;
      this.knockVz = 0;
    }

    // Y axis
    const nextY = this.y + this.vy * dt;
    if (!this._collidesAt(this.x, nextY, this.z, curH)) {
      this.y = nextY;
      this.grounded = false;
    } else {
      if (this.vy <= 0) {
        this.y = Math.floor(nextY + 0.02) + 1;
        this.grounded = true;
      } else {
        this.y = Math.floor(nextY + curH - 0.02) - curH - 0.001;
      }
      this.vy = 0;
    }

    // Safety floor clamp
    if (this.y < 0.5) {
      this.y = this.world.getGroundY(this.x, this.z);
      this.vy = 0;
      this.grounded = true;
    }

    const horizSpeed = Math.hypot(this.vx, this.vz);
    this._syncVisuals(dt, horizSpeed);
    this._updateCamera(dt);
  }

  _syncVisuals(dt, horizSpeed = 0) {
    this.mesh.position.set(this.x, this.y, this.z);
    this.mesh.rotation.y = this.yaw;

    // Blink character briefly while invulnerable
    if (this.cameraMode === 'third') {
      this.mesh.visible = this.invulnTimer <= 0 || Math.floor(this.invulnTimer * 16) % 2 === 0;
    } else {
      this.mesh.visible = false;
    }

    // Crouch posture
    const targetScaleY = this.isSneaking ? 0.72 : 1.0;
    this.bodyGroup.scale.y += (targetScaleY - this.bodyGroup.scale.y) * Math.min(1, dt * 14 || 1);

    // Subtle walk cycle
    if (horizSpeed > 0.25 && this.grounded) {
      this.walkPhase += dt * horizSpeed * 2.2;
      const swing = Math.sin(this.walkPhase) * 0.45;
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
      this.leftArm.rotation.x = -swing * 0.7;
      this.rightArm.rotation.x = swing * 0.7;
    } else {
      this.leftLeg.rotation.x *= 0.8;
      this.rightLeg.rotation.x *= 0.8;
      this.leftArm.rotation.x *= 0.8;
      this.rightArm.rotation.x *= 0.8;
    }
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
    const upOffset = Math.max(1.1, PLAYER.thirdPersonHeight - sinPitch * 2.6);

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
