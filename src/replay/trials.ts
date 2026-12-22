import { Effect } from "effect";
import { z } from "zod";

import type { github } from "../github.ts";
import type { Entry, journal } from "../journal.ts";
import type { inference } from "../model.ts";
import type { Inspect } from "../preview.ts";

import { digest } from "../auth.ts";
import { usage, type Usage } from "../meter.ts";
import { allowance, fresh } from "./fresh.ts";
import { inspectMessage, messages, selection, type History } from "./inspect.ts";
import { run } from "./runner.ts";
import { virtual } from "./virtual.ts";

type Budget = NonNullable<Parameters<typeof inference>[1]>;
export function capped(monthly: Budget) {
  const local = allowance(500_000_000);
  const keys = new Map<string, string>();
  return {
    async reserve() {
      const id = local.reserve();
      keys.set(id, await monthly.reserve());
      return id;
    },
    async settle(id: string, cost: number) {
      const key = keys.get(id);
      if (!key) throw new Error("Missing reservation");
      local.settle(id, cost);
      keys.delete(id);
      await monthly.settle(key, cost);
    },
  };
}

export type TrialJob = { inbox: string; task: string; trial: string };
export type Trial = {
  id: string;
  message: number;
  from: number | "email";
  created: number;
  status: "queued" | "running" | "finished" | "failed";
  stage?: string;
  elapsed: number;
  usage: Usage;
  files: string[];
  problem?: string;
};
export type Trials = {
  list: (task: string) => Trial[];
  history: History;
  enabled: boolean;
  local: boolean;
};
const submission = selection
  .pick({ task: true, message: true, from: true })
  .required()
  .extend({ nonce: z.uuid() });
const key = (task: string, id = "") => "trial:" + task + ":" + id;

export function trials(
  kv: SyncKvStorage,
  original: History,
  history: ReturnType<typeof journal>,
  agent: string,
  repository: string,
) {
  function list(task: string) {
    return Array.from(kv.list<Trial>({ prefix: key(task) }), ([, trial]) => trial).sort(
      (a, b) => b.created - a.created,
    );
  }
  async function source(
    url: URL,
    task: string,
    { message, from }: Pick<Trial, "message" | "from">,
  ) {
    const session = await messages(original, agent, url, task);
    const part = session.parts.find((p) => p.events[0]?.seq === message);
    const trace = part && inspectMessage(part);
    if (!trace || trace.points.some((p) => p.repository && p.repository !== repository))
      return null;
    if (from === "email" ? !trace.initial?.base : !trace.points.some((p) => p.seq === from))
      return null;
    return trace;
  }
  async function enqueue(req: Request, send: (job: TrialJob) => Promise<void>) {
    const data = submission.safeParse(Object.fromEntries(new URLSearchParams(await req.text())));
    if (!data.success) return new Response(null, { status: 400 });
    const { task, message, from, nonce } = data.data;
    const url = new URL(req.url);
    if (!(await source(url, task, data.data).catch(() => null)))
      return new Response(null, { status: 400 });
    const id = await digest(task + nonce);
    const path = key(task, id);
    const existing = kv.get<Trial>(path);
    if (!existing) {
      const item: Trial = {
        id,
        message,
        from,
        created: Date.now(),
        status: "queued",
        elapsed: 0,
        usage: usage(),
        files: [],
      };
      kv.put(path, item);
      try {
        await send({ inbox: agent, task, trial: id });
      } catch {
        if (kv.get<Trial>(path)?.status === "queued")
          kv.put(path, { ...item, status: "failed", problem: "Queue unavailable" });
      }
    }
    url.search = new URLSearchParams({
      task,
      message: String(existing?.message ?? message),
      trial: id,
    }).toString();
    url.hash = "trial";
    return Response.redirect(url.href, 303);
  }
  async function execute(
    { task, trial }: TrialJob,
    options: {
      key: string | undefined;
      git: Pick<ReturnType<typeof github>, "snapshot" | "read" | "diff">;
      preview: Inspect | undefined;
      monthly: Budget;
      prOnly: boolean;
    },
  ) {
    const path = key(task, trial);
    const item = kv.get<Trial>(path);
    if (item?.status !== "queued") return;
    const started = Date.now();
    const save = () => {
      item.elapsed = Date.now() - started;
      kv.put(path, item);
    };
    item.status = "running";
    save();
    const record = (event: Entry) => {
      history.record(trial, event);
      save();
    };
    let step = "Loading the recorded message";
    try {
      const t = await source(new URL("https://review.invalid"), task, item);
      if (!t || !options.key) throw new Error("Unavailable");
      const from = item.from === "email" ? undefined : item.from;
      const inspect = options.preview;
      const preview: Inspect | undefined =
        inspect &&
        (async (start, query) => {
          const shot = await inspect(start, query);
          item.files.push(shot.screenshot);
          if (shot.video) item.files.push(shot.video);
          return shot;
        });
      const services = fresh(t, {
        key: options.key,
        repository,
        prOnly: options.prOnly,
        local: Boolean(preview),
        workspace: (start, root) => Effect.sync(() => virtual(options.git, start, root, preview)),
        cost: item.usage,
        budget: capped(options.monthly),
        ...(from !== undefined && { from }),
        record(event) {
          if (event.kind === "checkpoint") step = "Verifying the proposal";
          if (event.kind === "turn")
            step = event.answer ? "Validating the model response" : "Requesting a model response";
          record(event);
        },
      });
      step = from ? "Verifying the proposal" : "Reading the source revision";
      const result = await Effect.runPromise(run(t, from).pipe(Effect.provide(services)));
      item.stage = result.stage === "ready" && options.prOnly ? "pr" : result.stage;
      record({ kind: "sent", text: result.email });
      record({
        kind: "stage",
        stage: item.stage,
        elapsed: Date.now() - started,
        attempts: result.stages.length,
        usage: item.usage,
        pr: result.pr,
      });
      item.status = "finished";
    } catch (error) {
      const reason =
        error instanceof Error &&
        /^(GitHub \d{3}|Monthly inference budget reached|Replay budget exhausted|Incomplete model response|No answer|Comparison too large|Inspect the final edits before proposing them|Incomplete comparison|Stale replay revision|Incomplete patch|Replay exceeded the queue retry limit)$/.test(
          error.message,
        )
          ? error.message
          : "";
      item.problem = step + " failed" + (reason ? " · " + reason : "");
      item.status = "failed";
      record({ kind: "error", category: item.problem });
    }
    save();
  }
  return { list, enqueue, execute, history };
}
