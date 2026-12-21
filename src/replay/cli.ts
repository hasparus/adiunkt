import { Effect } from "effect";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import type { Entry } from "../journal.ts";

import { serialize } from "../journal.ts";
import { usage } from "../meter.ts";
import { allowance, live } from "./live.ts";
import { recorded, run } from "./runner.ts";
import { eventSchema, page, thread, segment } from "./trace.ts";

const {
  values,
  positionals: [mode, ...files],
} = parseArgs({
  allowPositionals: true,
  options: {
    from: { type: "string" },
    repo: { type: "string" },
    directory: { type: "string" },
    live: { type: "boolean" },
    save: { type: "string" },
    compare: { type: "boolean" },
  },
});
if (!mode || !["list", "replay", "fork", "rerun"].includes(mode) || files.length === 0)
  throw new Error(
    "Usage: nub run trace <list|replay|fork|rerun> <export.json...> [--from seq] [--compare] [--live --directory checkout]",
  );
const parts = thread(files.map((file) => page.parse(JSON.parse(readFileSync(file, "utf8")))));
const from = values.from === undefined ? undefined : Number(values.from);
const part =
  from === undefined ? parts[0] : parts.find((p) => p.events.some((e) => e.seq === from));
if (!part) throw new Error("Missing session or checkpoint");
const t = segment(part);
const point = t.points.find((p) => p.seq === from);
if ((from !== undefined && !point) || (mode === "fork" && !point) || (mode === "rerun" && point))
  throw new Error("Choose a checkpoint for fork or omit --from to rerun");
if (mode === "list") {
  console.table(
    parts.flatMap((part) => {
      const trace = segment(part);
      return trace.timeline.map((row) => ({
        ...row,
        checkpoint: trace.points.find((p) => p.seq === row.seq)?.review.head.slice(0, 10) ?? "",
      }));
    }),
  );
} else {
  const fresh = mode === "fork" || mode === "rerun";
  if (fresh !== !!values.live)
    throw new Error("Only fork and rerun use paid inference. Pass --live explicitly.");
  const cost = usage();
  const events: Entry[] = [];
  const opts = point ?? t.points[0];
  const repo = values.repo || opts?.repository;
  const key = process.env.DEEPSEEK_API_KEY;
  if (fresh && (!repo || !values.directory || !key))
    throw new Error("Provide --directory, --repo owner/name and DEEPSEEK_API_KEY");
  const folder = values.save;
  if (folder) {
    if (!fresh) throw new Error("Only new runs can be saved");
    mkdirSync(folder, { mode: 0o700 });
  }
  const services =
    fresh && key && repo && values.directory
      ? live(t, {
          key,
          repository: repo,
          directory: values.directory,
          events,
          ...(folder && {
            artifact: (id: string, data: string) =>
              writeFileSync(join(folder, id), data, {
                encoding: "base64",
                mode: 0o600,
                flag: "wx",
              }),
          }),
          budget: allowance(500_000_000),
          cost,
          ...(from !== undefined && { from }),
        })
      : recorded(t, from);
  const started = Date.now();
  const output = await Effect.runPromise(run(t, from).pipe(Effect.provide(services)));
  const parent = { task: t.task, agent: t.agent, from: from ?? "email" };
  if (folder) {
    events.push(
      { kind: "sent", text: output.email },
      {
        kind: "stage",
        stage: output.stage,
        elapsed: Date.now() - started,
        pr: output.pr,
        attempts: output.stages.length,
        usage: cost,
      },
    );
    const history = events.map((event, i) => ({
      seq: i + 1,
      task: t.task,
      event: eventSchema.parse(JSON.parse(serialize(event))),
    }));
    writeFileSync(
      join(folder, "session.json"),
      JSON.stringify({ version: 1, parent, agent: t.agent, events: history, next: null }),
      { mode: 0o600, flag: "wx" },
    );
  }
  console.log(
    JSON.stringify(
      {
        parent,
        mode,
        ...(values.compare && {
          original: {
            stage: t.finalStage?.stage,
            email: t.original,
            ms: t.finalStage?.elapsed,
            nano: t.finalStage?.usage.nano,
          },
        }),
        result: { ...output, ms: Date.now() - started, cost },
        ...(folder && { folder }),
      },
      null,
      2,
    ),
  );
}
