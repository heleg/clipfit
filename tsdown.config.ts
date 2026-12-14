import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/clipfit.ts"],
  format: ["esm"],
  platform: "node",
  outDir: "dist",
  clean: true,
  dts: false,
});
