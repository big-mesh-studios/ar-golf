// @vitest-environment node
import { Matrix4 } from "@random-mesh/rmsl/scene";
import { describe, expect, it } from "vitest";
import { boxInFrustum, frustumPlanes } from "./frustum";

describe("frustum culling", () => {
  it("extracts clip-space planes from an identity view-projection", () => {
    const planes = frustumPlanes(new Matrix4());
    expect(planes).toHaveLength(6);
    // Identity clip space keeps x, y and z inside [-1, 1].
    expect(boxInFrustum([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5], planes)).toBe(
      true,
    );
    expect(boxInFrustum([1.5, -0.5, -0.5], [2.5, 0.5, 0.5], planes)).toBe(
      false,
    );
    expect(boxInFrustum([-0.5, -0.5, 1.5], [0.5, 0.5, 2.5], planes)).toBe(
      false,
    );
  });

  it("keeps a box that only partly crosses the frustum edge", () => {
    const planes = frustumPlanes(new Matrix4());
    expect(boxInFrustum([-0.5, -0.5, -0.5], [1.5, 0.5, 0.5], planes)).toBe(
      true,
    );
    expect(boxInFrustum([-2.5, -0.5, -0.5], [-1.5, 0.5, 0.5], planes)).toBe(
      false,
    );
  });

  it("reuses the planes array when one is supplied", () => {
    const planes = frustumPlanes(new Matrix4());
    const returned = frustumPlanes(new Matrix4(), planes);
    expect(returned).toBe(planes);
  });
});
