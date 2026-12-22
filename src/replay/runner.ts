import { Context, Effect, Layer } from "effect";
import { z } from "zod";

import type { Ticket } from "../decisions.ts";
import type { Review } from "../verification.ts";
import type { Point, Trace } from "./trace.ts";

import { lowercase, modelReply, outgoing } from "../conversation.ts";
import { pullRequest } from "../project.ts";
import { Workflow, type Service } from "../workflow.ts";

export type Inputs = Pick<Service, "ask" | "inspect"> & {
  git: Pick<Service["git"], "snapshot" | "propose">;
  config?: Pick<Point, "local" | "repository" | "prOnly">;
  remaining?: () => number;
};
export class Playback extends Context.Service<Playback, Inputs>()("adiunkt/Playback") {}

export function recorded(t: Trace, from = 0) {
  return Layer.sync(Playback, () => {
    const steps = t.steps.filter((s) => s.seq > from);
    const next = () => {
      const step = steps[0];
      if (!step) throw new Error("Recording exhausted. No live fallback.");
      return step;
    };
    return {
      remaining: () => steps.length,
      git: {
        async snapshot(version) {
          const step = next();
          if (step.kind !== "plan" || !step.input.base || (version && step.input.base !== version))
            throw new Error("Snapshot mismatch at " + step.seq);
          return { base: step.input.base, paths: step.input.paths, tree: "recorded" };
        },
        async propose(_id, base, _tree, _edits, number, details) {
          pullRequest.parse(details);
          const step = next();
          if (
            step.kind !== "proposal" ||
            (number ? step.review.number !== number : step.review.base !== base)
          )
            throw new Error("Proposal mismatch at " + step.seq);
          steps.shift();
          return { number: step.review.number, head: step.review.head };
        },
      },
      async ask(input) {
        const step = next();
        if (
          step.kind !== "plan" ||
          !("base" in input) ||
          step.input.mode !== input.mode ||
          input.base !== step.input.base ||
          step.input.text !== input.text
        )
          throw new Error("Prompt mismatch at " + step.seq);
        steps.shift();
        return modelReply(step.answer ?? "");
      },
      async inspect(r) {
        const step = next();
        if (step.kind !== "check" || step.head !== r.head || step.attempt !== r.attempt)
          throw new Error("Verification mismatch at " + step.seq);
        steps.shift();
        return step.result;
      },
    } satisfies Inputs;
  });
}

function restore(point: Point, id: string, sender: string): Review {
  const { context, blocker, media, ...review } = point.review;
  return {
    ...review,
    id,
    sender,
    token: "local",
    stage: "testing",
    ...(context && { context }),
    ...(blocker && { blocker }),
    ...(media && { media: structuredClone(media) }),
  };
}

const forbidden = async (): Promise<never> => {
  throw new Error("No external writes during replay");
};

export const run = Effect.fn("adiunkt.replay")(function* (t: Trace, from?: number) {
  const adapter = yield* Playback;
  const point = from === undefined ? undefined : t.points.find((p) => p.seq === from);
  if (from !== undefined && !point)
    return yield* Effect.fail(new Error("Select a verification checkpoint"));
  const config = adapter.config ?? point ?? t.points[0];
  const job = {
    ...t.received,
    id: t.task,
    sender: "requester@example.invalid",
    ...(t.initial?.previous && { context: t.initial.previous }),
  };
  let stored = point ? restore(point, job.id, job.sender) : undefined;
  if (stored && !adapter.remaining) delete stored.media;
  const tickets = new Map<string, Ticket>();
  const stages: string[] = [];
  const errors: string[] = [];
  const flow = new Workflow({
    agent: t.agent,
    admin: "",
    origin: "https://review.invalid",
    repository: config?.repository ?? "",
    prOnly: config?.prOnly ?? false,
    local: config?.local ?? true,
    ask: adapter.ask,
    inspect: adapter.inspect,
    notify: forbidden,
    git: {
      ...adapter.git,
      publish: forbidden,
      close: forbidden,
      disposition: forbidden,
      diff: forbidden,
    },
    storage: {
      async review() {
        return structuredClone(stored);
      },
      async pending() {
        return stored ? { id: stored.id, head: stored.head } : undefined;
      },
      async save(r) {
        if (stored && r.number !== stored.number) throw new Error("Unexpected second proposal");
        stored = structuredClone(r);
        if (stages.at(-1) !== r.stage) stages.push(r.stage);
      },
      async ticket(token) {
        return tickets.get(token);
      },
      async issue(token, ticket) {
        tickets.set(token, ticket);
      },
    },
  });
  for (let i = 0; i < 17; i++) {
    const result = yield* Effect.tryPromise({
      try: async () => {
        try {
          return await flow.handle(job);
        } catch (error) {
          if (!(error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
          errors.push(error.name);
          return "pending" as const;
        }
      },
      catch: (error) => (error instanceof Error ? error : new Error("Playback failed")),
    });
    if (result === "pending") continue;
    if (result === "ignore") return yield* Effect.fail(new Error("Stale checkpoint"));
    return {
      from: from ?? "email",
      reconstructed: point?.reconstructed ?? false,
      stages,
      errors,
      unused: adapter.remaining?.(),
      stage: stored?.stage ?? ("waiting" in result ? "waiting" : "done"),
      pr: stored?.number,
      head: stored?.head,
      attachments: stored?.media?.items ?? [],
      email: lowercase(outgoing(result.text)),
    };
  }
  return yield* Effect.fail(new Error("Replay exceeded the queue retry limit"));
});
