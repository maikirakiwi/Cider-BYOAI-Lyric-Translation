import { copyFile } from "node:fs/promises";
import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/plugin.js",
  bundle: true,
  format: "esm",
  target: "es2022",
});
await copyFile("plugin.yml", "dist/plugin.yml");
