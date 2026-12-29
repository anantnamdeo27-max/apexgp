# APEX GP — 2026 Formula 1 3D Racing Simulator

A browser-based 3D Formula 1 racing simulator built with **Three.js**, **TypeScript**, **Vite**, and the **Web Audio API**.

**Play Live:** https://anantnamdeo27-max.github.io/apexgp/

## Features

- **2026 Formula 1 Spec Cars & Active Aero**
  - Sculpted 2026 dimensions (`1.90 m` width, `3.40 m` wheelbase, `770 kg` minimum weight).
  - Dual **Active Aero (`Z-Mode` / `X-Mode`)** — both front and rear wing flaps flatten on straights and snap closed under braking/cornering.
  - 50/50 hybrid power unit with **350 kW MGU-K**, Overtake boost, and braking regeneration.
  - No lower beam wing, in-washing sidepod wake control boards, flatter floor with high-expansion diffuser, vertical rear endplate LEDs, glowing carbon brake discs, and 18-inch Pirelli compound tires.
- **Full 2026 Grid — 11 Teams & 22 Drivers**
  - Includes **Audi Revolut F1 Team (`R26`)**, **Cadillac Formula 1 Team (`MAC-26`)**, McLaren (`MCL40`), Mercedes (`F1 W17`), Ferrari (`SF-26`), Red Bull Racing (`RB22`), Aston Martin (`AMR26`), Williams (`FW48`), Racing Bulls (`VCARB 03`), Alpine (`A526`), and Haas (`VF-26`).
  - Interactive 3D showroom turntable to preview liveries, helmets, T-cams, and driver/chassis ratings.
- **All 24 Real-World Calendar Circuits**
  - Scaled to real-world lengths (e.g., Spa `7.004 km`, Monza `5.793 km`, Monaco `3.337 km`), authentic track silhouettes, elevation profiles, banking, and Suzuka's crossover bridge.
  - Day, golden hour, dusk, and floodlit night environments with procedural GLSL sky shader, bump-mapped asphalt, kerbs, barriers, and post-processing bloom (`UnrealBloomPass`).
- **240Hz Sub-Stepped Physics, AI & FIA Rules**
  - Pacejka-inspired tire model with Soft/Medium/Hard compounds, temperature & wear, weight transfer, slipstream tow, and 8-speed seamless gearbox.
  - 3-sphere capsule car-to-car collisions with momentum transfer, yaw deflection, sparks, and tire smoke.
  - Pre-race **Formation Lap** (with optional skip via `Enter` / button), 5-red-light start sequence, sequential sector checkpoint validation, **`R` key track recovery** with brief ghost safety, and **FIA rules/flags** (Track Limits strikes & Black & White Flag, `+5s` penalties, Blue Flag, Yellow Flag).
- **Procedural V6 Turbo-Hybrid Audio Engine**
  - Web Audio synthesizer generating 4-stroke V6 firing harmonics, exhaust formants, turbo whistle, lift-off wastegate flutter, MGU-K electric whine, upshift/downshift pops, tire squeal, wind rush, kerb rumble, and race start tones.
- **Broadcast HUD & Cameras**
  - 4 cameras (`T-Cam Broadcast`, `Chase Cam`, `Cockpit Halo`, `Front Wing`), live timing tower, minimap with active-aero zones, G-force dot, shift LEDs, tire temps/wear, and chequered-flag classification with penalties applied.

## Controls

| Key | Action |
| --- | --- |
| `W` / `↑` | Throttle |
| `S` / `↓` / `Space` | Brake / Reverse |
| `A` `D` / `←` `→` | Steer |
| `E` | Toggle Active Aero (`X-Mode` / `Z-Mode`) |
| `Shift` / `F` | 350 kW Overtake Boost |
| `1` – `4` | ERS Mode (`Harvest` / `Balanced` / `Hotlap` / `Overtake`) |
| `Q` / `Z` | Shift Up / Down *(Manual Gearbox mode)* |
| `R` | Recover Car to Track *(with ghost safety)* |
| `Enter` | Skip Formation Lap |
| `C` | Switch Camera |
| `M` | Mute / Unmute Audio |
| `Esc` / `P` | Pause |

## Getting Started

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (default: `http://localhost:5173`).

### Production Build

```bash
npm run build
npm run preview
```

## Project Structure

```text
src/
├── main.ts                # Game loop, state machine, collisions, formation lap & FIA flags
├── style.css              # F1 broadcast-inspired UI styling
├── data/
│   ├── teams.ts           # 2026 11-team, 22-driver roster & performance stats
│   └── circuits.ts        # All 24 real-world calendar circuits & elevation profiles
├── engine/
│   ├── physics.ts         # 240Hz vehicle dynamics, Pacejka tires, active aero & checkpoints
│   ├── ai.ts              # Curvature-based racing line & overtaking AI
│   ├── carBuilder.ts      # Procedural 2026 3D F1 car rig
│   ├── trackBuilder.ts    # Spline track geometry, PBR textures & biome scenery
│   ├── scene.ts           # Renderer, GLSL sky shader, bloom & particle VFX
│   └── audio.ts           # Web Audio V6 turbo-hybrid synthesizer
└── ui/
    ├── menu.ts            # 3D paddock showroom, driver/car & 24-circuit selector
    └── hud.ts             # Timing tower, minimap, telemetry & race control alerts
```

## Disclaimer

APEX GP is a non-commercial, fan-made racing simulator. All Formula 1 team, driver, power unit, and circuit names are referenced for realism and educational purposes and remain the property of their respective owners.
