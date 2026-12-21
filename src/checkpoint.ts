import { z } from "zod";

import type { Review } from "./verification.ts";

import { attachment } from "./media.ts";

export const revision = z.string().regex(/^[a-f0-9]{40}$/);
export const checkpoint = z.object({
  number: z.int().positive(),
  head: revision,
  base: revision,
  subject: z.string(),
  request: z.string(),
  summary: z.string(),
  report: z.string(),
  route: z.string(),
  focus: z.string(),
  attempt: z.int().positive(),
  context: z.string().optional(),
  blocker: z.string().optional(),
  media: z.object({ scope: z.string(), items: z.array(attachment) }).optional(),
});
export type Checkpoint = z.output<typeof checkpoint>;

export function snapshot(review: Review) {
  return checkpoint.parse(review);
}

export const outcome = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending") }),
  z.object({ status: z.literal("budget") }),
  z.object({
    status: z.literal("passed"),
    reason: z.string().optional(),
    noChecks: z.boolean().optional(),
  }),
  z.object({
    status: z.literal("repair"),
    reason: z.string().optional(),
    feedback: z.string(),
    checksFailed: z.literal(true).optional(),
    preview: z.literal(true).optional(),
  }),
]);

export type Outcome = z.output<typeof outcome>;
