# Fairway Mirage — implementation plan

A proper turn-based 3D golf game built from the `golf-prototype.html` idea, with a
finite, hilly, procedurally generated course, precomputed chunk LODs, an RMSL-rendered
world, a Solid 2.0 HUD, and live webcam pose tracking with Google MediaPipe **Pose
Landmarker**.

This file is the working plan and the record of decisions. If the implementation runs
past the context window, this is the document to resume from.

---

## 1. Product shape

- **Genre:** turn-based, local-multiplayer golf. One to four players share a keyboard,
  mouse, and webcam.
- **Course:** a finite course of three holes (`par 4`, `par 4`, `par 3`). Each hole has a
  tee, a curved fairway corridor, a green with a pin, rough, bunkers, ponds, and trees.
- **Loop:** address the ball → select a club → make a swing (pose tracking or simulator) →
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
| MediaPipe Pose Landmarker runs in ~100 ms/frame                 | Run inference in a dedicated module worker with a GPU delegate and CPU fallback, sample at ~10–12 Hz, and never block the render loop. Feed landmarks straight to the swing recorder for near-real-time shots. |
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
      scripts/fetch-pose-assets.mjs
      public/mediapipe/.gitkeep # large assets are downloaded, not committed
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
        vision/
          pose-worker.ts        # MediaPipe Pose Landmarker worker (GPU → CPU)
          pose-worker-client.ts # single-in-flight worker client
          pose-protocol.ts      # worker message types
          tracker.ts            # webcam capture, live pose sampling, swing filter
          swing-input.ts        # pose hands -> swing events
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
          TrackerPip.tsx        # webcam + pose skeleton overlay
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
    vision/                     # shared pose vocabulary + hand extraction
      src/
        types.ts
        pose.ts                 # landmarks -> hand samples, skeleton
        simulated.ts            # 10 Hz synthetic tracker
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

## 7. Pose tracking integration

### What MediaPipe gives us

Google MediaPipe **Pose Landmarker** (Tasks Vision) is a small on-device model that
returns 33 body landmarks per frame, each normalised to `0…1` on the image axes with
`x`, `y`, `z`, `visibility` and `presence`. We use the **Lite** variant (~5.5 MB
`.task` file) in `VIDEO` mode, which tracks the pose between frames and is fast enough
for live control. The WebAssembly runtime ships inside the `@mediapipe/tasks-vision`
npm package; only the `.task` model is downloaded.

### Assets

`apps/golf/scripts/fetch-pose-assets.mjs` downloads `pose_landmarker_lite.task` from
Hugging Face (`litert-community/MediaPipe-PoseLandmarker-Lite`) into
`apps/golf/public/mediapipe/`. The model is git-ignored; `pnpm pose:assets` runs the
script. Vite bundles the wasm loader and binary via `?url` imports, so the same code
works on the dev server and under the GitHub Pages sub-path.

### Worker protocol

`pose-worker.ts` is a module worker:

```ts
main → worker: { type: "load", modelUrl }
worker → main: { type: "progress", phase, loaded, total }
worker → main: { type: "ready", loadMs, delegate }
worker → main: { type: "unavailable", reason }

main → worker: { type: "detect", id, t, bitmap: ImageBitmap }
worker → main: { type: "result", id, t, ms, landmarks, delegate }
worker → main: { type: "error", id, message }
```

- MediaPipe's web tasks run synchronously on the calling thread, so inference lives in
  the worker and the game's render loop stays smooth.
- The worker tries the **GPU** delegate first and falls back to **CPU** if
  `OffscreenCanvas` WebGL2 is unavailable. The chosen delegate is reported in the HUD.
- `detectForVideo` requires strictly increasing timestamps in `VIDEO` mode; the worker
  guards with `Math.max(request.t, lastTimestamp + 1)`.
- `pose-worker-client.ts` allows exactly one inference in flight. The tracker offers a
  fresh `ImageBitmap` every ~80 ms and drops the frame if the worker is still busy, so
  stale frames never queue up.
- Only the first (and usually only) pose is requested: `numPoses: 1`,
  confidence thresholds `0.5`.

### Webcam capture and live sampling

- Started from the HUD **Camera** dialog: connect the Android phone, or use this PC's
  webcam. The game starts in simulated mode until a source is chosen.
- A hidden `<video>` plays the chosen source. For a phone source, the video's
  `srcObject` is the WebRTC `MediaStream` from `ontrack`.
- Every ~80 ms, draw the video into a 256×192 offscreen canvas and transfer one
  `ImageBitmap` to the worker.
- `packages/vision/src/pose.ts` maps the wrist, index, pinky and thumb landmarks of
  both hands into one `HandSample { x, y, w, h, score, t, rawNames, direct }` in
  `0…1000` game space, mirrored so moving right on screen moves right in the game.
  When only one hand is clearly visible it is used alone; otherwise both hands are
  averaged into the middle of the grip.
- The raw 33-landmark list is also passed to the renderer, which drives the avatar rig
  live (see Avatar animation).
- Because inference is live, a swing is detected in near real time rather than after a
  batch. The manual **Swing** button still runs the synthetic demo swing.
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
  `<video>` and pose worker as a local webcam.
