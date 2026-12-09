# Fairway Mirage — implementation plan

A proper turn-based 3D golf game built from the `golf-prototype.html` idea, with a
finite, hilly, procedurally generated course, precomputed chunk LODs, an RMSL-rendered
world, a Solid 2.0 HUD, and webcam swing input from the Cactus Compute **Mirage** vision
model.

This file is the working plan and the record of decisions. If the implementation runs
past the context window, this is the document to resume from.

---

## 1. Product shape

- **Genre:** turn-based, local-multiplayer golf. One to four players share a keyboard,
  mouse, and webcam.
- **Course:** a finite course of three holes (`par 4`, `par 4`, `par 3`). Each hole has a
  tee, a curved fairway corridor, a green with a pin, rough, bunkers, ponds, and trees.
- **Loop:** address the ball → select a club → make a swing (Mirage or simulator) →
  watch the ball fly and roll → take the next turn → hole out → next hole → final
  scorecard.
- **Scoring:** strokes per player per hole, total strokes, and score relative to par.
  Turn order is “furthest from the pin plays next”, the usual golf honour rule.
- **Feel:** readable, slightly stylised 3D; a slow-motion swing animation so the captured
  10 Hz swing window becomes a smooth 60 FPS replay; TV-broadcast camera on ball flight.

### Explicit non-goals for the first slice

- Networking / multiplayer over the internet.
- A level editor UI (the monorepo is laid out so one can be added later).
- Photorealistic terrain or character art. Low-poly primitives are fine.
- A full rules engine (OB, unplayable lies, provisional balls, etc.). We implement water
  penalties, out-of-bounds, a maximum-strokes pickup, and hole-out.

---

## 2. Hard constraints and how they shape the design

| Constraint                                               | Consequence                                                                                                                                                                                                                        |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rendering must go through **RMSL** (`@random-mesh/rmsl`) | Use `@random-mesh/rmsl/scene` for scene graph, geometry, cameras and materials. Terrain and water are custom `NodeMaterial` subclasses, not raw GLSL.                                                                              |
| HUD must be **Solid 2.0**                                | `solid-js@2.0.0-beta` + `@solidjs/web`; JSX compiled by `vite-plugin-solid`. No 1.x subpaths.                                                                                                                                      |
| Package manager **pnpm**, **monorepo**                   | `pnpm-workspace.yaml`, `apps/*`, `packages/*`. Pure logic lives in packages so tools can import it later.                                                                                                                          |
| All LODs precomputed on load                             | Level generation runs in a worker and reports progress. No runtime meshing after the loading bar.                                                                                                                                  |
| Level is finite                                          | World bounds are known up front, so every chunk and every LOD can be baked once.                                                                                                                                                   |
| Mirage is ~1.5–2 s/frame on a phone                      | A 10 Hz skin blob notices the downswing; an eight-frame batch is decoded on four workers. Timestamp frames at capture, feed results in capture order, and replay the swing at slow motion. Never couple physics to vision cadence. |
| Webcam requirements                                      | Camera starts from a user gesture. The game remains playable in a simulated/mouse mode when the camera or model is unavailable.                                                                                                    |

---

## 3. Repository layout

