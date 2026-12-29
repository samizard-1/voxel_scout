// Voxel Scout entry point: Three.js scene, lighting, Web Audio SFX, HUD,
// Game Over / Restart loop, clamped dt <= 0.05, and read-only window.__GAME__.

import * as THREE from 'three';
import { BIOMES, COLORS, DEFAULT_SEED, PLAYER } from './config.js';
import { getBiomeAt, worldToChunk } from './world_math.js';
import { VoxelWorld } from './world.js';
import { PlayerController } from './player.js';
import { EntityManager } from './entities.js';
import { TouchControls } from './touch_controls.js';

class SoundFX {
  constructor() {
    this.ctx = null;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _tone(freqStart, freqEnd, duration, type = 'triangle', gainPeak = 0.08) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  _noise(duration, filterFreq = 800, filterType = 'lowpass', gainPeak = 0.08) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const sampleRate = this.ctx.sampleRate;
    const frameCount = Math.max(1, Math.floor(sampleRate * duration));
    const buffer = this.ctx.createBuffer(1, frameCount, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frameCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
  }

  playJump() {
    this._tone(240, 520, 0.12, 'triangle', 0.065);
  }

  playDoubleJump() {
    this._tone(520, 980, 0.14, 'sine', 0.08);
    setTimeout(() => this._tone(780, 1240, 0.14, 'triangle', 0.055), 40);
  }

  playDash() {
    this._tone(340, 140, 0.14, 'triangle', 0.06);
    this._noise(0.16, 1600, 'bandpass', 0.065);
  }

  playSmokeBomb() {
    this._tone(180, 65, 0.14, 'sine', 0.08);
    this._noise(0.32, 650, 'lowpass', 0.1);
  }

  playClimbStep() {
    this._tone(160, 230, 0.06, 'triangle', 0.035);
  }

  playMantle() {
    this._tone(280, 520, 0.11, 'triangle', 0.055);
  }

  playSplash() {
    this._tone(210, 95, 0.14, 'sine', 0.065);
    this._noise(0.22, 1100, 'bandpass', 0.08);
  }

  playWaterStep() {
    this._noise(0.09, 1750, 'bandpass', 0.045);
  }

  playWaterRunSkim() {
    this._tone(420, 620, 0.08, 'sine', 0.04);
    this._noise(0.11, 2400, 'highpass', 0.045);
  }

  playCollect() {
    this._tone(660, 880, 0.1, 'sine', 0.09);
    setTimeout(() => this._tone(880, 1320, 0.14, 'sine', 0.08), 65);
  }

  playSuspicious() {
    this._tone(440, 580, 0.14, 'triangle', 0.07);
  }

  playAlert() {
    this._tone(580, 880, 0.12, 'sawtooth', 0.075);
    setTimeout(() => this._tone(880, 1040, 0.18, 'sawtooth', 0.075), 110);
  }

  playTowerSpotted() {
    this._tone(520, 440, 0.22, 'sawtooth', 0.09);
    setTimeout(() => this._tone(780, 660, 0.28, 'triangle', 0.095), 90);
  }

  playFireballCast() {
    this._tone(320, 110, 0.2, 'sawtooth', 0.075);
    this._noise(0.22, 950, 'bandpass', 0.08);
  }

  playFireballImpact() {
    this._tone(160, 52, 0.22, 'triangle', 0.11);
    this._noise(0.2, 620, 'lowpass', 0.1);
  }

  playDamage() {
    this._tone(180, 75, 0.22, 'sawtooth', 0.11);
  }

  playGameOver() {
    this._tone(320, 220, 0.18, 'triangle', 0.1);
    setTimeout(() => this._tone(220, 130, 0.35, 'triangle', 0.1), 160);
  }
}

// --- Scene & Renderer ---
const canvasMount = document.getElementById('canvas-mount');
const scene = new THREE.Scene();
scene.background = new THREE.Color(COLORS.sky);
scene.fog = new THREE.Fog(COLORS.fog, 48, 92);

const camera = new THREE.PerspectiveCamera(
  62,
  window.innerWidth / window.innerHeight,
  0.1,
  175,
);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
canvasMount.appendChild(renderer.domElement);

// --- Bright Crisp Lighting ---
const hemiLight = new THREE.HemisphereLight(COLORS.hemiSky, COLORS.hemiGround, 1.05);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(COLORS.sun, 1.35);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 4;
sunLight.shadow.camera.far = 140;
const shadowExtent = 44;
sunLight.shadow.camera.left = -shadowExtent;
sunLight.shadow.camera.right = shadowExtent;
sunLight.shadow.camera.top = shadowExtent;
sunLight.shadow.camera.bottom = -shadowExtent;
sunLight.shadow.bias = -0.0005;
scene.add(sunLight);
scene.add(sunLight.target);

// --- Core Systems ---
const urlParams = new URLSearchParams(window.location.search);
const devConfig = window.__DEV_CONFIG__ || {};
const noEnemies =
  Boolean(devConfig.noEnemies) ||
  urlParams.has('no-enemies') ||
  urlParams.get('noEnemies') === '1' ||
  urlParams.get('noEnemies') === 'true';

const modeParam = (urlParams.get('mode') || '').toLowerCase();
const touchParam = urlParams.get('touch');
const isTouchMode =
  modeParam === 'mobile' || touchParam === '1' || touchParam === 'true'
    ? true
    : modeParam === 'desktop' || touchParam === '0' || touchParam === 'false'
      ? false
      : Boolean(window.matchMedia && window.matchMedia('(pointer: coarse) and (hover: none)').matches);

if (isTouchMode) {
  document.body.classList.add('touch-mode');
}

const sfx = new SoundFX();
const world = new VoxelWorld(scene, DEFAULT_SEED);
const entities = new EntityManager(scene, world, sfx, { noEnemies });
const player = new PlayerController(scene, camera, renderer.domElement, world, sfx, { isTouchMode });

let score = 0;
let gameOver = false;

function syncWorldStreaming() {
  world.update(
    player.x,
    player.z,
    (key, data) => entities.addChunkEntities(key, data),
    (key) => entities.removeChunkEntities(key),
  );
}

// Initial chunk population around spawn
syncWorldStreaming();
player.reset();

// --- HUD Elements ---
const elChunk = document.getElementById('hud-chunk');
const elBiome = document.getElementById('hud-biome');
const elScore = document.getElementById('hud-score');
const elHearts = document.getElementById('hud-hearts');
const elCamera = document.getElementById('hud-camera');
const elCameraCard = document.getElementById('hud-camera-card');
const elTouchControls = document.getElementById('touch-controls');
const elRotateOverlay = document.getElementById('rotate-overlay');
const elSneak = document.getElementById('hud-sneak');
const elStealthLabel = document.getElementById('hud-stealth-label');
const elStealthFill = document.getElementById('hud-stealth-fill');
const elStealthCard = document.getElementById('hud-stealth-card');
const elAbDJump = document.getElementById('ab-djump');
const elAbDash = document.getElementById('ab-dash');
const elAbDashText = document.getElementById('ab-dash-text');
const elAbSmoke = document.getElementById('ab-smoke');
const elAbSmokeText = document.getElementById('ab-smoke-text');
const elAbWaterRun = document.getElementById('ab-waterrun');
const elAbWaterRunText = document.getElementById('ab-waterrun-text');
const elTowerWarning = document.getElementById('hud-tower-warning');
const elRestartBtn = document.getElementById('btn-restart');
const elGameOverOverlay = document.getElementById('gameover-overlay');
const elGameOverScore = document.getElementById('gameover-score');
const elGameOverRestart = document.getElementById('btn-gameover-restart');

let portraitBlocked = false;
let touchControls = null;

if (isTouchMode) {
  touchControls = new TouchControls({
    mountEl: elTouchControls,
    rotateOverlayEl: elRotateOverlay,
    player,
    sfx,
    onOrientationChange: (blocked) => {
      portraitBlocked = blocked;
    },
  });
  portraitBlocked = touchControls.isPortrait();

  elCameraCard.addEventListener('click', (e) => {
    e.stopPropagation();
    sfx.unlock();
    player.toggleCameraMode();
    updateHud();
  });

  window.addEventListener(
    'pointerdown',
    () => {
      sfx.unlock();
    },
    { passive: true },
  );
  window.addEventListener(
    'touchstart',
    () => {
      sfx.unlock();
    },
    { passive: true },
  );
}

function restartGame() {
  sfx.unlock();
  score = 0;
  gameOver = false;
  elGameOverOverlay.classList.add('hidden');
  player.reset();
  syncWorldStreaming();
  entities.resetAll(world);
  updateHud();
}

elRestartBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  restartGame();
});
elGameOverRestart.addEventListener('click', (e) => {
  e.stopPropagation();
  restartGame();
});

