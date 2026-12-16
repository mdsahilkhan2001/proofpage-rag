import { build } from "esbuild";

// One bundle per process. npm packages stay external; our shared package is compiled in.
await build({
  entryPoints: ["src/server.ts", "src/worker.ts", "src/migrate.ts", "src/pdf/extract-child.ts"],
  entryNames: "[name]",
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  packages: "external",
  alias: { "@proofpage/shared": "../../packages/shared/src/index.ts" },
  sourcemap: true,
});
