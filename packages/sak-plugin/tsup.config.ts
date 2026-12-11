import { defineConfig } from "tsup";

// Bundles Quarantine's sanitizer (not its MCP proxy, which needs Deno and the CoinGecko MCP)
// and the wallet wrapper. The Guard stays a dependency.
export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  platform: "node",
  target: "node22",
  noExternal: [/^@poisonpill\/(core|quarantine|sak-adapter)(\/.*)?$/],
  dts: { entry: { index: "src/index.ts" }, resolve: [/^@poisonpill\/(core|quarantine|sak-adapter)(\/.*)?$/] },
  tsconfig: "../../tsconfig.build.json",
  clean: true,
});