```text
ar-golf/
  PLAN.md
  README.md
  package.json                 # pnpm scripts, no app code
  pnpm-workspace.yaml
  tsconfig.base.json
  .prettierrc.json
  apps/
    golf/
      index.html
      package.json
      vite.config.ts
      tsconfig.json
      scripts/fetch-mirage-assets.mjs
      public/mirage/.gitkeep    # large assets are downloaded, not committed
      src/
        index.tsx               # Solid render()
        app.tsx                 # canvas + HUD shell + world lifecycle
        app.module.css
        game/
          world.ts              # scene, camera, loop, turn orchestration
          avatar.ts             # low-poly golfer + swing rig
          course-view.ts        # terrain meshes, LOD selection, water, trees
          camera.ts             # address/flight/orbit camera
          input.ts              # orbit drag, keyboard aim, club keys
        camera/
          phone-address.ts      # phone URL + HTTP/WebSocket URL parsing
          phone-camera.ts       # WebRTC + JPEG fallback -> MediaStream
        mirage/
          mirage-worker.ts      # Cactus WASM inference worker
          worker-pool.ts        # 4 warm workers + 8-frame batch scheduler
          worker-protocol.ts
          tracker.ts            # webcam capture, blob trigger, batch feeding
          swing-input.ts        # Mirage frames -> swing events
        render/
          viewport.ts           # RMSL WebGLRenderer + resize observer
          terrain-material.ts   # RMSL node material for the course
          water-material.ts     # RMSL node material for ponds
          sky.ts                # lights, clear colour, distance haze
        ui/
          state.ts              # Solid signals shared by HUD and world
          Hud.tsx               # top bar, launch monitor, controls
          CameraDialog.tsx      # phone / local webcam source picker
          Scorecard.tsx
          LoadingScreen.tsx
          TrackerPip.tsx        # webcam + Mirage overlay
          Toast.tsx
          hud.module.css
    phone-cam/                  # Android WebRTC camera + JPEG fallback (Gradle)
      app/src/main/java/dev/argolf/phonecam/
        PhoneCamController.kt
        JpegStreamServer.kt
      app/src/main/AndroidManifest.xml
      README.md
  packages/
    course/                     # pure, deterministic, no DOM
      src/
        types.ts
        noise.ts                # seeded Perlin + fBm
        spec.ts                 # default 3-hole course
        bake.ts                 # heightfield / surface / object bake
        sample.ts               # height, normal, surface, water queries
        mesh.ts                 # chunk + LOD geometry
        trees.ts                # deterministic tree placement
        index.ts
        *.test.ts
    engine/                     # pure golf rules / physics / swing
      src/
        clubs.ts
        physics.ts
        swing.ts
        scoring.ts
        types.ts
        index.ts
        *.test.ts
    mirage/                     # shared Mirage vocabulary + parsing
      src/
        types.ts
        parse.ts                # object list -> hand samples
        simulated.ts            # 10 Hz synthetic tracker
        blob.ts                 # skin-colour blob + downswing trigger
        index.ts
        *.test.ts
  tools/
    README.md                   # future level tools go here
```

The pure packages never import Solid or RMSL. That is what lets a future level editor or
CLI preview the same terrain the game draws.

---

## 4. World and course generation

### Units and axes

- 1 world unit = **1 metre**.
- Distances are metres (`m`), velocities are metres per second (`m/s`), and
  accelerations are metres per second squared (`m/s²`). The HUD converts fast values
  (ball speed, wind) to **km/h** for display and leaves the simulation in SI.
- `y` is up.
- Holes run roughly toward `-z`; holes are laid side by side along `x`.
- Level bounds: `x ∈ [-260, 260]`, `z ∈ [-360, 20]` (520 × 380 m).

### Default course

| Hole | Par | Tee         | Pin            | Shape                      |
| ---- | --- | ----------- | -------------- | -------------------------- |
| 1    | 4   | `(-170, 0)` | `(-170, -280)` | dogleg right               |
| 2    | 4   | `(0, 0)`    | `(0, -300)`    | dogleg left                |
| 3    | 3   | `(170, 0)`  | `(170, -165)`  | straight, water short-left |

Each hole is a cubic Bézier centreline through the tee, two control points offset by the
dogleg, and the pin. The fairway is a distance-to-centreline corridor. Greens are discs,
tee boxes are small discs, bunkers and ponds are ellipses.

### Height field

A baked 1-metre grid (`520 × 380 = 197,600` samples) holds height and surface type. Baking
happens in the level worker.

The base terrain uses the **flat-patch blend from `big-mesh-studios/apps/voxelscape`**
(`src/world/noise.ts`): a coarse second Perlin field is treated as a flatness mask, a
third low-frequency field supplies the plateau elevation, and the mountain height is
interpolated toward the plateau height through a smoothstep band around a threshold. The
flatness and plateau fields are sampled bilinearly in cell space, so a patch of flat land
has soft, natural coastlines rather than a stepped edge.

This gives the course meadows and flat landing areas for free, which is exactly what a
golf course wants between its hills. The explicit course features then flatten the ground
further where play requires it.

```text
mountain height = base + fBm(world × mountain frequency) × mountain amplitude
flatness        = bilinear(Perlin(seed = flats seed), world / plain cell)
plateau height  = base + fBm(world × plateau frequency) × mountain amplitude
base height     = lerp(mountain, plateau, smoothstep(threshold − edge,
                                                      threshold + edge,
                                                      flatness))
fairway height  = blend(base, design height along nearest centreline, fairway mask)
green height    = blend(..., almost flat target at the pin, green mask)
tee height      = blend(..., flat target at the tee, tee mask)
bunker height   = blend(..., base - depth, bunker mask)
pond height     = blend(..., water level - 2, pond mask)
```

- The plain cells are ~52 m across, with a wide smoothstep edge, so several fairways
  and greens land on naturally level shelves.
