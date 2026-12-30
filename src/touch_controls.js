// Isolated multi-touch controls & orientation manager for mobile play.
// Mounted ONLY when touch mode is active; PC desktop mode never initializes this.

const STICK_DEADZONE = 0.14;
const STICK_SATURATE_RATIO = 0.82;
const STICK_MAX_OFFSET_PX = 42;
const LOOK_SENSITIVITY = 0.0055;

function safeSetCapture(el, pointerId) {
  if (!el || typeof el.setPointerCapture !== 'function') return;
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // Synthetic pointer events in automated browsers may reject capture
  }
}

function safeReleaseCapture(el, pointerId) {
  if (!el || typeof el.releasePointerCapture !== 'function') return;
  try {
    if (el.hasPointerCapture && el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore release errors for synthetic or already-released pointers
  }
}

export class TouchControls {
  constructor({ mountEl, rotateOverlayEl, player, sfx, onOrientationChange }) {
    this.mountEl = mountEl;
    this.rotateOverlayEl = rotateOverlayEl;
    this.player = player;
    this.sfx = sfx;
    this.onOrientationChange = onOrientationChange || (() => {});

    this.stickPointerId = null;
    this.stickOriginX = 0;
    this.stickOriginY = 0;

    this.lookPointerId = null;
    this.lookLastX = 0;
    this.lookLastY = 0;

    this.jumpPointerId = null;
    this.sneakPointerId = null;
    this.sneakLastX = 0;
    this.sneakLastY = 0;

    this._landscapeAttempted = false;
    this._portraitBlocked = false;

    this._buildUI();
    this._bindEvents();
    this.updateOrientation();
  }

  _buildUI() {
    this.mountEl.innerHTML = '';

    // Right-half drag-to-look zone (sits behind action buttons)
    this.lookZone = document.createElement('div');
    this.lookZone.id = 'touch-look-zone';
    this.lookZone.className = 'touch-look-zone';
    this.mountEl.appendChild(this.lookZone);

    // Left-half virtual thumbstick zone
    this.stickZone = document.createElement('div');
    this.stickZone.id = 'touch-stick-zone';
    this.stickZone.className = 'touch-stick-zone';

    this.stickBase = document.createElement('div');
    this.stickBase.className = 'touch-stick-base';
    this.stickKnob = document.createElement('div');
    this.stickKnob.className = 'touch-stick-knob';
    this.stickBase.appendChild(this.stickKnob);
    this.stickZone.appendChild(this.stickBase);
    this.mountEl.appendChild(this.stickZone);

    // Bottom-right action button cluster
    this.actionsEl = document.createElement('div');
    this.actionsEl.id = 'touch-actions';
    this.actionsEl.className = 'touch-actions';

    this.btnDash = document.createElement('button');
    this.btnDash.id = 'btn-touch-dash';
    this.btnDash.type = 'button';
    this.btnDash.className = 'touch-btn touch-btn-dash';
    this.btnDash.setAttribute('aria-label', 'Dash');
    this.btnDash.textContent = 'Dash';

    this.btnSmoke = document.createElement('button');
    this.btnSmoke.id = 'btn-touch-smoke';
    this.btnSmoke.type = 'button';
    this.btnSmoke.className = 'touch-btn touch-btn-smoke';
    this.btnSmoke.setAttribute('aria-label', 'Smoke Bomb');
    this.btnSmoke.textContent = 'Smoke';

    this.btnSneak = document.createElement('button');
    this.btnSneak.id = 'btn-touch-sneak';
    this.btnSneak.type = 'button';
    this.btnSneak.className = 'touch-btn touch-btn-sneak';
    this.btnSneak.setAttribute('aria-label', 'Hold to Sneak');
    this.btnSneak.innerHTML = '<span>Sneak</span><small>hold / drag</small>';

    this.btnJump = document.createElement('button');
    this.btnJump.id = 'btn-touch-jump';
    this.btnJump.type = 'button';
    this.btnJump.className = 'touch-btn touch-btn-jump';
    this.btnJump.setAttribute('aria-label', 'Jump or Hold to Climb');
    this.btnJump.innerHTML = '<span>Jump</span><small>hold climb</small>';

    this.actionsEl.append(this.btnSmoke, this.btnDash, this.btnSneak, this.btnJump);
    this.mountEl.appendChild(this.actionsEl);
  }

  _syncLookActive() {
    if (typeof this.player.setVirtualLookActive === 'function') {
      this.player.setVirtualLookActive(this.lookPointerId !== null || this.sneakPointerId !== null);
    }
  }

  _bindEvents() {
    const preventContext = (e) => e.preventDefault();
    this.mountEl.addEventListener('contextmenu', preventContext);
    this.mountEl.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

    const onFirstGesture = () => {
      if (this.sfx) this.sfx.unlock();
      if (!this._landscapeAttempted) {
        this._landscapeAttempted = true;
        this.tryLockLandscape();
      }
    };
    this.mountEl.addEventListener('pointerdown', onFirstGesture, { passive: true });

    // --- Virtual Thumbstick (left half) ---
    this.stickZone.addEventListener('pointerdown', (e) => {
      if (this.stickPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.stickPointerId = e.pointerId;
      safeSetCapture(this.stickZone, e.pointerId);

      // Center movement around the visible stick base center
      const rect = this.stickBase.getBoundingClientRect();
      this.stickOriginX = rect.left + rect.width * 0.5;
      this.stickOriginY = rect.top + rect.height * 0.5;
      this.stickBase.classList.add('active');
      this._updateStick(e.clientX, e.clientY);
    });

    this.stickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointerId) return;
      e.preventDefault();
      this._updateStick(e.clientX, e.clientY);
    });

    const releaseStick = (e) => {
      if (e.pointerId !== this.stickPointerId) return;
      safeReleaseCapture(this.stickZone, e.pointerId);
      this.stickPointerId = null;
      this.stickBase.classList.remove('active');
      this.stickKnob.style.transform = 'translate(0px, 0px)';
      this.player.setVirtualMove(0, 0);
    };
    this.stickZone.addEventListener('pointerup', releaseStick);
    this.stickZone.addEventListener('pointercancel', releaseStick);
    this.stickZone.addEventListener('lostpointercapture', releaseStick);

    // --- Right-half Drag-to-Look ---
    this.lookZone.addEventListener('pointerdown', (e) => {
      if (this.lookPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.lookPointerId = e.pointerId;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      this._syncLookActive();
      safeSetCapture(this.lookZone, e.pointerId);
    });

    this.lookZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.lookLastX;
      const dy = e.clientY - this.lookLastY;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      this.player.applyLookDelta(dx, dy, LOOK_SENSITIVITY);
    });

    const releaseLook = (e) => {
      if (e.pointerId !== this.lookPointerId) return;
      safeReleaseCapture(this.lookZone, e.pointerId);
      this.lookPointerId = null;
      this._syncLookActive();
    };
    this.lookZone.addEventListener('pointerup', releaseLook);
    this.lookZone.addEventListener('pointercancel', releaseLook);
    this.lookZone.addEventListener('lostpointercapture', releaseLook);

    // --- Jump / Double-Jump / Hold-to-Climb ---
    this.btnJump.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.sfx) this.sfx.unlock();
      this.jumpPointerId = e.pointerId;
      safeSetCapture(this.btnJump, e.pointerId);
      this.btnJump.classList.add('pressed');
      this.player.triggerJump();
      this.player.setVirtualJumpHeld(true);
    });

    const releaseJump = (e) => {
      if (e.pointerId !== this.jumpPointerId) return;
      safeReleaseCapture(this.btnJump, e.pointerId);
      this.jumpPointerId = null;
      this.btnJump.classList.remove('pressed');
      this.player.setVirtualJumpHeld(false);
    };
    this.btnJump.addEventListener('pointerup', releaseJump);
    this.btnJump.addEventListener('pointercancel', releaseJump);
    this.btnJump.addEventListener('lostpointercapture', releaseJump);

    // --- Sneak (Hold to crouch + drag while held to pan camera) ---
    this.btnSneak.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.sfx) this.sfx.unlock();
      this.sneakPointerId = e.pointerId;
      this.sneakLastX = e.clientX;
      this.sneakLastY = e.clientY;
      this._syncLookActive();
      safeSetCapture(this.btnSneak, e.pointerId);
      this.btnSneak.classList.add('pressed');
      this.player.setVirtualSneakHeld(true);
    });

    this.btnSneak.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.sneakPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.sneakLastX;
      const dy = e.clientY - this.sneakLastY;
      this.sneakLastX = e.clientX;
      this.sneakLastY = e.clientY;
      this.player.applyLookDelta(dx, dy, LOOK_SENSITIVITY);
    });

    const releaseSneak = (e) => {
      if (e.pointerId !== this.sneakPointerId) return;
      safeReleaseCapture(this.btnSneak, e.pointerId);
      this.sneakPointerId = null;
      this._syncLookActive();
      this.btnSneak.classList.remove('pressed');
      this.player.setVirtualSneakHeld(false);
    };
    this.btnSneak.addEventListener('pointerup', releaseSneak);
    this.btnSneak.addEventListener('pointercancel', releaseSneak);
    this.btnSneak.addEventListener('lostpointercapture', releaseSneak);

    // --- Shadow Dash ---
    this.btnDash.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.sfx) this.sfx.unlock();
      this.btnDash.classList.add('pressed');
      this.player.triggerDash();
    });
    const releaseDash = () => this.btnDash.classList.remove('pressed');
    this.btnDash.addEventListener('pointerup', releaseDash);
    this.btnDash.addEventListener('pointercancel', releaseDash);

    // --- Smoke Bomb ---
    this.btnSmoke.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.sfx) this.sfx.unlock();
      this.btnSmoke.classList.add('pressed');
      this.player.triggerSmoke();
    });
    const releaseSmoke = () => this.btnSmoke.classList.remove('pressed');
    this.btnSmoke.addEventListener('pointerup', releaseSmoke);
    this.btnSmoke.addEventListener('pointercancel', releaseSmoke);

    // --- Rotate overlay tap-to-lock (Android fullscreen + orientation lock) ---
    if (this.rotateOverlayEl) {
      this.rotateOverlayEl.addEventListener('pointerdown', () => {
        if (this.sfx) this.sfx.unlock();
        this.tryLockLandscape();
      });
    }

    // --- Orientation listeners ---
    this._onResize = () => this.updateOrientation();
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onResize);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this._onResize);
    }

    window.addEventListener('blur', () => this.resetActivePointers());
  }

  _updateStick(clientX, clientY) {
    const rawDx = clientX - this.stickOriginX;
    const rawDy = clientY - this.stickOriginY;
    const dist = Math.hypot(rawDx, rawDy);
    const clampedDist = Math.min(dist, STICK_MAX_OFFSET_PX);
    const angle = Math.atan2(rawDy, rawDx);

    const knobX = Math.cos(angle) * clampedDist;
    const knobY = Math.sin(angle) * clampedDist;
    this.stickKnob.style.transform = `translate(${knobX}px, ${knobY}px)`;

    const rawNorm = dist / STICK_MAX_OFFSET_PX;
    if (rawNorm <= STICK_DEADZONE) {
      this.player.setVirtualMove(0, 0);
      return;
    }

    const scaled = Math.min(1, (rawNorm - STICK_DEADZONE) / (STICK_SATURATE_RATIO - STICK_DEADZONE));
    const normX = Math.cos(angle) * scaled;
    const normY = Math.sin(angle) * scaled;
    // Screen Y grows downward, so negate for +forward
    this.player.setVirtualMove(normX, -normY);
  }

  resetActivePointers() {
    this.stickPointerId = null;
    this.lookPointerId = null;
    this.jumpPointerId = null;
    this.sneakPointerId = null;
    this._syncLookActive();

    this.stickBase.classList.remove('active');
    this.stickKnob.style.transform = 'translate(0px, 0px)';
    this.btnJump.classList.remove('pressed');
    this.btnSneak.classList.remove('pressed');
    this.btnDash.classList.remove('pressed');
    this.btnSmoke.classList.remove('pressed');

    this.player.clearVirtualInputs();
  }

  tryLockLandscape() {
    try {
      const root = document.documentElement;
      if (!document.fullscreenElement && typeof root.requestFullscreen === 'function') {
        const fsRes = root.requestFullscreen({ navigationUI: 'hide' });
        if (fsRes && typeof fsRes.then === 'function') {
          fsRes
            .then(() => {
              this._lockOrientation();
            })
            .catch(() => {
              this._lockOrientation();
            });
          return;
        }
      }
    } catch {
      // Fullscreen may be unsupported (e.g. iOS Safari)
    }
    this._lockOrientation();
  }

  _lockOrientation() {
    try {
      if (window.screen && window.screen.orientation && typeof window.screen.orientation.lock === 'function') {
        const res = window.screen.orientation.lock('landscape');
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      }
    } catch {
      // Orientation lock unsupported (e.g. iOS Safari / desktop browsers)
    }
  }

  isPortrait() {
    const w = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    return h > w;
  }

  updateOrientation() {
    const portrait = this.isPortrait();
    if (this.rotateOverlayEl) {
      this.rotateOverlayEl.classList.toggle('hidden', !portrait);
    }
    if (portrait !== this._portraitBlocked) {
      this._portraitBlocked = portrait;
      if (portrait) {
        this.resetActivePointers();
      }
      this.onOrientationChange(portrait);
    } else if (portrait) {
      this.resetActivePointers();
    }
  }

  syncState(player) {
    // Dash cooldown display
    const dashOnCd = player.dashCooldown > 0.05;
    this.btnDash.classList.toggle('cooldown', dashOnCd);
    this.btnDash.textContent = dashOnCd ? `${player.dashCooldown.toFixed(1)}s` : 'Dash';

    // Smoke cooldown display
    const smokeOnCd = player.smokeCooldown > 0.05;
    this.btnSmoke.classList.toggle('cooldown', smokeOnCd);
    this.btnSmoke.textContent = smokeOnCd ? `${player.smokeCooldown.toFixed(1)}s` : 'Smoke';

    // Sneak active highlight
    this.btnSneak.classList.toggle('active', player.isSneaking || player.virtualSneakHeld);

    // Jump climb / double-jump indicator
    this.btnJump.classList.toggle('climbing', player.isClimbing || player.isMantling);
    this.btnJump.classList.toggle('air-ready', !player.grounded && player.airJumpsLeft > 0);
  }
}
