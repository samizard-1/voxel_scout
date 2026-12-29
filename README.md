# Voxel Scout

A zero-build, procedural 3D stealth-exploration game built with Vanilla ES Modules and Three.js.

**Play online:** https://samizard-1.github.io/voxel_scout/

## How to Start the Game

No build step or `npm install` is required. Serve the project directory over HTTP (required for ES modules) and open it in your browser:

```bash
python3 -m http.server 4173
```

Then open **http://localhost:4173/** in a modern desktop browser.

### Dev Server Options

For easier movement/animation testing without patrolling enemies, start the included dev server with `--no-enemies`:

```bash
python3 dev_server.py --no-enemies
# Optional custom port:
python3 dev_server.py --port 4174 --no-enemies
```

You can also disable enemies on any static server by appending `?no-enemies` to the URL.

> **Alternative:** Any static file server works (for example `npx serve .` or VS Code Live Server).

## Controls

| Input | Action |
| :--- | :--- |
| `W` `A` `S` `D` or Arrow keys | Move |
| Click canvas + Mouse | Look around (Pointer Lock) |
| `Q` / `E` | Turn camera left / right |
| `Space` | Jump |
| Hold `Shift` | Crouch / Sneak (reduces NPC vision range by 35%) |
| `C` | Toggle 3rd-person / 1st-person camera |
| **Restart** button | Reset position, hearts, and score |

## Gameplay Tips

- **Stay out of sight:** Patrolling scouts track line of sight ahead of them (`Blue` visor = patrolling, `Yellow` visor/diamond = suspicious, `Red` visor/diamond = alert/chasing). Use walls, hedges, pillars, and arches to break line of sight, or hold `Shift` to crouch/sneak and shrink their detection range.
- **Explore infinitely:** Terrain chunks stream automatically across biomes as you explore and collect floating gold cubes.

## Playing on Mobile (PWA & GitHub Pages)

Voxel Scout includes a separated **Mobile Touch Mode**, offline Service Worker (`sw.js`), locally vendored Three.js (`vendor/three.module.js`), and a Web App Manifest (`manifest.json`) using relative paths so it can be hosted for free on GitHub Pages.

### Hosting on GitHub Pages (Free HTTPS)

1. Push the repository to GitHub (`main` branch).
2. Open **Settings → Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**, pick **`main`** and **`/ (root)`**, and click **Save**.
4. Wait ~1 minute for it to publish at **`https://samizard-1.github.io/voxel_scout/`**.

### Installing on Your Phone

- **iPhone / iPad (iOS Safari):** Open the HTTPS URL in Safari → tap **Share** → **Add to Home Screen**. Rotate your phone sideways to play.
- **Android (Chrome):** Open the HTTPS URL in Chrome → tap the menu (**⋮**) → **Install app** (or **Add to Home screen**). It launches fullscreen in landscape.

### Mobile URL Flags (Testing)

- `?mode=mobile` — Force touch controls on a desktop browser.
- `?mode=desktop` — Force desktop keyboard/mouse mode on a touch device.
- `?no-sw` — Skip Service Worker registration while developing locally.

## Running Unit Tests

The deterministic world-generation and 3D line-of-sight occlusion math can be tested directly with Node.js:

```bash
node --test
```
