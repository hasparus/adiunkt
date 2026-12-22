import { Effect } from "effect";
import { z } from "zod";

import type { Card, Stage } from "../board.ts";
import type { journal } from "../journal.ts";

import { recorded, run } from "./runner.ts";
import { page, segment, thread, type Trace } from "./trace.ts";

export const groups = {
  complete: "Completed",
  failed: "Failed",
  blocked: "Blocked",
  open: "Open",
  rejected: "Rejected",
};
export const filters = z.enum(["complete", "failed", "blocked", "open", "rejected"]);
const group: Record<Stage, keyof typeof groups> = {
  approve: "complete",
  pr: "complete",
  done: "complete",
  failed: "failed",
  blocked: "blocked",
  reject: "rejected",
  waiting: "open",
  working: "open",
  publishing: "open",
  queued: "open",
  ready: "open",
  testing: "open",
};

export function overview(cards: Card[], filter: string | null) {
  const counts = { complete: 0, failed: 0, blocked: 0, open: 0, rejected: 0 };
  for (const card of cards) counts[group[card.stage]]++;
  const visible = cards.filter((card) => !filter || group[card.stage] === filter);
  return { counts, visible: visible.sort((a, b) => b.updated - a.updated) };
}

export type History = Pick<ReturnType<typeof journal>, "read">;
export type Message = ReturnType<typeof thread>[number];
export type Row = Message["events"][number];

export async function messages(history: History, agent: string, url: URL, task: string) {
  const cursor = new URL("/sessions/" + agent, url);
  cursor.searchParams.set("task", task);
  const pages = [];
  const downloads = [];
  for (let i = 0; i < 5; i++) {
    downloads.push(cursor.pathname + cursor.search);
    const response = history.read(agent, cursor);
    if (!response.ok) throw new Error("Missing session");
    const part = page.parse(await response.json());
    if (part.agent !== agent || part.events[0]?.task !== task)
      throw new Error("Unexpected session");
    pages.push(part);
    if (part.next === null) return { parts: thread(pages), downloads };
    cursor.searchParams.set("after", String(part.next));
  }
  throw new Error("Export this session for offline replay");
}

export function inspectMessage(message: Message) {
  try {
    return segment(message);
  } catch {
    return null;
  }
}

export async function compare(trace: Trace, from: number | undefined, origin: string) {
  try {
    const result = await Effect.runPromise(
      run(trace, from).pipe(Effect.provide(recorded(trace, from))),
    );
    const email = result.email.replace("https://review.invalid/?", origin + "/?");
    const prOnly = (trace.points.find((point) => point.seq === from) ?? trace.points[0])?.prOnly;
    const stage = result.stage === "ready" && prOnly ? "pr" : result.stage;
    return { ...result, stage, email, matches: trace.original === email };
  } catch {
    return null;
  }
}

const sequence = z.coerce.number().int().positive();
export const selection = z.object({
  task: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  message: sequence.optional(),
  trial: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  from: z.union([z.literal("email"), sequence]).optional(),
  filter: filters.optional(),
  offset: z.coerce.number().int().nonnegative().default(0),
});
