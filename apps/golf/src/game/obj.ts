/**
 * A tiny Wavefront OBJ reader, just enough for the recycled kart model.
 *
 * The model has positions, normals and materials but no textures we use. Faces
 * are fanned into triangles and grouped by `usemtl`, so each part can get its
 * own flat colour without pulling in a full OBJ/MTL loader.
 */

export interface ObjPart {
  readonly material: string;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
}

type Vec3 = readonly [number, number, number];

interface Corner {
  readonly position: number;
  readonly normal: number;
}

const parseVertexRef = (
  token: string,
  positions: number,
  normals: number,
): Corner => {
  const parts = token.split("/");
  const read = (text: string | undefined, count: number): number => {
    if (text === undefined || text === "") return -1;
    const value = Number.parseInt(text, 10);
    if (Number.isNaN(value)) return -1;
    // OBJ indices are 1-based; negative indices count back from the end.
    return value < 0 ? count + value : value - 1;
  };
  return {
    position: read(parts[0], positions),
    normal: read(parts[2], normals),
  };
};

const faceNormal = (a: Vec3, b: Vec3, c: Vec3): Vec3 => {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz) || 1;
  return [nx / length, ny / length, nz / length];
};

/** Reads an OBJ into one drawable part per material, in model space. */
export const parseObj = (text: string): ObjPart[] => {
  const positions: Vec3[] = [];
  const normals: Vec3[] = [];
  const parts = new Map<
    string,
    { positions: number[]; normals: number[]; indices: number[] }
  >();
  let material = "default";

  const partFor = (name: string) => {
    let part = parts.get(name);
    if (part === undefined) {
      part = { positions: [], normals: [], indices: [] };
      parts.set(name, part);
    }
    return part;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const fields = line.split(/\s+/);
    const keyword = fields[0];
    if (keyword === "v") {
      positions.push([Number(fields[1]), Number(fields[2]), Number(fields[3])]);
    } else if (keyword === "vn") {
      normals.push([Number(fields[1]), Number(fields[2]), Number(fields[3])]);
    } else if (keyword === "usemtl") {
      material = fields.slice(1).join(" ") || "default";
    } else if (keyword === "f") {
      const corners = fields
        .slice(1)
        .map((token) => parseVertexRef(token, positions.length, normals.length))
        .filter((corner) => corner.position >= 0);
      if (corners.length < 3) continue;

      const part = partFor(material);
      const base = part.positions.length / 3;
      const fallback = faceNormal(
        positions[corners[0]!.position]!,
        positions[corners[1]!.position]!,
        positions[corners[2]!.position]!,
      );
      for (const corner of corners) {
        const position = positions[corner.position]!;
        const normal = normals[corner.normal] ?? fallback;
        part.positions.push(position[0], position[1], position[2]);
        part.normals.push(normal[0], normal[1], normal[2]);
      }
      // Fan triangulation handles the odd quad in the file.
      for (let i = 1; i < corners.length - 1; i++) {
        part.indices.push(base, base + i, base + i + 1);
      }
    }
  }

  return [...parts.entries()].map(([name, part]) => ({
    material: name,
    positions: new Float32Array(part.positions),
    normals: new Float32Array(part.normals),
    indices: new Uint32Array(part.indices),
  }));
};