- Fairways are also flattened toward the low-frequency landscape, not made perfectly
  flat: a golf hole should roll.
- Greens are flatter and faster.
- Bunkers are shallow sand bowls.
- Ponds are carved below a fixed local water level; a water disc is drawn at that level.
- Surface IDs: `rough`, `fairway`, `green`, `tee`, `sand`, `water`.

The plateau blend is implemented in `packages/course/src/noise.ts` with the same cell
caching and bilinear sampling as voxelscape, and tests compare flat-patch spread against
the mountain field just as voxelscape's `noise.test.ts` does.

### Seeded noise

Classic 2D Perlin with a seeded permutation table, plus fBm. All randomness in the course
comes from a single seed, so reloading the same course produces the same holes, trees,
and colours. Tests assert determinism and range.

### Trees

Trees are placed deterministically from a 3-metre candidate grid, only on rough, away from
water/sand/greens/tees, with a slope limit and a seeded hash. Each tree is returned as
`{ x, z, scale, rotation, variant }`. Rendering uses two `InstancedMesh` objects (trunks
and canopies). A simple trunk collision is applied to the ball.

---

## 5. Chunks, LODs, and loading

- Chunk size: **40 × 40 m** → 13 × 10 = **130 chunks**.
- Three LODs per chunk, sampled at **2, 4, and 8 m** vertex spacing.
- Every chunk and every LOD is built during load. Each mesh carries:
  - positions (`Float32Array`)
  - normals (`Float32Array`)
  - colours (`Uint8Array`, normalised)
  - indices (`Uint32Array` or `Uint16Array`)
  - a one-ring skirt dropping below the chunk edge to hide LOD cracks.
- Geometry is built in `packages/course` and can be tested without a GPU.
- The level worker posts `{ phase, done, total }` progress messages, then one final
  message with all mesh buffers (transferred).
- Main thread uploads each mesh to RMSL `BufferGeometry`; the course view keeps all
  three LOD geometries and toggles `visible` by distance from the camera focus:
  - LOD 0 inside ~130 m
  - LOD 1 inside ~260 m
  - LOD 2 beyond
- The loading screen shows the current phase (`Baking height field`, `Meshing chunks`,
  `Planting trees`) and a percentage bar.

This is the same shape as Spacescape’s chunk window (cells → meshes → visible LODs), with
the streaming removed because the level is finite.

---

## 6. Rendering

### Renderer and scene

- `@random-mesh/rmsl/scene` `WebGLRenderer`, `Scene`, `PerspectiveCamera`.
- `createViewport(canvas)` owns resize and device-pixel-ratio clamping.
- Lights: one ambient + one directional “sun”. No shadow maps in the first slice.
- Background: sky blue clear colour plus distance haze in the terrain/water shaders.

### Terrain material

A custom `NodeMaterial`:

- Vertex stage: world position, world normal, and a `colour` vertex attribute
  (`surface tint + subtle variation`).
- Fragment stage:
  - Lambert sun + ambient.
  - Slight procedural grain from a cheap hash of world position.
  - Fairway mowing stripes from a sine of world `z`, applied only to the fairway tint.
  - Distance haze toward the sky colour, so the finite level edge disappears.

No raw GLSL: everything is RMSL nodes.

### Water

Custom `NodeMaterial` with translucent blue, animated ripples from a time uniform,
a fresnel-ish brightening at grazing angles, and the same distance haze. One disc per pond.
Ponds have shorelines because the terrain is carved below them.

### Other objects

- Flag pole + flag + cup ring at each pin.
- Tee markers.
- Coloured ball markers for resting players, white active ball.
- Ball trail: `Line2` with `Line2NodeMaterial`.
- Aim line: dashed `Line2` from the ball toward the target.
- Trees: instanced trunk + canopy meshes.
- Low-poly golfer: head, torso, hips, legs, arms, club. Built from RMSL primitives.
  The club/arms hang from a shoulder pivot so the whole swing is one rotation plus a
  small torso turn.

---

## 7. Mirage integration

### What Mirage gives us

Cactus Compute Mirage is a ~22 MB on-device vision model. One pass returns structured
objects with names, boxes (`0…1000` image coordinates), scores, positions, masks, OCR and
relations. The browser build is `cactus.js` + `cactus.wasm` + `mirage.cact` (Apache-2.0),
running fully locally.

We use the **official Cactus WASM engine**, not the slower pure-JS port.

### Assets

`apps/golf/scripts/fetch-mirage-assets.mjs` downloads:

