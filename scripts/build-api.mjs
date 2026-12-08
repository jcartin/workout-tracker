import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
await mkdir("build", { recursive: true });
await build({
  entryPoints: ["api/handler.mjs"],
  outfile: "build/handler.cjs",
  platform: "node",
  target: "node22",
  format: "cjs",
  bundle: true,
  external: ["pg-native"],
});
execFileSync("zip", ["-q", "workout-api.zip", "handler.cjs"], { cwd: "build" });
