import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", mcp: "src/mcp.ts" },
  format: ["esm"],
  platform: "node",
  target: "node22",
  noExternal: [/^@poisonpill\/core$/],
  dts: { entry: { index: "src/index.ts" }, resolve: [/^@poisonpill\/core$/] },
  tsconfig: "../../tsconfig.build.json",
  clean: true,
});