- `cactus.js` and `cactus.wasm` from `Cactus-Compute/cactus` (wasm release folder)
- `mirage.cact` from `Cactus-Compute/mirage`

into `apps/golf/public/mirage/`, and appends `export default createCactus;` to the engine
so a module worker can import it. Large model files are git-ignored. `pnpm mirage:assets`
runs the script.

### Worker protocol

`mirage-worker.ts` (module worker):

```ts
main → worker: { type: "load", moduleUrl, wasmUrl, modelUrl }
worker → main: { type: "progress", phase, loaded, total }
worker → main: { type: "ready", loadMs }
worker → main: { type: "unavailable", reason }

main → worker: { type: "detect", id, width, height, rgb: ArrayBuffer }
worker → main: { type: "result", id, ms, objects, raw }
worker → main: { type: "error", id, message }
```

- A pool of four warm workers (capped by core count) runs the batch. Each worker
  owns its own engine instance and copy of the ~22 MB model; the engine state is
  process-global per worker, so the model cannot be shared. More than four
  workers only adds memory and thermal load on the devices we measured.
- The worker allocates model bytes and RGB buffers in WASM memory, calls
  `cactus_load` / `cactus_describe`, frees them, and parses the JSON record.
  Canvas captures arrive as RGBA and are packed to RGB inside the worker.
- `worker-pool.ts` distributes an eight-frame batch round-robin and streams
  outcomes back in capture order. The tracker never has more than one batch in
  flight.
- Options request only what the swing needs:
  `sections: ["objects"]`, `fields: ["bbox","score","position"]`, `conf: 0.2`,
  `max_objects: 16`, `max_tokens: 192`.

### Webcam capture and the swing trigger

- Started from the HUD **Camera** dialog: connect the Android phone, or use this
  PC's webcam. The game starts in simulated mode until a source is chosen.
- A hidden `<video>` plays the chosen source. For a phone source, the video's
  `srcObject` is the WebRTC `MediaStream` from `ontrack`.
- Every ~100 ms, draw the video into a 256×192 offscreen canvas and read RGBA.
- A skin-colour blob detector (`packages/mirage/src/blob.ts`) runs on every
  frame. It is the 10 Hz signal: when the blob sweeps right through the impact
  gate after a backswing, the last eight frames (0.8 s) are frozen and sent to
  the worker pool.
- Mirage takes ~1.5–2 s per frame on a phone, so the batch is not real time.
  Four workers decode eight frames in roughly 4–7 s. Each frame is timestamped
  when captured, and results are fed to `SwingRecorder` in capture order, so the
  delay does not change the swing geometry.
- The HUD shows `Analysing swing · n/8 frames`. The manual **Swing** button
  analyses the current buffer too, and falls back to the demo swing when Mirage
  cannot find a crossing.
- If the model assets are missing or loading fails, the HUD reports **Simulated
  tracker** and the game stays fully playable with the auto-swing.

### Phone camera transport

Many PCs have no webcam. `apps/phone-cam` turns a phone into a WebRTC camera on
the same LAN:

- The phone hosts a tiny HTTP signalling endpoint (`POST /offer`, non-trickle
  ICE) and answers with its camera track. No STUN/TURN is needed on a home LAN.
- A second transport serves JPEG frames over WebSocket on port 8766. The phone
  app runs **one media mode at a time** — Start WebRTC or Start JPEG fallback —
  and the HUD **Camera** dialog exposes the matching buttons. The fallback is for
  PCs/networks where the ICE handshake stalls. It decodes frames into a hidden
  canvas and exposes a capture stream, so the tracker sees a `MediaStream` either
  way.
- The game's **Camera** dialog connects the phone and switches the tracker's
  source. `apps/golf/src/camera/phone-camera.ts` creates a recvonly offer (or the
  JPEG socket), consumes the stream, and feeds it through the same hidden
  `<video>`, capture canvas, blob trigger and Mirage pool as a local webcam.
- The local webcam remains available from the same dialog.
- 640×480 at 30 fps; VP8/H.264 is negotiated by WebRTC.
- The phone app is foreground-only. Remaining hardening: a foreground service,
  pairing token, reconnection, and HTTPS/`wss` for the hosted HTTPS game.
- `tools/webrtc-spike` is the browser-to-browser harness that validated the
  signalling, mDNS/ICE behaviour and end-to-end latency before the Android side.

### Hand extraction

`packages/mirage/src/parse.ts`:

