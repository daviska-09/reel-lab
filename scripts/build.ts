import { readFileSync, rmSync } from "node:fs";
import { gzipSync } from "node:zlib";

rmSync("dist", { recursive: true, force: true });

const entrypoints = [
  "src/index.ts",
  "src/cloth.ts",
  "src/renderer.ts",
  "src/element.ts",
];

const result = await Bun.build({
  entrypoints,
  outdir: "dist",
  format: "esm",
  target: "browser",
  splitting: true,
  minify: true,
  sourcemap: "external",
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

const tsc = Bun.spawnSync(["bunx", "tsc", "--emitDeclarationOnly"], {
  stdout: "inherit",
  stderr: "inherit",
});
if (tsc.exitCode !== 0) process.exit(tsc.exitCode);

console.log("\nBuild outputs:");
for (const out of result.outputs) {
  if (out.path.endsWith(".map")) continue;
  const bytes = readFileSync(out.path);
  const gz = gzipSync(bytes).byteLength;
  const rel = out.path.replace(process.cwd(), "").replace(/^[/\\]/, "");
  console.log(
    `  ${rel.padEnd(28)} ${(bytes.byteLength / 1024).toFixed(1).padStart(6)} KB  (${(gz / 1024).toFixed(1)} KB gzip)`
  );
}
