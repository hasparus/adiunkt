import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { json } from "node:stream/consumers";

import { dependencies } from "./protocol.ts";

const { manifest, lockfile, lock } = dependencies.parse(await json(process.stdin));
const dir = mkdtempSync("/deps/install-");
const options = { cwd: dir, env: { ...process.env, HOME: dir }, stdio: "inherit" } as const;
try {
  writeFileSync(dir + "/package.json", manifest);
  writeFileSync(dir + "/" + lockfile, lock);
  if (lockfile === "bun.lock") {
    const args = ["install", "--frozen-lockfile", "--ignore-scripts", "--network-concurrency=12"];
    const first = spawnSync("bun", args, options);
    if (first.status !== 0) execFileSync("bun", args, options);
  } else {
    execFileSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], options);
  }
  if (existsSync(dir + "/node_modules")) renameSync(dir + "/node_modules", "/app/node_modules");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
