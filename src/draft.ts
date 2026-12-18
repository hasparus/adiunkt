import { z } from "zod";

import type { github } from "./github.ts";

import { answer, applyChange, sourcePath, type Job } from "./poppy.ts";

const request = z.union([z.strictObject({ read: z.array(z.string()).min(1).max(10) }), answer]);
export type Proposal = { base: string; tree: string; result: z.infer<typeof answer> };
type Snapshot = Pick<ReturnType<typeof github>, "snapshot" | "read">;

export async function plan(job: Job, git: Snapshot, complete: (input: string) => Promise<string>) {
  const { base, tree, paths } = await git.snapshot();
  const files = new Map<string, string>();
  for (let turn = 0; turn < 6; turn++) {
    const input = JSON.stringify({
      subject: job.subject,
      text: job.text,
      paths,
      files: Object.fromEntries(files),
    });
    const result = request.parse(JSON.parse(await complete(input)));
    if ("read" in result) {
      for (const path of new Set(result.read)) {
        if (!paths.includes(path) || !sourcePath(path)) throw new Error("Outside snapshot");
        if (files.has(path)) continue;
        const text = await git.read(base, path);
        if (text === null) throw new Error("Missing file");
        files.set(path, text);
      }
      continue;
    }
    const updated = new Map<string, string | null>(files);
    for (const edit of result.changes) {
      if (paths.includes(edit.path) && !files.has(edit.path)) throw new Error("Unread file");
      if (edit.after === null) throw new Error("Deletion unavailable");
      updated.set(edit.path, applyChange(updated.get(edit.path) ?? null, edit, sourcePath));
    }
    if (JSON.stringify(result).length > 50_000) throw new Error("Proposal too large");
    return { base, tree, result };
  }
  throw new Error("Incomplete task");
}
