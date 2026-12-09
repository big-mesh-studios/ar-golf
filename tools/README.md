# Tools

Future level-design tools live here: a course inspector that renders a height map to a
PNG, a CLI that exports a baked course to JSON, and an editor that edits the course spec.

They can import `@ar-golf/course` directly because that package is pure TypeScript with no
DOM, Solid, or RMSL dependency.

## WebRTC spike

`webrtc-spike/` is a standalone harness for the phone-as-webcam transport. It
runs two headless Chromium peers and a phone-style HTTP signalling endpoint, then
measures ICE/mDNS behaviour, setup time, received FPS, end-to-end latency and
whether the existing skin-blob detector can see the streamed hand.

```bash
pnpm webrtc:spike
```

See [`webrtc-spike/README.md`](./webrtc-spike/README.md) for the variants and
limitations.
