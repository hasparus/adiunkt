import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { AssistantEntry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { Effect, Layer, type Scope } from "effect";

import type { Prompt } from "../decisions.ts";
import type { github } from "../github.ts";
import type { Entry } from "../journal.ts";
import type { Usage } from "../meter.ts";
import type { Change } from "../project.ts";
import type { Trace } from "./trace.ts";

import { inferenceCost, maxTokens } from "../budget.ts";
import { snapshot } from "../checkpoint.ts";
import { askUser, modelReply } from "../conversation.ts";
import { InspectionError, maxCaptures, type Stop } from "../inspection.ts";
import { visualInput, type MailImage } from "../mail-images.ts";
import { addUsage, usage, meter } from "../meter.ts";
import { inference } from "../model.ts";
import {
  confirmCaptures,
  overlay,
  overlayHash,
  type Observation,
  type Capture,
  type Inspection,
  type Inspect,
} from "../preview.ts";
import { validateEdits, pullRequest } from "../project.ts";
import { preamble } from "../prompts.ts";
import { tools } from "../tools.ts";
import { inspectEvidence, type CheckInput } from "../verification.ts";
import { Playback, type Inputs } from "./runner.ts";

type Repository = Pick<ReturnType<typeof github>, "snapshot" | "read" | "diff"> & {
  commit(base: string, changes: Change[]): Promise<string>;
  inspect(
    base: string,
    query: Inspection,
    files: Record<string, string | null>,
  ): Promise<Omit<Capture, "screenshot"> & { screenshot?: string; clip?: string | undefined }>;
};

export function allowance(limit: number) {
  const reservation = inferenceCost(1_048_576, 0, maxTokens);
  let balance = limit;
  const pending = new Set<string>();
  return {
    reserve() {
      if (balance < reservation) throw new Error("Replay budget exhausted");
      balance -= reservation;
      const id = crypto.randomUUID();
      pending.add(id);
      return id;
    },
    settle(id: string, cost: number) {
      if (!Number.isSafeInteger(cost) || cost < 0 || !pending.delete(id))
        throw new Error("Invalid replay settlement");
      balance += reservation - cost;
    },
  };
}

export function fresh(
  t: Trace,
  options: {
    workspace: (start: string, original?: string) => Effect.Effect<Repository, never, Scope.Scope>;
    local?: boolean;
    prOnly?: boolean;
    repository: string;
    from?: number;
    key: string;
    cost: Usage;
    budget: NonNullable<Parameters<typeof inference>[1]>;
    record: (entry: Entry) => void;
    image?: (ref: MailImage) => Promise<string>;
    artifact?: (id: string, data: string) => void;
  },
) {
  return Layer.effect(
    Playback,
    Effect.gen(function* () {
      const point = t.points.find((p) => p.seq === options.from);
      const start = point?.review.head ?? t.initial?.base;
      if (!start || !options.key) throw new Error("Missing revision or DeepSeek key");
      const refs = t.images ?? [];
      const references = yield* Effect.promise(() => visualInput(refs, options.image));
      const repo = yield* options.workspace(start, point?.review.base);
      const local = options.local ?? true;
      const prOnly = options.prOnly ?? point?.prOnly ?? t.points[0]?.prOnly ?? false;
      const provider = inference(
        {
          LIVE: "yes",
          BILLING: "deepseek",
          MODEL: "deepseek-flash",
          DEEPSEEK_API_KEY: options.key,
        },
        options.budget,
      );
      const history: Observation[] = [];
      const { record } = options;
      record({ kind: "received", ...t.received, message: t.task });
      const images = new Map<string, string>();
      const inspect: Inspect = async (base, query) => {
        if (history.length >= maxCaptures)
          throw new InspectionError("task-limit", "Inspection budget exhausted");
        const files = await overlay(repo, base, query);
        const entry: Observation = {
          base,
          patch: await overlayHash(files),
          healthy: false,
          files: [],
        };
        const index = history.push(entry);
        const {
          clip,
          screenshot = index + ".jpg",
          video = clip ? index + ".webm" : undefined,
          ...shot
        } = await repo.inspect(base, query, files);
        images.set(screenshot, shot.jpeg);
        options.artifact?.(screenshot, shot.jpeg);
        if (clip) options.artifact?.(index + ".webm", clip);
        entry.files.push(screenshot);
        if (video) entry.files.push(video);
        entry.healthy =
          shot.status >= 200 && shot.status < 400 && !shot.viteError && !shot.blank && !shot.errors;
        return { ...shot, screenshot, ...(video && { video }) };
      };
      async function prompt(input: Prompt | CheckInput, photos: string[] = []) {
        const system = preamble(t.agent, options.repository, input.mode);
        const base = "base" in input ? input.base : null;
        const opened = new Set<string>();
        let question: { ask_user: string[] } | undefined;
        let stopped: Stop | undefined;
        const registry = tools({
          stopped: () => stopped,
          stop: (_session, reason) => {
            stopped = reason;
          },
          session: async () => {
            if (!base) throw new Error("No project");
            return { base, scope: "local" };
          },
          opened: (_id, path) => {
            opened.add(path);
          },
          question: (_id, request) => {
            question = request;
          },
          task: () => t.task,
          record: (_id, event) => {
            record(event);
          },
          local,
          preview: () => inspect,
          read: repo.read,
        });
        const harness = await Harness.open(
          new MemoryStorage(),
          { models: provider.models, registry },
          context,
        );
        const started = Date.now();
        const payload = JSON.stringify(
          base && t.initial?.preferences ? { ...input, preferences: t.initial.preferences } : input,
        );
        let response: string | null = null;
        let session = "";
        try {
          const { model } = provider;
          const conversation = await harness.root(context, {
            agent: {
              instructions: system,
              model: { provider: model.provider, modelId: model.id },
              maxTurns: base ? 25 : 1,
              ...(!base && { tools: [] }),
            },
          });
          session = String(conversation.id);
          const submission = await conversation.submit(
            {
              type: "input",
              content: [
                { type: "text", text: payload },
                ...photos.map((data) => ({ type: "image" as const, mimeType: "image/jpeg", data })),
                ...references,
              ],
            },
            context,
          );
          const result = await submission.wait(context);
          if (stopped) throw new InspectionError(stopped, "Preview stopped");
          if (question) {
            response = JSON.stringify(question);
            return question;
          }
          if (result.status !== "done" || result.type !== "input")
            throw new Error("Incomplete model response");
          const message = await conversation.commit(
            async (tx) => tx.entry(AssistantEntry, result.answer),
            context,
          );
          const reply = message?.model?.[0];
          if (reply?.role !== "assistant") throw new Error("No answer");
          response = reply.content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("");
          const output = modelReply(response);
          if (base && !askUser.safeParse(output).success) {
            const plan = validateEdits(output, opened);
            if (plan.changes.length > 0 || plan.attachments?.length)
              await confirmCaptures(repo, history, base, plan);
          }
          return output;
        } finally {
          const cost = meter.getStore() ?? usage();
          addUsage(options.cost, cost);
          record({
            kind: "turn",
            system,
            session,
            model: provider.model.id,
            input: payload,
            images: photos.length + refs.length,
            ...(refs.length && { references: refs }),
            answer: response,
            ms: Date.now() - started,
            usage: cost,
          });
          await harness.close(context);
        }
      }
      const ask = async (input: Prompt | CheckInput, photos?: string[]) =>
        meter.run(usage(), async () => prompt(input, photos));
      return {
        config: { repository: options.repository, local, prOnly },
        ask: async (input) => ask(input),
        git: {
          snapshot: repo.snapshot,
          async propose(_id, base, _tree, changes, number, details) {
            pullRequest.parse(details);
            return { number: number ?? 1, head: await repo.commit(base, changes) };
          },
        },
        async inspect(r) {
          record({
            kind: "checkpoint",
            version: 1,
            review: snapshot(r),
            repository: options.repository,
            local,
            prOnly,
          });
          const result = await inspectEvidence(
            r,
            repo,
            async (input, ...photos) => ask(input, photos),
            async (media) =>
              media.items
                .filter((item) => item.id.endsWith(".jpg"))
                .map((item) => {
                  const data = images.get(item.id);
                  if (!data) throw new Error("Missing local capture");
                  return data;
                }),
            prOnly,
            false,
          );
          record({ kind: "verification", head: r.head, attempt: r.attempt, result });
          return result;
        },
      } satisfies Inputs;
    }),
  );
}
