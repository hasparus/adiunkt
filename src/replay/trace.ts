import { z } from "zod";

import { checkpoint, outcome, revision, type Checkpoint } from "../checkpoint.ts";
import { modelReply } from "../conversation.ts";
import { eventSchema } from "../journal.ts";
import { references } from "../mail-images.ts";
import { answer } from "../project.ts";

const record = z.object({
  seq: z.int().positive(),
  at: z.int().optional(),
  task: z.string().min(1),
  event: eventSchema,
});
export const page = z.object({
  version: z.literal(1),
  agent: z.string().min(1),
  events: z.array(record).min(1),
  next: z.int().nullable(),
});
const turn = z.object({
  references: references.optional(),
  input: z.string(),
  answer: z.string().nullable(),
});
const prompt = z.object({
  mode: z.string(),
  base: revision.optional(),
  text: z.string().optional(),
  previous: z.string().optional(),
  paths: z.array(z.string()).default([]),
  preferences: z.string().optional(),
});
const saved = z.object({
  version: z.literal(1),
  repository: z.string(),
  local: z.boolean(),
  prOnly: z.boolean(),
  review: checkpoint,
});
const stage = z.object({
  stage: z.string(),
  pr: z.int().optional(),
  elapsed: z.number(),
  usage: z.object({ nano: z.number() }),
});
const result = z.object({ head: revision, attempt: z.int(), result: outcome });
const mail = z.object({ text: z.string().nullable(), subject: z.string() });
const audit = z.object({ pass: z.boolean(), feedback: z.string(), impact: z.string() });
export type Point = z.output<typeof saved> & { seq: number; reconstructed: boolean };
export type Step =
  | { seq: number; kind: "plan"; input: z.output<typeof prompt>; answer: string | null }
  | { seq: number; kind: "check"; head: string; attempt: number; result: z.output<typeof outcome> }
  | { seq: number; kind: "proposal"; review: Checkpoint };

export function thread(pages: z.input<typeof page>[]) {
  const first = pages.at(0);
  const task = first?.events[0]?.task;
  if (!first || !task || pages.at(-1)?.next !== null) throw new Error("Missing session page");
  let previous = 0;
  const groups: z.input<typeof record>[][] = [[]];
  for (const part of pages) {
    if (part.agent !== first.agent || (part.next !== null && part.events.at(-1)?.seq !== part.next))
      throw new Error("Mismatched session page");
    for (const row of part.events) {
      const { seq, event } = row;
      if (row.task !== task || seq <= previous)
        throw new Error("Expected one task in sequence order");
      previous = seq;
      if (event.kind === "received" && groups.at(-1)?.some((e) => e.event.kind === "received"))
        groups.push([]);
      groups.at(-1)?.push(row);
    }
  }
  return groups.map((events) => ({ agent: first.agent, task, events }));
}

export function trace(pages: z.input<typeof page>[]) {
  const part = thread(pages)[0];
  if (!part) throw new Error("Missing session");
  return segment(part);
}

export function segment({ agent, task, events }: ReturnType<typeof thread>[number]) {
  let received;
  let images;
  let original;
  let finalStage;
  const points: Point[] = [];
  const steps: Step[] = [];
  const timeline: { seq: number; event: string }[] = [];
  const legacy = !events.some((e) => e.event.kind === "checkpoint");
  let proposal = false;
  let initial;
  let plan;
  let testing: { seq: number; number: number } | undefined;
  let attempts = 1;
  for (const { seq, event } of events) {
    let name = event.kind;
    if (event.kind === "received") {
      received = mail.parse(event);
    }
    if (event.kind === "sent") original = z.string().parse(event.text);
    if (event.kind === "stage") {
      finalStage = stage.parse(event);
      name = finalStage.stage;
      if (legacy && name === "testing" && finalStage.pr && !testing)
        testing = { seq, number: finalStage.pr };
    }
    if (event.kind === "checkpoint") {
      const point = { ...saved.parse(event), seq, reconstructed: false };
      points.push(point);
      if (proposal) steps.push({ seq, kind: "proposal", review: point.review });
      proposal = false;
    }
    if (event.kind === "verification") {
      steps.push({ kind: "check", seq, ...result.parse(event) });
    }
    if (event.kind === "turn") {
      const t = turn.parse(event);
      images ??= t.references;
      const data = prompt.parse(JSON.parse(t.input));
      name = data.mode;
      if (data.mode === "task" || data.mode === "repair") {
        initial ??= data;
        if (
          legacy &&
          testing &&
          points.length === 0 &&
          data.mode === "repair" &&
          data.base &&
          initial.base &&
          plan &&
          received
        ) {
          const review = {
            number: testing.number,
            head: data.base,
            base: initial.base,
            subject: received.subject,
            request: initial.text ?? "",
            summary: plan.message,
            report: plan.report ?? "",
            focus: plan.focus ?? "",
            route: plan.route ?? "/",
            attempt: 1,
          };
          points.push({
            version: 1,
            seq: testing.seq,
            review,
            local: true,
            prOnly: false,
            repository: "",
            reconstructed: true,
          });
          const start = testing.seq;
          const pivot = steps.findIndex((s) => s.seq > start);
          steps.splice(pivot === -1 ? steps.length : pivot, 0, {
            seq: testing.seq,
            kind: "proposal",
            review,
          });
          for (const step of steps) if (step.kind === "check") step.head = review.head;
        }
        steps.push({ kind: "plan", seq, input: data, answer: t.answer });
        try {
          const parsed = answer.parse(modelReply(t.answer ?? ""));
          proposal = parsed.changes.length > 0;
          if (proposal) plan = parsed;
          if (data.mode === "repair") attempts++;
        } catch {
          proposal = false;
        }
      } else if (legacy && data.mode === "audit") {
        const verdict = audit.parse(modelReply(t.answer ?? ""));
        if (verdict.impact !== "routine")
          throw new Error("Legacy escalation requires a checkpoint");
        steps.push({
          seq,
          kind: "check",
          head: points[0]?.review.head ?? "",
          attempt: attempts,
          result: verdict.pass
            ? { status: "passed" }
            : {
                status: "repair",
                feedback: verdict.feedback,
                ...(/zrzut|screenshot|podgląd|preview/i.test(verdict.feedback) && {
                  preview: true as const,
                }),
              },
        });
      }
    }
    timeline.push({ seq, event: name });
  }
  if (!received) throw new Error("Missing original email");
  return {
    agent,
    task,
    received,
    ...(images && { images }),
    original,
    finalStage,
    points,
    steps,
    timeline,
    initial,
    legacy,
  };
}
export type Trace = ReturnType<typeof trace>;