renderer.domElement.addEventListener('click', () => {
  sfx.unlock();
  if (!gameOver && !isTouchMode) {
    player.requestPointerLock();
  }
});

window.addEventListener(
  'keydown',
  () => {
    sfx.unlock();
  },
  { passive: true },
);

function syncViewportSize() {
  const width = window.visualViewport ? window.visualViewport.width : window.innerWidth;
  const height = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  camera.aspect = width / Math.max(1, height);
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
}

window.addEventListener('resize', syncViewportSize);
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncViewportSize);
}

function updateHud() {
  const { cx, cz } = worldToChunk(player.x, player.z);
  const biomeKey = getBiomeAt(Math.floor(player.x), Math.floor(player.z), DEFAULT_SEED);
  const biomeName = (BIOMES[biomeKey] && BIOMES[biomeKey].name) || 'Meadow';

  elChunk.textContent = `Chunk (${cx}, ${cz})`;
  elBiome.textContent = biomeName;
  elScore.textContent = `${score}`;
  elCamera.textContent = isTouchMode
    ? player.cameraMode === 'third'
      ? '3rd'
      : '1st'
    : player.cameraMode === 'third'
      ? '3rd Person [C]'
      : '1st Person [C]';

  elSneak.classList.remove('active', 'climbing', 'wading', 'swimming', 'water-run');
  if (player.isClimbing || player.isMantling) {
    elSneak.textContent = 'CLIMB';
    elSneak.classList.add('climbing');
  } else if (player.waterState === 'water_running') {
    elSneak.textContent = 'WATER RUN';
    elSneak.classList.add('water-run');
  } else if (player.waterState === 'swimming') {
    elSneak.textContent = 'SWIM';
    elSneak.classList.add('swimming');
  } else if (player.waterState === 'wading') {
    elSneak.textContent = 'WADE';
    elSneak.classList.add('wading');
  } else {
    elSneak.textContent = 'SNEAK';
    elSneak.classList.toggle('active', player.isSneaking);
  }

  // Ninja ability readiness pills
  elAbDJump.classList.toggle('cooldown', player.airJumpsLeft <= 0);
  const dashOnCd = player.dashCooldown > 0.05;
  elAbDash.classList.toggle('cooldown', dashOnCd);
  elAbDashText.textContent = dashOnCd ? `Dash ${player.dashCooldown.toFixed(1)}s` : 'Dash [F]';

  const smokeOnCd = player.smokeCooldown > 0.05;
  elAbSmoke.classList.toggle('cooldown', smokeOnCd);
  elAbSmokeText.textContent = smokeOnCd ? `Smoke ${player.smokeCooldown.toFixed(1)}s` : 'Smoke [G]';

  if (elAbWaterRun && elAbWaterRunText) {
    const staminaPct = Math.round(
      Math.max(0, Math.min(1, player.waterRunStamina / PLAYER.waterRunMaxDuration)) * 100,
    );
    elAbWaterRun.classList.toggle('cooldown', staminaPct < 20);
    elAbWaterRun.classList.toggle(
      'water-active',
      player.waterState === 'water_running' || staminaPct < 99,
    );
    elAbWaterRunText.textContent =
      player.waterState === 'water_running'
        ? `Water Run ${staminaPct}%`
        : staminaPct < 99
          ? `Water Run ${staminaPct}%`
          : 'Water Run';
  }

  if (touchControls) {
    touchControls.syncState(player);
  }

  // Hearts display
  let heartsHtml = '';
  for (let i = 0; i < PLAYER.maxHearts; i++) {
    heartsHtml += i < player.hearts
      ? '<span class="heart full">&#9829;</span>'
      : '<span class="heart empty">&#9825;</span>';
  }
  elHearts.innerHTML = heartsHtml;

  // Stealth meter & state badge
  const pct = Math.round(entities.stealthMeter * 100);
  elStealthFill.style.width = `${pct}%`;

  elStealthCard.classList.remove('state-patrol', 'state-suspicious', 'state-alert');
  if (entities.stealthState === 'ALERT') {
    elStealthLabel.textContent = 'ALERT!';
    elStealthCard.classList.add('state-alert');
  } else if (entities.stealthState === 'SUSPICIOUS') {
    elStealthLabel.textContent = 'SUSPICIOUS';
    elStealthCard.classList.add('state-suspicious');
  } else {
    elStealthLabel.textContent = 'CLEAR';
    elStealthCard.classList.add('state-patrol');
  }

  if (elTowerWarning) {
    elTowerWarning.classList.toggle('hidden', !entities.towerAlertActive);
  }
}

