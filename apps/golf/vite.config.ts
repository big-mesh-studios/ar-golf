import { defineConfig } from "vitest/config";
import solid from "vite-plugin-solid";

export default defineConfig({
  base: "./",
  plugins: [
    solid({
      ssr: false,
      include: /\.[jt]sx$/,
      refresh: { disabled: process.env.VITEST === "true" },
    }),
  ],
  server: {
    host: "127.0.0.1",
  },
  worker: {
    format: "es",
  },
  optimizeDeps: {
    entries: ["index.html"],
  },
  test: {
    environment: "node",
  },
});
