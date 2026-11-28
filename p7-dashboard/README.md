# OrbitalShield · React space console

OrbitalShield is a focused React + Vite + Tailwind prototype for the P7 CASSINI workstream. It turns a secure message path into a small, explorable space system: devices become modelled 3D hardware, links become trust boundaries, and a moving packet shows the message lifecycle — all inside a mission-console UI.

## Install and run

The console reads its data from the P1 FastAPI backend. Start the backend first (defaults to `http://127.0.0.1:8000`), then:

```bash
npm install
npm run dev
```

`vite.config.js` proxies `/api` and `/health` to the backend; override the target with `VITE_API_TARGET=http://host:port npm run dev`. With no backend reachable, the console falls back to local demo topology and labels itself **Offline · local demo data** — it never shows invented live numbers.

For a production build:

```bash
npm run build
npm run preview
```

## Interaction model

- Drag the scene to orbit it in 3D; scroll to zoom. When left idle it drifts slowly on its own.
- Gateways, satellites and client services come from the backend topology (`GET /api/topology`); lines are the routes between them. Click a satellite or gateway to inspect it (and to target an incident) — the right rail shows a live, rotating model plus its real capacity/policy details and status.
- The top bar steps the backend workflow: **Scan → Protect → Retest → Inject incident → Optimize → Execute → Validate → Report**. Each step calls the backend and logs its real result; the bottom rail reflects the run's stage.
- The **QKD link security** panel reads P5's read-only detail routes (`/api/keys/qkd/metrics|status|audit`): QBER per round against the 11% abort threshold, key-rate / fallback / eavesdropper KPIs, the HMAC audit chain status, and a security feed of real audit events. **QKD is emulated** (there is no quantum hardware) and the panel is labelled as such.
- `Esc` clears the device selection.

## Implementation notes

The 3D scene is a dependency-free Canvas 2D renderer — no WebGL. `src/lib/models.js` is a small flat-shaded polygon engine (satellite bus with solar wings and a dish, ground station with a tilted parabolic dish and mast, client service as a crystalline vault), depth-sorted and lit by a single raked key light; it drives both the main map (`SpaceMap.jsx`) and the inspector hologram (`DeviceHologram.jsx`). `src/lib/topologyLayout.js` turns a P1 topology into the nodes/links the map draws.

Backend access is a thin client in `src/lib/api.js`; the QKD panel (`src/components/QkdPanel.jsx`) renders its one chart with [Recharts](https://recharts.org). The backdrop is a locally rendered three-layer parallax star field with violet/blue/ember nebula gradients and true 3D orbit rings, kept at low opacity so the hardware stays legible. The scene runs on a single `requestAnimationFrame` loop with a capped device-pixel-ratio and honours `prefers-reduced-motion`.

This is a demo console. Every live figure is read from the backend; where data is missing it shows `—` or an explicit "unavailable" state rather than a fabricated value. **QKD is emulated** (BB84 statistics simulated in an isolated lab — see `docs/qkd-emulator.md`); the app does not control satellites, perform live RF detection, run real quantum key distribution, or provide an accredited security certification.