// --- Read-Only Debug Hook ---
const gameDebug = {};
Object.defineProperties(gameDebug, {
  loadedChunks: { get: () => world.getLoadedChunkCount(), enumerable: true },
  npcCount: { get: () => entities.getNpcCount(), enumerable: true },
  towerCount: { get: () => entities.getTowerCount(), enumerable: true },
  towerAlert: { get: () => entities.towerAlertActive, enumerable: true },
  activeFireballs: { get: () => entities.getActiveFireballCount(), enumerable: true },
  noEnemies: { get: () => noEnemies, enumerable: true },
  collectibleCount: { get: () => entities.getCollectibleCount(), enumerable: true },
  playerPosition: {
    get: () => ({
      x: Number(player.x.toFixed(3)),
      y: Number(player.y.toFixed(3)),
      z: Number(player.z.toFixed(3)),
    }),
    enumerable: true,
  },
  playerChunk: {
    get: () => worldToChunk(player.x, player.z),
    enumerable: true,
  },
  cameraMode: { get: () => player.cameraMode, enumerable: true },
  hearts: { get: () => player.hearts, enumerable: true },
  score: { get: () => score, enumerable: true },
  stealthState: { get: () => entities.stealthState, enumerable: true },
  stealthMeter: { get: () => Number(entities.stealthMeter.toFixed(3)), enumerable: true },
  isSneaking: { get: () => player.isSneaking, enumerable: true },
  isClimbing: { get: () => player.isClimbing || player.isMantling, enumerable: true },
  isDashing: { get: () => player.isDashing, enumerable: true },
  waterState: { get: () => player.waterState || 'dry', enumerable: true },
  biome: {
    get: () => getBiomeAt(Math.floor(player.x), Math.floor(player.z), DEFAULT_SEED),
    enumerable: true,
  },
  elevation: { get: () => Math.floor(player.y), enumerable: true },
  waterCells: { get: () => world.getWaterCellCount(), enumerable: true },
  airJumpsLeft: { get: () => player.airJumpsLeft, enumerable: true },
  smokeCloudCount: { get: () => player.smokeClouds.length, enumerable: true },
  gameOver: { get: () => gameOver, enumerable: true },
  touchMode: { get: () => isTouchMode, enumerable: true },
  portraitBlocked: { get: () => portraitBlocked, enumerable: true },
  playerYaw: { get: () => Number(player.yaw.toFixed(4)), enumerable: true },
  playerFacingYaw: { get: () => Number(player.facingYaw.toFixed(4)), enumerable: true },
});
Object.freeze(gameDebug);
Object.defineProperty(window, '__GAME__', {
  value: gameDebug,
  writable: false,
  configurable: false,
  enumerable: true,
});

