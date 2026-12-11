import { defineConfig } from "tsup";

// core and gateway are workspace-only: bundle them in, keep every published dependency external.
export default defineConfig({
  entry: { index: "src/index.ts", core: "src/core.ts", cli: "src/cli.ts" },
  format: ["esm"],
  platform: "node",
  target: "node22",
  noExternal: [/^@poisonpill\/(core|gateway)$/],
  dts: { entry: { index: "src/index.ts", core: "src/core.ts" }, resolve: [/^@poisonpill\//] },
  tsconfig: "../../tsconfig.build.json",
  clean: true,
});
