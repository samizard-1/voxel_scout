# Voxel Scout — Project Plan

## 1. Concept & Visual Direction

* **Genre:** Blocky, procedural 3D stealth-exploration game.
* **Look & Feel:** Minecraft-like blocky geometry with bright, clean, high-contrast colors (lush meadow greens, warm sandstone, crisp sky blue, coral/amber hazard accents). Fun and readable—never dark, muddy, or wacky.
* **Lighting:** Bright sky background with matching distance fog, `THREE.HemisphereLight`, and a warm `THREE.DirectionalLight` casting crisp shadows.
* **Zero External Assets:** All terrain, cover, traps, collectibles, and NPCs are built procedurally from box primitives / `THREE.InstancedMesh`. Audio uses the Web Audio API for subtle procedural SFX (jump, trap click, alert chime).

## 2. Tech Stack

* **Runtime:** Vanilla ES Modules in the browser + **Three.js `0.170.0`** via `<script type="importmap">` (`https://unpkg.com/three@0.170.0/build/three.module.js`).
* **Build System:** None (no bundler, no `npm install`).
* **Unit Testing:** Node.js built-in test runner (`node --test`) for pure math and occlusion logic.

## 3. File Structure

| File | Responsibility |
| :--- | :--- |
| `index.html` | Three.js CDN import map, inline SVG data-URI favicon, canvas mount, and minimal HUD overlay (chunk coords, score, stealth meter, hearts, controls hint, Restart button). |
| `src/config.js` | Centralized tunable constants: `CHUNK_SIZE = 16`, `RENDER_RADIUS = 2` (5×5 chunks), `BLOCK_SIZE = 1`, color palette, player speeds, NPC vision range/FOV, trap timings. |
| `src/world_math.js` | Pure deterministic JS (no DOM/Three.js imports): seeded 2D noise terrain heights (0–5 blocks), biome tints, cover/obstacle generation, trap/collectible/NPC spawn coordinates, `getBlockAt()`, and 3D grid DDA `hasLineOfSight()`. |
| `src/world.js` | Streaming chunk manager: mounts chunks within `RENDER_RADIUS`, disposes chunks outside `RENDER_RADIUS + 1`, renders blocks via `THREE.InstancedMesh` + `setColorAt`, exposes `isSolid(x, y, z)`. |
| `src/player.js` | Character controller: WASD/Arrows movement, Pointer Lock mouse look + Q/E keyboard turn fallback, Space jump, Shift sneak, `C` camera toggle (3rd-person default / 1st-person), and AABB solid-block collision. |
| `src/entities.js` | Timed traps, collectible gold cubes, and patrolling stealth NPCs with ground-projected vision cones and 3-stage detection. |
| `src/main.js` | Scene/lighting setup, HUD binding, Web Audio SFX, Game Over/Restart loop, `requestAnimationFrame` with clamped `dt <= 0.05`, and read-only `window.__GAME__` debug hook. |
| `tests/world_math.test.mjs` | Node unit tests for deterministic chunk generation, terrain height bounds, and `hasLineOfSight()` open vs. occluded cases. |

## 4. Core Mechanics Specification

### Procedural World & Obstacles

* **Streaming:** Chunks load automatically as the player crosses chunk boundaries and unload when farther than `RENDER_RADIUS + 1` chunks away.
* **Biomes:** Smooth terraced heights (0–5 blocks) tinted by region (meadow, sunlit ruins, warm canyon).
* **Cover & Obstacles:** Deterministic placement of low walls, cover pillars, hedges, and arches that break sightlines while preserving walkable paths.

### Player Controls & Physics

* **Move:** `WASD` or Arrow keys.
* **Look:** Click canvas for Pointer Lock mouse look; `Q`/`E` rotate camera left/right as a keyboard fallback.
* **Jump & Sneak:** `Space` to jump; hold `Shift` to crouch/sneak (slower speed, lower eye height, reduces NPC detection range by 35%).
* **Camera:** Press `C` to toggle between smooth 3rd-person follow (default) and 1st-person view.
* **Collision:** Axis-aligned bounding box (AABB) collision against `world.isSolid(x, y, z)`.

### Traps & Collectibles

* **Timed Spike Pads:** Bright warning tile pulses amber for 1.0s before spikes extend for 1.5s. Touching extended spikes deals 1 heart of damage + knockback.
* **Sweeping Laser Beams:** Glowing coral/magenta beam between two blocky emitters that toggles on/off on a clear repeating cycle. Touching an active beam deals 1 heart of damage.
* **Collectibles:** Floating, rotating bright gold cubes placed near traps or patrol routes to reward exploration.

### Stealth NPCs (Eye-Range & Occlusion)

* **Visuals:** Blocky scout figures (torso, head, bright visor/eyes showing facing direction) patrolling 2–4 connected walkable waypoints per chunk.
* **Vision Cone:** Semi-transparent flat cone mesh projected slightly above the ground in front of each NPC so eye-range is immediately readable.
* **3-Stage Detection (per frame):**
  1. Distance to player `<=` effective eye-range (reduced 35% if player is sneaking).
  2. Angle between NPC forward vector and player `<=` half-FOV (65° total FOV).
  3. `hasLineOfSight(npcEye, playerPos, isSolid)` returns `true` (unobstructed by terrain or cover blocks).
* **States:**
  * `PATROL` (teal/green cone): Moves along waypoints.
  * `SUSPICIOUS` (yellow cone): Fills stealth alert meter over \~0.8s while player stays in view; drains when hidden.
  * `ALERT` (red cone): Chases toward last seen position; catching the player deals damage or triggers Game Over.

## 5. Implementation Milestones

1. **Milestone 1 — Pure Math & Tests:** Implement `src/config.js`, `src/world_math.js`, and `tests/world_math.test.mjs`. Run `node --test` and confirm all tests pass.
2. **Milestone 2 — Playable 3D Game:** Implement `src/world.js`, `src/player.js`, `src/entities.js`, `src/main.js`, and `index.html`.
3. **Milestone 3 — Verification:** Serve locally via `python3 -m http.server 4173`, verify in the built-in browser with zero console errors, confirm `window.__GAME__.loadedChunks > 0`, test keyboard movement and `C` camera toggle, and capture a screenshot confirming terrain, traps, and NPC vision cones render cleanly.