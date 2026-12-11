import { describe, expect, it } from "vitest";
import { SphereGeometry } from "@random-mesh/rmsl/scene";
import { applyEquirectangularUv } from "./ball-uv";

describe("applyEquirectangularUv", () => {
  it("maps every vertex to the expected equirectangular UV", () => {
    const geometry = new SphereGeometry(0.146, 64, 32);
    applyEquirectangularUv(geometry);
    const position = geometry.getAttribute("position");
    const uv = geometry.getAttribute("uv");
    expect(position).toBeDefined();
    expect(uv).toBeDefined();

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let index = 0; index < position!.count; index++) {
      const x = position!.getX(index);
      const y = position!.getY(index);
      const z = position!.getZ(index);
      const length = Math.hypot(x, y, z) || 1;
      const ny = y / length;
      const nz = z / length;
      const nx = x / length;
      const latitude = Math.asin(Math.max(-1, Math.min(1, ny)));
      const longitude = Math.atan2(nz, nx);
      const expectedU = (longitude + Math.PI) / (2 * Math.PI);
      const expectedV = 1 - (latitude + Math.PI / 2) / Math.PI;
      const u = uv!.getX(index);
      const v = uv!.getY(index);
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
      // Seam duplicates may legitimately be 0 or 1.
      if (Math.abs(u - expectedU) < 0.01) {
        expect(u).toBeCloseTo(expectedU, 5);
      } else {
        expect(u === 0 || u === 1).toBe(true);
      }
      expect(v).toBeCloseTo(expectedV, 5);
    }
    expect(minU).toBeLessThan(0.01);
    expect(maxU).toBeGreaterThan(0.99);
    expect(minV).toBeLessThan(0.01);
    expect(maxV).toBeGreaterThan(0.99);
  });
});
