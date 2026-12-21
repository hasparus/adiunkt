import { execFileSync } from "node:child_process";

execFileSync("cp", ["-R", "/installed", "node_modules"]);
execFileSync("tar", [
  "xf",
  "/source.tar",
  "--no-same-owner",
  "--exclude=.env*",
  "--exclude=.npmrc",
  "--exclude=.git",
  "--exclude=node_modules",
]);
await import("./check.ts");