- Normalise object names to lowercase.
- Prefer objects whose names match `hand`, `hands`, `wrist`, `palm`, `fist`, or `arm`.
- If several hand boxes exist, average them into one “swing hand” sample; keep the raw
  boxes for the PiP overlay.
- If no hand is named, fall back to the largest `person`/`golfer` box and derive two
  plausible hand points at the lower left/right of the box, choosing the one closest to
  the previous sample.
- Emit a `HandSample { x, y, w, h, score, t, rawNames }` with `x,y` in `0…1000`,
  webcam-mirrored so moving right on screen moves right in the game.

### Swing state machine (10 Hz input)

`packages/engine/src/swing.ts`:

```text
IDLE
  hand x < BACKSWING_X (430)          -> BACKSWING, track furthest-left x
BACKSWING
  further left                         -> power = (430 - minX) / 350, clamp .15…1
  previous x < GATE_X (500) &&
  current x >= GATE_X                  -> IMPACT event
  no hand for 1.5 s                    -> IDLE
IMPACT
  solve crossing fraction t between frame N and N+1
  pathSlope = Δy / Δx
  power blends backswing amplitude (72%) and gate speed (28%)
  emit recorded sample list, impact index, power, pathSlope, curve
PLAYBACK (60 FPS, slow motion)
  interpolate samples over ~2.4 s
  at impact phase: launch ball, camera begins flight follow
  after playback: return to IDLE
```

This is the prototype’s impact-gate idea, extended with a recorded slow-motion replay.
The sound/feel goal is “the webcam sees a swing at 10 Hz; the game performs it at about
0.5× speed”.

### Avatar animation

- `SwingPlayback` converts each sample’s `x` into a swing angle relative to address.
- The shoulder pivot rotates from address → backswing → impact → follow-through.
- The torso turns a few degrees; the head stays on the ball.
- Club head and arms follow the pivot; the ball launches at the impact keyframe.
- While waiting, the avatar breathes/idles slightly so it never looks frozen.

---

## 8. Game rules and physics

### Clubs

| Club   | Loft  | Launch speed | Full carry | Use              |
| ------ | ----- | ------------ | ---------- | ---------------- |
| Driver | 11.5° | 70.7 m/s     | 224 m      | tee shots        |
| 7 iron | 29°   | 54.5 m/s     | 142 m      | approach         |
| Wedge  | 43°   | 42.0 m/s     | 96 m       | short approach   |
| Putter | 0°    | 16.5 m/s     | 24 m       | green / low roll |

Power scales launch speed from 20% to 100%. Side spin from swing path produces draw/fade.
Wind is a constant crosswind per hole (shown in km/h in the HUD, stored in m/s² for the
physics).

### Ball state

- Position, velocity, spin, `inAir`, `resting`, `surface`.
- Integration: gravity `9.81 m/s²`, quadratic drag, Magnus side force, wind.
- Terrain collision: sample `heightAt(x,z)`, compare with ball radius; reflect on the
  terrain normal; damp; then roll.
- Rolling: project velocity onto the slope; friction depends on surface
  (green < fairway < rough < sand; water stops immediately).
- Tree trunk collision: if within trunk radius and below canopy height, stop or deflect.
- Water: crossing a pond below its water level triggers `water` event.
- Out of bounds: outside the level rectangle triggers `ob` event.
- At rest: if within cup radius of the pin, hole out; else the turn passes.

### Turn order and scoring

- All players start at the tee. The player furthest from the pin plays next.
- A shot increments the current player’s stroke count.
- Water: +1 penalty, drop at the nearest dry point on the pond rim.
- OB: +1 penalty, drop at the previous position.
- Pick up at 9 strokes; score is recorded as 9 (or “max”).
- Hole ends when every player has holed out or picked up.
- After hole 3, the final scorecard shows strokes and `+/-` to par.

### Camera

- **Address:** behind-right of the golfer, looking down the aim line, with a slight
  side-on angle so the swing is visible. Drag to orbit; wheel to zoom.
- **Swing:** the same view, held steady so the slow-motion swing reads.
- **Flight:** smooth chase behind and above the ball; look toward the pin.
- **Rest:** ease back to the next player’s address view.

---

## 9. HUD (Solid 2.0)

- **Loading screen:** course name, phase label, progress bar, percentage.
- **Top bar:** hole number / par, current player, stroke count, wind, current club.
- **Scorecard (right):** one row per player, per-hole scores, total, `+/-` to par;
  highlights the active player.
- **Launch monitor (left):** Mirage status (`ready`, `10.2/s`, `simulated`), swing phase,
  backswing %, ball speed, curve, last carry.
