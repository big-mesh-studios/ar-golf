/** The level worker's tiny protocol. */

import type { BakedLevel, LevelProgress } from "@ar-golf/course";

export type LevelRequest = { readonly type: "bake" };

export type LevelResponse =
  | ({ readonly type: "progress" } & LevelProgress)
  | { readonly type: "done"; readonly level: BakedLevel }
  | { readonly type: "error"; readonly message: string };