- The local webcam remains available from the same dialog.
- 640×480 at 30 fps; VP8/H.264 is negotiated by WebRTC.
- The phone app is foreground-only. Remaining hardening: a foreground service,
  pairing token, reconnection, and HTTPS/`wss` for the hosted HTTPS game.
- `tools/webrtc-spike` is the browser-to-browser harness that validated the
  signalling, mDNS/ICE behaviour and end-to-end latency before the Android side.

### Hand extraction

`packages/vision/src/pose.ts`:

- Reads the 33 MediaPipe landmarks. Wrists are indices 15/16; index, pinky and thumb
  points add a little box size.
- Requires a minimum wrist visibility (`0.35`) and hand-point visibility (`0.2`) so a
  hand hidden behind the body does not drag the sample sideways.
- If both hands are visible, average them into one “swing hand” sample; keep the raw
  hand names for the PiP.
- Emit a `HandSample { x, y, w, h, score, t, rawNames, direct }` with `x,y` in
  `0…1000`, webcam-mirrored so moving right on screen moves right in the game.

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

### Swing filtering

Live pose control means a wave can sweep across the same gate as a golf swing. The
avatar stays free to move, but `tracker.ts` only forwards a shot when the recording
looks like a real swing:

- `backswing >= 0.18` — the hand actually travelled back.
- `gateSpeed >= 450` — the hand crossed the gate quickly.
- `impact.y` between `340` and `900` — the hands are in the body-to-hip band at impact,
  not up at head height.

Anything else still moves the avatar but does not launch the ball.

### Avatar animation

- While addressing the ball, the avatar follows the live pose: shoulder, elbow, hip and
  knee rotations plus a mild torso lean and twist (`apps/golf/src/game/pose-map.ts`).
- Mapping is 2D/frontal: limbs hang along local −Y and rotate about Z. Depth (`z`) is
  ignored for limb control because landmark depth is noisy; only a small torso twist
  uses it. Missing joints keep their rest angle, so a half-visible player stays stable.
- Joint targets are smoothed over ~80 ms so 10 Hz landmark updates look smooth at
  60 FPS. This gives free limb control — the model can wave if the player waves.
- A detected swing still takes over the rig: `SwingPlayback` converts each sample’s `x`
  into a shoulder-pivot angle, the torso turns, and the ball launches at the impact
  keyframe during the ~2.4 s slow-motion replay. Live pose control resumes afterwards.
- While waiting with no live pose, the avatar breathes/idles slightly so it never looks
  frozen.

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
- **Launch monitor (left):** pose status (`ready`, `10.2/s`, `simulated`), inference
  latency, swing phase, backswing %, ball speed, curve, last carry.
- **Swing tracker PiP:** mirrored webcam, pose skeleton, backswing zone, impact gate,
  recent sample trail and hand dot.
- **Controls (bottom):** club buttons, aim left/right, Enable tracking / Simulated mode,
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

### Milestone 4 — Pose tracking

- Asset fetch script, MediaPipe Pose Landmarker worker, webcam capture.
- Live hand extraction, HUD status and PiP skeleton overlay.
- Live avatar rig mirroring plus swing recorder + slow-motion playback.
- Swing filtering so waving does not launch a shot.
- Graceful fallback when the model is unavailable.

### Milestone 5 — polish

- Camera easing, toast/turn transitions, colour and lighting tuning.
- Performance pass: LOD distances, update cadence, draw calls.
- Howler sound effects, buggy engine audio, and browser speech commentary.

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
6. `pnpm pose:assets` followed by “Enable tracking” runs MediaPipe in the browser,
   reports ~10 detections/sec, draws the skeleton in the PiP, mirrors the player’s pose
   on the avatar, and turns a real swing into a slow-motion avatar swing that launches
   the ball (while a wave does not).
7. `pnpm check-types`, `pnpm test`, and `pnpm build` pass.

---

## 12. Risks and open questions

- **Pose accuracy and confidence.** MediaPipe returns confidence per landmark and can
  lose a wrist behind the body. The extractor ignores low-confidence joints and the
  mapper keeps the rest angle for missing joints, so the avatar stays stable; the HUD
  surface can be tuned against real captures.
- **Worker/WebGL support.** MediaPipe’s GPU delegate needs `OffscreenCanvas` WebGL2 in
  the worker. The worker falls back to the CPU delegate on failure, and the tracker
  falls back to simulation if the model cannot load at all. Asset URLs are passed in,
  so the app works from a subpath.
- **Accuracy vs. speed.** The Lite model runs near real time; if it is too slow on a
  weak device the tracker drops frames rather than queueing them, and the HUD reports
  the real rate. Swapping to the full model is a one-line model URL change.
- **LOD seams.** Skirts hide cracks. If they are still visible, the fallback is to make
  neighbouring chunks share a LOD band along their edge, or to use a single higher LOD
  for the near hole.
- **WebGL2 on the target device.** RMSL’s WebGL renderer needs WebGL2. If unavailable,
  the app should show a clear error rather than a black canvas (add in polish).
- **Monorepo tooling.** The first slice uses pnpm recursive scripts rather than Turbo.
  Turbo can be added once the package graph settles; the layout already matches it.
