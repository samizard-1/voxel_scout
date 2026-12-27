# AGENTS.md — Guidelines for Antigravity

## 1. Credit-Saving Rules

* **Follow `PLAN.md` directly:** Do not spend turns debating frameworks, suggesting alternative architectures, or introducing bundlers/build tools.
* **Work milestone by milestone:** Complete Milestone 1 (pure math + unit tests) and verify it passes before writing rendering code.
* **Keep edits scoped:** On follow-up changes, edit only the specific module(s) involved instead of rewriting unrelated files.
* **Prefer Node tests over browser loops:** Validate terrain math, chunk determinism, trap placement, and line-of-sight occlusion with `node --test` before launching the browser.

## 2. Hard Technical Guardrails

* **Zero-build browser setup:** Use the Three.js CDN `<script type="importmap">` in `index.html`. Never run `npm install` or add Vite/Webpack/TypeScript compile steps unless explicitly asked.
* **Pure math isolation:** Keep `src/world_math.js` free of Three.js and DOM imports so Node can import and test it directly.
* **No external assets:** Do not reference external textures, `.glb`/`.obj` models, or audio files. Generate all visuals from Three.js primitives/`InstancedMesh` and all audio via Web Audio API.
* **Clean console:** Include an inline SVG data-URI favicon (`data:image/svg+xml,...`) in `index.html` to prevent `/favicon.ico` 404 console errors.
* **Memory & frame stability:**
  * Clamp frame delta time (`dt = Math.min(rawDt, 0.05)`) to prevent tunneling or physics spikes on tab switches.
  * Dispose chunk `InstancedMesh` geometries/materials when unloading out-of-range chunks.
* **Automated-test friendly controls:** Always support keyboard turning (`Q`/`E`) in addition to Pointer Lock mouse look so automated browser checks can test movement and camera rotation without Pointer Lock.

## 3. Verification Protocol

1. Run `node --test` after any change to `src/config.js` or `src/world_math.js`.
2. Serve the project with `python3 -m http.server 4173` (or another free port) and open it in the built-in browser.
3. Verify:
   * Zero console errors or uncaught exceptions.
   * `window.__GAME__.loadedChunks > 0` and `window.__GAME__.npcCount >= 0`.
   * Player position updates on keyboard movement (`W`/`A`/`S`/`D`) and camera mode switches cleanly on `C`.
4. Capture **one** verification screenshot once the scene is loaded to confirm bright blocky terrain, traps, and visible NPC vision cones render properly. Do not take redundant screenshots unless fixing a visual bug.

## 4. Aesthetic & Gameplay Consistency

* Keep colors bright, crisp, and high-contrast—avoid dark/foggy horror lighting or overly saturated neon clutter.
* Keep proportions clean and blocky (Minecraft-inspired), not goofy or exaggerated.
* Every hazard and stealth mechanic must have a clear visual telegraph (amber warning pulse before spikes extend, visible translucent vision cones on NPCs, clear HUD alert state).