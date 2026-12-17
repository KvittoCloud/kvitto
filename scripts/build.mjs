// Compile the TypeScript entry points to plain JavaScript in dist/ for the npm package.
// Node cannot strip types from files inside node_modules, so the published package runs dist/*.js.
// Dependencies stay external (they are installed from package.json).
import { build } from "esbuild";
import { chmodSync, rmSync } from "node:fs";

const entries = { cli: "src/cli.ts", server: "src/server.ts", "mcp-server": "src/mcp-server.ts", "demo-agent": "src/demo-agent.ts" };
rmSync("dist", { recursive: true, force: true });
await build({
  entryPoints: entries,
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  packages: "external",
  banner: { js: "#!/usr/bin/env node" },
  logLevel: "info",
});
for (const name of Object.keys(entries)) chmodSync(`dist/${name}.js`, 0o755);
