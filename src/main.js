// Voxel Scout entry point: Three.js scene, lighting, Web Audio SFX, HUD,
// Game Over / Restart loop, clamped dt <= 0.05, and read-only window.__GAME__.

import * as THREE from 'three';
import { BIOMES, COLORS, DEFAULT_SEED, PLAYER } from './config.js';
import { getBiomeAt, worldToChunk } from './world_math.js';
import { VoxelWorld } from './world.js';
import { PlayerController } from './player.js';
import { EntityManager } from './entities.js';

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

  playJump() {
    this._tone(240, 520, 0.12, 'triangle', 0.07);
  }

  playCollect() {
    this._tone(660, 880, 0.1, 'sine', 0.09);
    setTimeout(() => this._tone(880, 1320, 0.14, 'sine', 0.08), 65);
  }

  playTrapClick() {
    this._tone(190, 95, 0.07, 'square', 0.045);
  }

  playSuspicious() {
    this._tone(440, 580, 0.14, 'triangle', 0.07);
  }

  playAlert() {
    this._tone(580, 880, 0.12, 'sawtooth', 0.075);
    setTimeout(() => this._tone(880, 1040, 0.18, 'sawtooth', 0.075), 110);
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
scene.fog = new THREE.Fog(COLORS.fog, 30, 56);

const camera = new THREE.PerspectiveCamera(
  62,
  window.innerWidth / window.innerHeight,
  0.1,
  120,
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
sunLight.shadow.camera.far = 95;
const shadowExtent = 28;
sunLight.shadow.camera.left = -shadowExtent;
sunLight.shadow.camera.right = shadowExtent;
sunLight.shadow.camera.top = shadowExtent;
sunLight.shadow.camera.bottom = -shadowExtent;
sunLight.shadow.bias = -0.0005;
scene.add(sunLight);
scene.add(sunLight.target);

// --- Core Systems ---
const sfx = new SoundFX();
const world = new VoxelWorld(scene, DEFAULT_SEED);
const entities = new EntityManager(scene, world, sfx);
const player = new PlayerController(scene, camera, renderer.domElement, world, sfx);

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
const elSneak = document.getElementById('hud-sneak');
const elStealthLabel = document.getElementById('hud-stealth-label');
const elStealthFill = document.getElementById('hud-stealth-fill');
const elStealthCard = document.getElementById('hud-stealth-card');
const elRestartBtn = document.getElementById('btn-restart');
const elGameOverOverlay = document.getElementById('gameover-overlay');
const elGameOverScore = document.getElementById('gameover-score');
const elGameOverRestart = document.getElementById('btn-gameover-restart');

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
  if (!gameOver) {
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

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function updateHud() {
  const { cx, cz } = worldToChunk(player.x, player.z);
  const biomeKey = getBiomeAt(Math.floor(player.x), Math.floor(player.z), DEFAULT_SEED);
  const biomeName = (BIOMES[biomeKey] && BIOMES[biomeKey].name) || 'Meadow';

  elChunk.textContent = `Chunk (${cx}, ${cz})`;
  elBiome.textContent = biomeName;
  elScore.textContent = `${score}`;
  elCamera.textContent = player.cameraMode === 'third' ? '3rd Person [C]' : '1st Person [C]';
  elSneak.classList.toggle('active', player.isSneaking);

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
}

// --- Read-Only Debug Hook ---
const gameDebug = {};
Object.defineProperties(gameDebug, {
  loadedChunks: { get: () => world.getLoadedChunkCount(), enumerable: true },
  npcCount: { get: () => entities.getNpcCount(), enumerable: true },
  trapCount: { get: () => entities.getTrapCount(), enumerable: true },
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
  gameOver: { get: () => gameOver, enumerable: true },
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

  if (!gameOver) {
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

  // Keep directional sun shadow frustum centered on player
  sunLight.position.set(player.x + 22, player.y + 36, player.z + 18);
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
