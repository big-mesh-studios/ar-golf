/**
 * A procedural golf ball dimple texture.
 *
 * Real golf balls carry a fixed pattern of dimples that are evenly spaced
 * over the sphere. An equirectangular canvas would squash dimples near the
 * poles, so each dimple is drawn as an ellipse whose horizontal semi-axis is
 * stretched by 1 / cos(latitude). That makes every dimple the same angular
 * size on the sphere, which is what the ball's UVs actually sample.
 */

/** How many dimples the pattern uses; real balls carry a few hundred. */
const DIMPLE_COUNT = 320;
/** Angular radius of a dimple, in radians. */
const DIMPLE_RADIUS = 0.048;

export function createGolfBallTexture(): HTMLCanvasElement {
  const width = 2048;
  const height = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    throw new Error("A 2D context is required to paint the ball dimples.");
  }

  ctx.fillStyle = "#f7f7f2";
  ctx.fillRect(0, 0, width, height);

  for (let index = 0; index < DIMPLE_COUNT; index++) {
    // Spherical Fibonacci distribution: even spacing with no clustering.
    const y = 1 - 2 * ((index + 0.5) / DIMPLE_COUNT);
    const latitude = Math.asin(y);
    const longitude =
      ((((index * 2.399963229728653) % (2 * Math.PI)) + 2 * Math.PI) %
        (2 * Math.PI)) -
      Math.PI;

    // Draw twice to cover the equirectangular seam.
    for (const wrap of [-1, 0, 1]) {
      const px = ((longitude + Math.PI) / (2 * Math.PI) + wrap) * width;
      const py = (1 - (latitude + Math.PI / 2) / Math.PI) * height;
      const cosLatitude = Math.max(Math.abs(Math.cos(latitude)), 0.15);
      const rx = (DIMPLE_RADIUS * (width / (2 * Math.PI))) / cosLatitude;
      const ry = DIMPLE_RADIUS * (height / Math.PI);

      // A soft radial shade gives the dimple depth without needing normals.
      const shade = ctx.createRadialGradient(px, py, ry * 0.15, px, py, rx);
      shade.addColorStop(0, "rgba(70, 80, 75, 0.55)");
      shade.addColorStop(0.7, "rgba(110, 120, 115, 0.28)");
      shade.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = shade;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // A faint rim keeps the pattern readable when the ball is small on screen.
      ctx.strokeStyle = "rgba(90, 100, 95, 0.35)";
      ctx.lineWidth = Math.max(1, ry * 0.12);
      ctx.beginPath();
      ctx.ellipse(px, py, rx * 0.92, ry * 0.92, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  return canvas;
}
