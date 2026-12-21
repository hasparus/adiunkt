import { Effect } from "effect";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { run } from "../../sandbox/protocol.ts";
import { revision } from "../checkpoint.ts";
import { overlay, capture, type Inspection } from "../preview.ts";
import { allowedPath, applyChange, type Change } from "../project.ts";

export const workspace = (directory: string, start: string, original = start) =>
  Effect.acquireRelease(
    Effect.sync(() => mkdtempSync(join(tmpdir(), "adiunkt-"))),
    (dir) =>
      Effect.sync(() => {
        rmSync(dir, { recursive: true, force: true });
      }),
  ).pipe(
    Effect.map((dir) => {
      const source = realpathSync(directory);
      const objects = execFileSync(
        "git",
        ["-C", source, "rev-parse", "--path-format=absolute", "--git-path", "objects"],
        { encoding: "utf8" },
      ).trim();
      const env = {
        PATH: process.env.PATH,
        GIT_LITERAL_PATHSPECS: "1",
        GIT_CONFIG_NOSYSTEM: "1",
        HOME: dir,
        GIT_ALTERNATE_OBJECT_DIRECTORIES: objects,
        EMAIL: "local@example.invalid",
        GIT_AUTHOR_NAME: "Replay",
        GIT_COMMITTER_NAME: "Replay",
      };
      const git = (args: string[], input?: string) =>
        execFileSync("git", args, { cwd: dir, env, encoding: "utf8", input, maxBuffer: 2_000_000 });
      git(["init", "--bare", "--quiet"]);
      let head = revision.parse(start);
      const root = revision.parse(original);
      if (root !== head) git(["-C", source, "merge-base", "--is-ancestor", root, head]);
      git(["read-tree", head]);
      const paths = () =>
        git(["ls-files", "--stage", "-z"])
          .split("\0")
          .filter((s) => s.startsWith("100644 "))
          .map((s) => s.slice(s.indexOf("\t") + 1))
          .filter(allowedPath);
      const file = async (version: string, path: string) => {
        if ((version !== head && version !== root) || !allowedPath(path))
          throw new Error("Outside replay snapshot");
        if (!git(["ls-tree", version, "--", path]).startsWith("100644 ")) return null;
        const content = git(["show", version + ":" + path]);
        if (new TextEncoder().encode(content).length > 375_000 || content.includes("\0"))
          throw new Error("Unsupported replay file");
        return content;
      };
      const read = async (base: string, path: string) => {
        if (base !== head) throw new Error("Stale replay revision");
        return file(base, path);
      };
      return {
        read: file,
        snapshot: async (version?: string) => {
          if (version && version !== head) throw new Error("Stale replay revision");
          return { base: head, tree: git(["write-tree"]).trim(), paths: paths() };
        },
        diff: async (base: string, version: string) => {
          if (base !== root || version !== head) throw new Error("Outside replay snapshot");
          const names = git(["diff", "--name-only", "--no-renames", "-z", root, head, "--"])
            .split("\0")
            .filter(Boolean);
          if (!names.every(allowedPath)) throw new Error("Outside replay snapshot");
          const text = git(["diff", "--no-ext-diff", "--no-textconv", root, head, "--"]);
          if (new TextEncoder().encode(text).length > 32_768)
            throw new Error("Comparison too large");
          return text;
        },
        commit: async (base: string, changes: Change[]) => {
          const files = new Map<string, string | null>();
          for (const change of changes) {
            const { path } = change;
            const old = files.has(path) ? (files.get(path) ?? null) : await read(base, path);
            files.set(path, applyChange(old, change));
          }
          for (const [path, value] of files) {
            const blob =
              value === null
                ? "0 " + "0".repeat(40)
                : "100644 " + git(["hash-object", "-w", "--stdin"], value).trim();
            git(["update-index", "--index-info"], blob + "\t" + path + "\n");
          }
          head = git([
            "commit-tree",
            git(["write-tree"]).trim(),
            "-p",
            head,
            "-m",
            "Simulated proposal",
          ]).trim();
          return head;
        },
        async inspect(base: string, query: Inspection) {
          const files = await overlay({ read }, base, query);
          if (base !== head) throw new Error("Stale inspection");
          for (const file of ["package.json", "bun.lock", "package-lock.json"]) {
            const blob = git(["ls-files", "--stage", "--", file]).split(" ")[1];
            if (
              blob &&
              git(["hash-object", "--no-filters", "--", join(source, file)]).trim() !== blob
            )
              throw new Error("Dependencies changed");
          }
          const tar = join(dir, "source.tar");
          git(["archive", "--output=" + tar, head]);
          const { changes: _changes, ...browser } = query;
          const input = JSON.stringify(run.parse({ ...browser, settings: {}, files }));
          const command = container(tar, realpathSync(join(source, "node_modules")));
          command.child.stdin?.end(input);
          const { stdout } = await command;
          return capture.parse(JSON.parse(stdout));
        },
      };
    }),
  );

function container(tar: string, dependencies: string) {
  const script = realpathSync("sandbox/replay.ts");
  if ([tar, dependencies, script].some((path) => path.includes(":")))
    throw new Error("Invalid mount");
  const execution = promisify(execFile)(
    "docker",
    [
      "run",
      "--rm",
      "--pull=never",
      "--network=none",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--memory=2g",
      "--pids-limit=384",
      "-i",
      "-v",
      tar + ":/source.tar:ro",
      "-v",
      dependencies + ":/installed:ro",
      "-v",
      script + ":/runner/replay.ts:ro",
      "adiunkt-replay:local",
      "node",
      "/runner/replay.ts",
    ],
    { timeout: 160_000, maxBuffer: 5_000_000, encoding: "utf8" },
  );

  return execution;
}
