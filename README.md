# Emberfall Survival

A small, original 2D survival game that runs offline in a desktop browser
from static files. No network requests, no dependencies, no build tools
beyond Node.js to regenerate the static files.

Gather wood, berries, and stone during the day. Eat berries to keep hunger
up. Build a campfire for warmth and light, and log walls for a little
protection. When night falls, wolves hunt you — fight them off with your axe
or stay close to the fire. Survive as many days as you can.

## How to run

```bash
node main.ts
```

This writes `game/index.html`, `game/style.css`, and `game/game.js`.
Then open `game/index.html` in a desktop browser (double-click it, or serve
the folder with any static file server). Everything runs locally and offline.

## Controls

| Action | Keys |
| --- | --- |
| Move | WASD or arrow keys |
| Gather / attack | E, Space, or mouse click |
| Eat berries | Q |
| Build campfire (5 wood + 2 stone) | B or 1 |
| Build wall (3 wood) | V or 2 |
| Pause | P |
| Restart after game over | R or click |

## Gameplay notes

- Health and hunger are shown top-left, with a small inventory panel under
  them. Hunger drains over time; at zero hunger your health drains too.
- Trees give wood, berry bushes give berries (they regrow), and rocks give
  stone. Walk close and press E or click to gather.
- The day/night cycle is shown top-right. Night brings darkness and wolves;
  campfires give light, slow wolves nearby, and slowly heal you.
- Wolves bite for damage; swing your axe to drive them off.

## Layout

- `main.ts` — build entry point; `node main.ts` regenerates everything in `game/`.
- `game/` — the static game (`index.html`, `style.css`, `game.js`).
- `screenshots/` — screenshots of the running game.
- `vendor/makefun-game.ts` — a small local shim used by the build (name/banner
  helpers only), written for this repo.
- `LICENSE` — MIT license.
