/**
 * The parts of Quarantine with no MCP or CoinGecko-MCP dependency: the detector, the taint
 * ledger and the sanitizer. Import from "@poisonpill/quarantine/core" to embed Quarantine in
 * an agent's own data path, as @poisonpill/sak-plugin does.
 */
export * from "./detector.js";
export * from "./ledger.js";
export * from "./sanitize.js";
export * from "./inspect.js";
