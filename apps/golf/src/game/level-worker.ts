/**
 * Bakes the whole course off the main thread: height field, surfaces, trees,
 * then every chunk at every LOD. A finite level means nothing has to stream
 * later — the loading bar is the entire world being built once.
 */

import {
  DEFAULT_COURSE,
  bakeCourse,
  buildChunkMesh,
  chunkCount,
  type ChunkMeshData,
} from "@ar-golf/course";
import { cutCupHoles } from "./cup-cutter";
import type { LevelRequest, LevelResponse } from "./level-protocol";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<LevelRequest>) => void) | null;
  postMessage(message: LevelResponse, transfer?: Transferable[]): void;
};

const post = (message: LevelResponse, transfer?: Transferable[]): void => {
  if (transfer === undefined) {
    scope.postMessage(message);
  } else {
    scope.postMessage(message, transfer);
  }
};

scope.onmessage = (event: MessageEvent<LevelRequest>): void => {
  if (event.data.type !== "bake") return;

  try {
    const course = bakeCourse(DEFAULT_COURSE, (progress) => {
      post({ type: "progress", ...progress });
    });

    const counts = chunkCount(course);
    const chunkMeshes: ChunkMeshData[] = [];
    const total = counts.x * counts.z * course.spec.lodSteps.length;
    let done = 0;

    for (let chunkZ = 0; chunkZ < counts.z; chunkZ++) {
      for (let chunkX = 0; chunkX < counts.x; chunkX++) {
        for (let lod = 0; lod < course.spec.lodSteps.length; lod++) {
          const mesh = buildChunkMesh(course, chunkX, chunkZ, lod);
          chunkMeshes.push(lod === 0 ? cutCupHoles(mesh, course) : mesh);
          done += 1;
        }
      }
      post({
        type: "progress",
        phase: "Meshing chunks",
        done,
        total,
      });
    }

    const level = {
      course,
      chunkMeshes,
      chunkCountX: counts.x,
      chunkCountZ: counts.z,
    };

    const transfer: Transferable[] = [
      course.heights.buffer as ArrayBuffer,
      course.surfaces.buffer as ArrayBuffer,
    ];
    for (const mesh of chunkMeshes) {
      transfer.push(
        mesh.positions.buffer as ArrayBuffer,
        mesh.normals.buffer as ArrayBuffer,
        mesh.colors.buffer as ArrayBuffer,
        mesh.indices.buffer as ArrayBuffer,
      );
    }

    post({ type: "done", level }, transfer);
  } catch (error) {
    post({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
