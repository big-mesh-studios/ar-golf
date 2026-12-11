// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createGolfCommands } from "./console-commands";
import type { ResolutionControl } from "../render/resolution-controller";
import type { FullscreenControl, ScreenOrientation } from "./fullscreen";

const build = () => {
  const calls: string[] = [];
  let active = false;
  let scale = 1;

  const resolution: ResolutionControl = {
    get scale() {
      return scale;
    },
    describe: () => "resolution: 100% of the display resolution",
    setAuto: () => {
      calls.push("auto");
      return "adapting";
    },
    setFixed: (next) => {
      scale = next;
      calls.push(`fixed:${next}`);
      return "pinned";
    },
  };

  const fullscreen: FullscreenControl = {
    get active() {
      return active;
    },
    enter: async (orientation: ScreenOrientation = "landscape") => {
      active = true;
      calls.push(`enter:${orientation}`);
      return "entered";
    },
    exit: async () => {
      active = false;
      calls.push("exit");
      return "exited";
    },
  };

  return {
    commands: createGolfCommands(resolution, fullscreen),
    calls,
    setActive: (value: boolean) => {
      active = value;
    },
  };
};

describe("golf console commands", () => {
  it("lists the commands in /help", () => {
    const names = build()
      .commands.help()
      .map((command) => command.name);
    expect(names).toContain("/fullscreen");
    expect(names).toContain("/render:resolution");
    expect(names).toContain("/resolution");
  });

  it("turns adaptive resolution on and pins a scale", () => {
    const { commands, calls } = build();
    expect(commands.run("/render:resolution auto")).toBe("adapting");
    expect(commands.run("/render:resolution 0.75")).toBe("pinned");
    expect(calls).toEqual(["auto", "fixed:0.75"]);
  });

  it("accepts a percentage through the short alias", () => {
    const { commands, calls } = build();
    expect(commands.run("/resolution 80")).toBe("pinned");
    expect(commands.run("/resolution 0.5")).toBe("pinned");
    expect(calls).toEqual(["fixed:0.8", "fixed:0.5"]);
  });

  it("rejects an out-of-range resolution", () => {
    const { commands, calls } = build();
    expect(commands.run("/render:resolution 4")).toContain("usage");
    expect(commands.run("/render:resolution 250")).toContain("usage");
    expect(calls).toEqual([]);
  });

  it("enters fullscreen when not active and leaves when active", async () => {
    const first = build();
    expect(await first.commands.run("/fullscreen")).toBe("entered");
    expect(first.calls).toEqual(["enter:landscape"]);

    const second = build();
    second.setActive(true);
    expect(await second.commands.run("/fullscreen")).toBe("exited");
    expect(second.calls).toEqual(["exit"]);
  });

  it("honours an explicit fullscreen argument and orientation", async () => {
    const { commands, calls } = build();
    await commands.run("/fullscreen true portrait");
    await commands.run("/fullscreen false");
    expect(calls).toEqual(["enter:portrait", "exit"]);
  });

  it("completes command names by prefix", () => {
    expect(build().commands.complete("/full")).toEqual(["/fullscreen"]);
  });
});
