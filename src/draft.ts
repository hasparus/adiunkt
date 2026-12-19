import { z } from "zod";

import type { github } from "./github.ts";

import { answer, applyChange, sourcePath, type Job } from "./poppy.ts";
import { inspection, tooling, type Inspect } from "./preview.ts";

const request = z.union([
  z.strictObject({ inspect: inspection }),
  z.strictObject({ read: z.array(z.string()).min(1).max(10) }),
  answer,
]);
export type Proposal = { base: string; tree: string; result: z.infer<typeof answer> };
type Snapshot = Pick<ReturnType<typeof github>, "snapshot" | "read">;

export async function plan(
  job: Job,
  git: Snapshot,
  complete: (input: string, image?: string) => Promise<string>,
  inspect?: Inspect,
) {
  const { base, tree, paths } = await git.snapshot();
  const available = new Set(paths);
  const files = new Map<string, string>();
  let image: string | undefined;
  const observations: object[] = [];
  for (let turn = 0; turn < 14; turn++) {
    const input = JSON.stringify({
      tool: inspect ? tooling + ' Call with {"inspect":{...}}.' : undefined,
      observations,
      subject: job.subject,
      text: job.text,
      thread: job.context,
      paths,
      files: Object.fromEntries(files),
    });
    const result = request.parse(JSON.parse(await complete(input, image)));
    if ("inspect" in result) {
      if (!inspect) throw new Error("No inspection tool");
      try {
        const { jpeg, ...metrics } = await inspect(base, result.inspect);
        image = jpeg;
        observations.push({ request: result.inspect, ...metrics });
      } catch {
        image = undefined;
        observations.push({
          request: result.inspect,
          error: "Preview failed. Check edits, selector and dev server.",
        });
      }
      continue;
    }
    if ("read" in result) {
      for (const path of new Set(result.read)) {
        if (!available.has(path) || !sourcePath(path)) throw new Error("Outside snapshot");
        if (files.has(path)) continue;
        const text = await git.read(base, path);
        if (text === null) throw new Error("Missing file");
        files.set(path, text);
      }
      continue;
    }
    const updated = new Map<string, string | null>(files);
    for (const edit of result.changes) {
      if (available.has(edit.path) && !files.has(edit.path)) throw new Error("Unread file");
      if (edit.after === null) throw new Error("Deletion unavailable");
      updated.set(edit.path, applyChange(updated.get(edit.path) ?? null, edit, sourcePath));
    }
    if (JSON.stringify(result).length > 50_000) throw new Error("Proposal too large");
    return { base, tree, result };
  }
  throw new Error("Incomplete task");
}
