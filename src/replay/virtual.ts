import type { github } from "../github.ts";
import type { Inspection, Inspect } from "../preview.ts";

import { digest } from "../auth.ts";
import { allowedPath, applyChange, type Change } from "../project.ts";

export function virtual(
  git: Pick<ReturnType<typeof github>, "read" | "diff" | "snapshot">,
  start: string,
  root = start,
  preview?: Inspect,
) {
  let head = start;
  const edits: Change[] = [];
  const files = new Map<string, string | null>();
  function current(base: string) {
    if (base !== head) throw new Error("Stale replay revision");
  }
  async function read(base: string, path: string) {
    if (!allowedPath(path)) throw new Error("Unsupported replay path");
    if (base === root) return git.read(root, path);
    current(base);
    return files.has(path) ? (files.get(path) ?? null) : git.read(start, path);
  }
  return {
    read,
    async snapshot(version = head) {
      current(version);
      const source = await git.snapshot(start);
      const paths = new Set(source.paths.filter(allowedPath));
      for (const [path, value] of files) {
        if (value === null) paths.delete(path);
        else paths.add(path);
      }
      return { base: head, tree: source.tree, paths: [...paths].sort() };
    },
    async commit(base: string, changes: Change[]) {
      current(base);
      const pending = new Map<string, string | null>();
      for (const change of changes) {
        const { path } = change;
        const old = pending.has(path) ? (pending.get(path) ?? null) : await read(base, path);
        pending.set(path, applyChange(old, change));
      }
      head = (await digest(base + JSON.stringify(changes))).slice(0, 40);
      for (const [path, value] of pending) files.set(path, value);
      edits.push(...changes);
      return head;
    },
    async diff(base: string, version: string) {
      current(version);
      if (base !== root) throw new Error("Outside replay snapshot");
      const original = root === start ? "" : await git.diff(root, start);
      const text =
        original +
        (edits.length > 0 ? "\nSequential edits from " + start + "\n" + JSON.stringify(edits) : "");
      if (new TextEncoder().encode(text).length > 32_768) throw new Error("Comparison too large");
      return text;
    },
    async inspect(base: string, query: Inspection) {
      current(base);
      if (!preview) throw new Error("Preview unavailable");
      return preview(start, { ...query, changes: [...edits, ...query.changes] });
    },
  };
}
