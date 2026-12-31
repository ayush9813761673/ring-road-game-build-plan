# Ring Road: decisions and rules

Original third-person open-world driving game. No copied content from existing games.
Stop after each milestone and wait for the owner's feedback.

## Milestones
0. Scene live on Render (done)
1. One block, one car, night and rain (current, waiting for feedback). Not done until the owner says driving is fun
2. On foot, vehicles, streamed city, traffic, pedestrians
3. Police, combat, 3 missions
4. 2-4 player multiplayer (WebSocket server on Render)

## Rules
- Commit after each working step. Run it in a real browser and fix console errors before saying it works.
- Never state an FPS from this container. Ask the owner to run the benchmark.
- Vehicles, weapons, missions and presets live in `src/data/`.
- Only CC0 or clearly licensed assets, each logged in `CREDITS.md`. Add downloads to `scripts/assets.mjs`.
- First load stays under 50 MB.
- Mature content: blood and swearing each have a settings toggle. No slurs, no dismemberment.

## Architecture
- `src/sim/`: the game world. No Three.js, DOM or clock. Fixed 60 Hz ticks, `Command`s in, transforms out.
  It must run in Node, because the multiplayer server will reuse it. `tests/sim.test.ts` enforces this.
- `src/render/`: draws the state, blended between the last two ticks. Never changes the simulation.
- `src/world/`: the city layout as plain seeded data. Physics and rendering both build from it, so they can't disagree.
- `src/audio/`, `src/input/`: synthesised sound; keyboard, gamepad and touch merged into one `DriveInput`.
- `src/ui/`: HTML panels. `src/main.ts` wires everything together.
- Use `createRandom(seed)`, never `Math.random()`, for anything that shapes the world.

## Decisions
- **WebGPURenderer** (three r188), approved by the owner. WebGLRenderer is the safer, more mature option, but
  clustered lights, SSR, GTAO and TRAA for the wet neon look only ship for WebGPURenderer.
  Its known weakness is many separate meshes (three.js #30560), so use instancing and shared materials.
  Shaders are TSL only: no ShaderMaterial, onBeforeCompile or EffectComposer.
- The benchmark on the owner's Mac confirms or reverses this choice. Results: pending.
- **SSR** is gated by roughness through its `metalnessNode` input, so only wet or glassy pixels trace rays.
- **Resolution** is capped by megapixels per preset, so Retina screens don't render at 4K+.
- **rapier3d-compat**: WASM inlined as base64. Slightly larger, but works unchanged in Vite and Node.

- **Mobile**: supported alongside desktop. The owner first chose desktop only, then asked for mobile straight away.
  Touch devices (`src/ui/device.ts`) start on the `mobile` preset and get touch buttons. Every new control needs a touch
  version, sent as the same `Command`s. Check new UI on a phone in portrait and landscape. Design for landscape first.
  Desktop keeps the full look; phones get fewer lights and no screen-space reflections.

- **Car physics**: custom ray-cast suspension and tyre forces on a Rapier body (`src/sim/Vehicle.ts`), not Rapier's
  vehicle controller, because drifting needs control over grip once sliding. Two physics substeps per tick.
  All feel numbers are in `src/data/vehicles.ts` and the in-game tuning panel (T) edits them live.
- **Lights**: `LightPool` gives a fixed number of point lights to the nearest lamps and signs. Never change the number
  of visible lights while driving, because that rebuilds shaders.
- **Buildings** are one mesh. Windows, shutters and shop interiors are drawn in the facade shader.
- **Reflections** come from a probe baked on the street at start-up, plus SSR on Medium and High.
- **Audio** is synthesised, so there are no sound files to license.
- Traffic keeps left.

## Deployment
- Live: https://ring-road-830i.onrender.com (Render static site, Blueprint `ring-road`). Build and test before
  pushing to `main`.
- Pushes don't auto-deploy: Render's GitHub connection has no access to this repository. The owner asked Claude to
  trigger deploys instead. After pushing a game change, trigger one for service `srv-dcr77puc6qcc738ndiug`, wait until
  it is live, then check the site in a browser. Documentation-only pushes don't need a deploy.

## Testing in the cloud container
- There is no GPU. WebGL2 works through SwiftShader (`?webgl`), at about 1 fps.
- Presenting a WebGPU canvas crashes Chromium's GPU process here, even for a plain clear. To test WebGPU, stub
  `getContext('webgpu')` with an offscreen texture in the test harness and read it back. That still
  compiles and validates every real shader.
