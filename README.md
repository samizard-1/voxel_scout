# Voxel Scout

A zero-build, procedural 3D stealth-exploration game built with Vanilla ES Modules and Three.js.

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

- **Stay out of sight:** Patrolling scouts project translucent vision cones onto the ground (`Teal` = patrolling, `Yellow` = suspicious, `Red` = alert/chasing). Use walls, hedges, pillars, and arches to break line of sight, or hold `Shift` to shrink their detection range.
- **Watch trap telegraphs:** Spike pads pulse amber for 1 second before extending, and laser beams flash briefly before activating.
- **Explore infinitely:** Terrain chunks stream automatically across Meadow, Sunlit Ruins, and Warm Canyon biomes as you explore and collect floating gold cubes.

## Running Unit Tests

The deterministic world-generation and 3D line-of-sight occlusion math can be tested directly with Node.js:

```bash
node --test
```
