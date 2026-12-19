import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, renameSync } from "node:fs";

function prepare() {
  const locks = ["bun.lock", "package-lock.json"].filter((file) => existsSync("/app/" + file));
  const [lock] = locks;
  if (!lock || locks.length !== 1) return 2;
  for (const name of ["package.json", lock]) {
    const source = "/app/" + name;
    if (!lstatSync(source).isFile()) return 2;
    copyFileSync(source, name);
  }

  if (lock === "bun.lock") {
    const args = ["install", "--frozen-lockfile", "--ignore-scripts", "--network-concurrency=12"];
    const first = spawnSync("bun", args, { stdio: "inherit" });
    if (first.status !== 0) execFileSync("bun", args, { stdio: "inherit" });
  } else {
    execFileSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], {
      stdio: "inherit",
    });
  }
  if (existsSync("node_modules")) renameSync("node_modules", "/app/node_modules");
  return 0;
}

process.exitCode = prepare();
