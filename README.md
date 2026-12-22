# Comet Kart — Starlight Speedway

[![make.fun](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/ck38382/makefun-comet-kart/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600/leaderboard)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/ck38382/makefun-comet-kart/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)

A top-down 2D kart racer in plain canvas and ES modules — no build step, no
libraries, no network requests, no external assets. Eight karts line up on the
Starlight Speedway grid for 3 laps around a lake, past the grandstand, through
an S-bend and a hairpin. Grab item boxes, drift the corners, and cross the
finish line first.

## Features

- 8-kart starting grid with countdown lights, 3 laps, live position (1st–8th),
  lap counter, race clock, best lap, minimap, speedometer and standings tower.
- Item boxes that respawn, with position-weighted items: **Solar Boost**,
  **Bubble Shield**, **Sticky Jam** traps and the invincible **Comet Star**.
  Rival karts pick up and use items too.
- Drift with charge → mini-boost on release, off-track grass slowdown,
  kart-to-kart bumps, spin-outs, skid marks, dust, boost flames, screen shake
  and confetti on the podium.
- AI rivals follow the racing line, brake for corners and rubber-band gently,
  so a clean drive with smart item use can take the win from 5th on the grid.
- Fully synthesized WebAudio sound: engine hum that tracks speed, countdown
  beeps, pickups, boosts, lap jingles and a finish fanfare. No audio files.
- Deterministic screenshot scenes via `?shot=start|play|finish|title&seed=1`.

## Controls

| Input | Action |
| --- | --- |
| W A S D / arrow keys | accelerate, brake/reverse, steer |
| Shift + steer | drift (release after charging for a mini-boost) |
| Space, or click the item slot | use item |
| Hold mouse | steer toward the pointer (with throttle) |
| Enter / click button | start race, race again |
| R | reset to track |
| P / Esc | pause |
| M | mute |

## Run it

```sh
node serve.ts          # serves game/ on http://localhost:8080
```

Or open `game/index.html` through any static HTTP server. To package the
make.fun entry locally:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Layout

- `game/index.html` + `game/src/` — the game (`main.js` race logic and HUD,
  `track.js` spline circuit and progress math, `render.js` scenery and karts,
  `audio.js` synthesized sound).
- `main.ts` — copies `game/` and `screenshots/` to the output dir and writes
  `dossier.json` via the vendored make.fun library.
- `serve.ts` — tiny static server for local play.
- `screenshots/` — rendered from the game itself via the `?shot=` scenes.
- `shots.json` — the screenshot scene list.

## Driving tips

- You start 5th. The bottom straight and the east sweeper are where Solar
  Boosts pay off; save Sticky Jam for the hairpin exit, where the pack bunches.
- Drift the hairpin and the top S-bend: hold Shift while steering until the
  sparks turn gold, then release for the mini-boost.
- Items get stronger the further back you are — a Comet Star from 8th is a
  genuine comeback, and a Bubble Shield is worth holding in 1st.
- Grass caps your speed hard. If you spin into the infield, R puts you back
  on the racing line facing the right way.

Built for make.fun — join via https://make.fun/r/zbx5kpnn
