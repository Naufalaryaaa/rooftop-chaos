# Rooftop Sumo (Rooftop Chaos)

Playable 3D active-ragdoll Sumo wrestling browser game built with **Three.js**, **Rapier3D**, **TypeScript**, **Vite**, and custom **Blender 5.3** procedural 3D assets.

## Features
- **7-Body Active-Ragdoll Sumo Physics:** Semi-implicit angular PD springs, grounded human gravity (`-32 m/s²`), zero balloon bounce, hit-stagger (`OLENG!`), heavy concrete knockdowns, and 2-stage clumsy get-ups.
- **4-Style Sumo Combat:** Sweeping *Harite* slap, rising palm uppercut, low-squat double-palm *Tsuppari*, charged *Megaton Haymaker*, bear-hug grapple, overhead hoist, throw, dash, jump, and mid-air belly-flop dive.
- **Custom Blender 5.3 Assets:** Sculpted realistic human Sumo wrestler (`sumo_fighter.glb`) with 19-bone humanoid rig & layered silk *mawashi*, plus a 20m × 16m apartment rooftop arena (`apartment_rooftop.glb`) with a painted traditional Sumo *Dohyo* ring.
- **Zero-Asset Web Audio:** Procedural *taiko* drum start, open-palm slaps, heavy concrete thuds, and victory fanfare.

## Controls
- `WASD` / Arrow Keys — Move
- `Left Click` / `J` / `F` — Slap Combo (3rd hit = double-palm *Tsuppari*; Hold = heavy *Haymaker*)
- `Right Click` / `E` / `K` — Hold to Bear-Hug & Hoist overhead
- `Left Click` / `J` / `Q` / `SPACE` (while grabbing) — Throw toward rooftop edge
- `Shift` / `C` — Jump (press Attack in mid-air for Flying Belly-Flop Dive)
- `SPACE` — Hold & release to Sumo *Tachiai* Dash
- `F` — Hold to guard, tap on hit for Perfect Parry
- `Q` / `X` — Ultimate *Shiko* stomp (needs full Rage)
- `ESC` — Pause
- `R` — Reset round

## Game Modes
Tournament (first to 3), Survival (KO streak), and 1v1 Duel, with falling power-ups and rooftop chaos events.

See [HANDOFF.md](HANDOFF.md) for code structure, open issues, and next steps.

## Run Locally
```bash
npm install
npm run dev
```

## Build
```bash
npm run build
```