- **Swing tracker PiP:** mirrored webcam, raw Mirage boxes, smoothed hand dot, backswing
  zone, impact gate, recent sample trail.
- **Controls (bottom):** club buttons, aim left/right, Enable Mirage / Simulated mode,
  Auto-demo swing, New hole/reset.
- **Toast:** water penalty, out of bounds, hole out, final result.
- High-frequency values (FPS, ball telemetry) update at ~10 Hz, not every frame, so Solid
  is not asked to re-render 60 times a second.

Solid 2.0 rules followed:

- `createEffect(compute, apply)` — never the 1.x one-argument form.
- Properties are passed as values at the JSX boundary; children read `props.x`.
- `flush()` is used only where a write must be read immediately.
- No `solid-js/web` or `solid-js/store` imports.
- Cleanup uses `onSettled` with a returned disposer for component-level lifecycle.

---

## 10. Implementation milestones

### Milestone 0 — repo skeleton

- pnpm workspace, root tsconfig, prettier, README, `.gitignore`.
- Vite + Solid 2 app that renders a canvas and a placeholder HUD.
- Verify `pnpm install`, `pnpm check-types`, `pnpm build`.

### Milestone 1 — course package

- Perlin/fBm, course spec, bake, sampling, chunk meshing, tree placement.
- Unit tests for determinism, fairway flatness, pond carve, mesh counts.

### Milestone 2 — level loading and terrain rendering

- Level worker with progress; loading screen.
- Upload all LOD meshes, LOD switching, terrain material, water, trees, flags.
- Camera and orbit controls.

### Milestone 3 — playable golf

- Ball physics, clubs, aim, shot launch, rest/water/OB/hole-out.
- Turn order, scorecard, hole transitions, final score.
- Simulated pointer/auto swing.

### Milestone 4 — Mirage

- Asset fetch script, WASM worker, webcam capture.
- Hand parsing, 10 Hz tracker, HUD status and PiP overlay.
- Swing recorder + slow-motion avatar playback.
- Graceful fallback when the model is unavailable.

### Milestone 5 — polish

- Camera easing, toast/turn transitions, colour and lighting tuning.
- Performance pass: LOD distances, update cadence, draw calls.
- Optional sound (not in the first slice).

---

## 11. Acceptance criteria for the first playable slice

1. `pnpm dev` starts the game with no model assets and no webcam; the simulated tracker
   is usable.
2. A loading screen shows progress while the height field, all chunk LODs, and trees are
   generated.
3. The course visibly contains fairway, rough, greens, bunkers, ponds, and trees on
   hilly Perlin terrain.
4. A shot can be made with pointer/auto-demo input, flies under gravity, bounces, rolls,
   and stops; water and OB are penalised; the score updates.
5. Two local players alternate turns by distance to the pin; the scorecard tracks all
   holes; a final total is shown.
6. `pnpm mirage:assets` followed by “Enable Mirage” runs Mirage in the browser, reports
   ~10 detections/sec, draws boxes in the PiP, and turns real hand motion into a
   slow-motion avatar swing that launches the ball.
7. `pnpm check-types`, `pnpm test`, and `pnpm build` pass.

---

## 12. Risks and open questions

- **Mirage hand naming.** The model names objects from a language model, not a fixed
  class list. It may say “hand”, “hands”, “person”, or something else. The parser has a
  hand-word list plus a person-box fallback; the HUD exposes raw names so the vocabulary
  can be tuned against real captures.
- **WASM engine behaviour.** The Cactus browser API is a C ABI compiled to WASM
  (`cactus_load`, `cactus_describe`). The worker wraps it defensively and falls back to
  simulation on any error. Asset URLs are passed in, so the app works from a subpath.
- **Model speed vs. 10 Hz.** The blog quotes 74 ms NPU / 107 ms CPU on a recent phone.
  A laptop browser may be faster or slower. The loop drops frames rather than queueing
  them; the HUD reports the real rate.
- **LOD seams.** Skirts hide cracks. If they are still visible, the fallback is to make
  neighbouring chunks share a LOD band along their edge, or to use a single higher LOD
  for the near hole.
- **WebGL2 on the target device.** RMSL’s WebGL renderer needs WebGL2. If unavailable,
  the app should show a clear error rather than a black canvas (add in polish).
- **Monorepo tooling.** The first slice uses pnpm recursive scripts rather than Turbo.
  Turbo can be added once the package graph settles; the layout already matches it.