// --- Main Loop ---
let lastTime = performance.now();
let hudTimer = 0;

function animate(now) {
  requestAnimationFrame(animate);

  const rawDt = (now - lastTime) / 1000;
  lastTime = now;
  const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);

  const isPaused = gameOver || portraitBlocked;

  if (!isPaused) {
    player.update(dt, false);
    syncWorldStreaming();
    entities.update(
      dt,
      player,
      (points) => {
        score += points;
        updateHud();
      },
      false,
    );

    if (player.hearts <= 0) {
      gameOver = true;
      elGameOverScore.textContent = `Gold Collected: ${score}`;
      elGameOverOverlay.classList.remove('hidden');
      if (document.pointerLockElement === renderer.domElement) {
        document.exitPointerLock();
      }
      updateHud();
    }
  } else {
    player.update(dt, true);
    entities.update(dt, player, null, true);
  }

  world.updateWaterAnimation(entities.elapsed);

  // Keep directional sun shadow frustum centered on player
  sunLight.position.set(player.x + 28, player.y + 48, player.z + 22);
  sunLight.target.position.set(player.x, player.y, player.z);
  sunLight.target.updateMatrixWorld();

  renderer.render(scene, camera);

  hudTimer += dt;
  if (hudTimer >= 0.08) {
    hudTimer = 0;
    updateHud();
  }
}

updateHud();
requestAnimationFrame(animate);

// Register offline Service Worker on secure origins (HTTPS or localhost)
if ('serviceWorker' in navigator && !urlParams.has('no-sw') && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  });
}
