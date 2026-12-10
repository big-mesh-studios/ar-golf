// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseObj } from "./obj";

describe("parseObj", () => {
  it("reads positions, normals and material groups", () => {
    const parts = parseObj(`
      # a quad and a triangle
      v 0 0 0
      v 1 0 0
      v 1 1 0
      v 0 1 0
      vn 0 0 1
      usemtl paint
      f 1//1 2//1 3//1 4//1
      usemtl glass
      f 1 2 3
    `);

    expect(parts.map((part) => part.material)).toEqual(["paint", "glass"]);
    const [paint, glass] = parts;
    expect(paint!.positions).toHaveLength(4 * 3);
    // A quad fans into two triangles.
    expect(paint!.indices).toHaveLength(6);
    expect(glass!.indices).toHaveLength(3);
    expect([...paint!.normals.slice(0, 3)]).toEqual([0, 0, 1]);
  });

  it("derives a face normal when no vn is supplied", () => {
    const [part] = parseObj(`
      v 0 0 0
      v 1 0 0
      v 0 1 0
      f 1 2 3
    `);
    expect(part!.normals).toHaveLength(9);
    expect([...part!.normals.slice(0, 3)]).toEqual([0, 0, 1]);
  });

  it("resolves negative vertex indices against the end", () => {
    const [part] = parseObj(`
      v 0 0 0
      v 1 0 0
      v 0 1 0
      f -3 -2 -1
    `);
    expect([...part!.positions]).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  });
});
