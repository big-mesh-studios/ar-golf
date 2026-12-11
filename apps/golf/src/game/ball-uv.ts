/**
 * Rewrites a sphere geometry's UVs as an equirectangular layout:
 *
 *     u = (lon + π) / 2π
 *     v = 1 - (lat + π/2) / π
 *
 * The geometry's built-in UVs do not follow that mapping, so a texture drawn
 * in equirectangular coordinates (like the golf ball dimple canvas) would be
 * sampled squashed and misplaced near the poles.
 *
 * Sphere geometries duplicate the seam vertices (same position, one at u≈0 and
 * one at u≈1). Computing U from atan2 gives both copies the same value, which
 * makes seam triangles sample the whole texture width as one sliver. When the
 * original UV exists we keep its seam side.
 */

import { BufferAttribute, type BufferGeometry } from "@random-mesh/rmsl/scene";

export function applyEquirectangularUv(geometry: BufferGeometry): void {
  const position = geometry.getAttribute("position");
  if (position === undefined) return;
  const originalUv = geometry.getAttribute("uv");

  const count = position.count;
  const array = new Float32Array(count * 2);
  for (let index = 0; index < count; index++) {
    const x = position.getX(index);
    const y = position.getY(index);
    const z = position.getZ(index);
    const length = Math.hypot(x, y, z) || 1;
    const nx = x / length;
    const ny = y / length;
    const nz = z / length;

    const latitude = Math.asin(Math.max(-1, Math.min(1, ny)));
    const longitude = Math.atan2(nz, nx);
    let u = (longitude + Math.PI) / (2 * Math.PI);
    const v = 1 - (latitude + Math.PI / 2) / Math.PI;

    // Preserve the seam side: a duplicate seam vertex may compute as u≈1 while
    // its original UV was u≈0 (or the reverse), which would stretch a texture
    // sliver across the whole seam band.
    if (originalUv !== undefined) {
      const originalU = originalUv.getX(index);
      if (originalU < 0.001 && u > 0.999) u = 0;
      else if (originalU > 0.999 && u < 0.001) u = 1;
    }

    array[index * 2] = u;
    array[index * 2 + 1] = v;
  }

  geometry.setAttribute("uv", new BufferAttribute(array, 2));
}
