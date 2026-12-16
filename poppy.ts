import PostalMime, { addressParser } from "postal-mime";
import { z } from "zod";

import { digest } from "./auth.ts";
import { incoming } from "./decisions.ts";
export type Job = {
  token?: string;
  id: string;
  sender: string;
  subject: string;
  text: string | null;
};
export async function receive(
  raw: ArrayBuffer | string,
  from: string,
  to: string,
  inbox: string,
  allowed: string[],
) {
  const sender = from.toLowerCase();
  const route = incoming(to, inbox);
  if (!sender || !allowed.includes(sender) || sender === inbox || !route) return null;
  const msg = await PostalMime.parse(raw);
  const values = (key: string) => msg.headers.filter((h) => h.key === key).map((h) => h.value);
  const auth = values("authentication-results");
  const result = auth[0]?.toLowerCase() ?? "";
  const addresses = addressParser(values("from")[0] ?? "");
  if (
    values("from").length !== 1 ||
    addresses.length !== 1 ||
    addresses[0]?.address?.toLowerCase() !== sender ||
    auth.length !== 1 ||
    !/^mx\.cloudflare\.net\s*;/.test(result) ||
    !/;\s*dkim=pass\b/.test(result) ||
    !/;\s*dmarc=pass\b/.test(result) ||
    ["auto-submitted", "precedence", "list-id", "x-auto-response-suppress"].some(
      (k) => values(k).length,
    )
  )
    return null;
  if (
    values("message-id").length !== 1 ||
    !msg.messageId ||
    !/^<[^<>\s]{1,250}>$/.test(msg.messageId)
  )
    return null;
  const id = await digest(sender + " " + msg.messageId);
  const job: Job = {
    id,
    sender,
    subject: msg.subject?.slice(0, 300) ?? "",
    text:
      msg.attachments.length > 0 || !msg.text?.trim() || msg.text.length > 12_000
        ? null
        : msg.text.trim(),
  };
  if (route.kind === "reply") job.token = route.token;
  return job;
}

export const answer = z.strictObject({
  focus: z.string().max(120).optional(),
  report: z.string().max(6000).optional(),
  route: z
    .string()
    .regex(/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/)
    .max(200)
    .optional(),
  message: z.string().trim().min(1).max(4000),
  changes: z
    .array(
      z.strictObject({
        path: z.string(),
        before: z.string().nullable(),
        after: z.string().nullable(),
      }),
    )
    .max(50),
});
export type Change = z.infer<typeof answer>["changes"][number];
export function allowedPath(path: string) {
  return (
    /^(src\/|public\/|package\.json$|(?:bun|nub)\.lock$|astro\.config\.mjs$|tsconfig\.json$)/.test(
      path,
    ) &&
    path.split("/").every((part) => /^[\p{L}\p{N}_@()[\]-][\p{L}\p{N}_.@()[\] +-]*$/u.test(part))
  );
}
export function applyChange(old: string | null, { path, before, after }: Change) {
  if (!allowedPath(path) || before === after || after?.includes("\0"))
    throw new Error("Invalid edit");
  if (before === null) {
    if (old !== null) throw new Error("Existing file");
    return after;
  }
  if (!before || old?.split(before).length !== 2) throw new Error("Ambiguous edit");
  if (after === null) {
    if (before !== old) throw new Error("Deletion needs exact file");
    return null;
  }
  return old.replace(before, () => after);
}
export function canPublish(state: string, head: string, expected: string, checks: string[]) {
  return (
    state === "open" &&
    /^[a-f0-9]{40}$/.test(expected) &&
    head === expected &&
    checks.length > 0 &&
    checks.every((s) => s === "success")
  );
}
