import { Parser } from "htmlparser2";
import PostalMime, { addressParser } from "postal-mime";
import { z } from "zod";

import type { modelReply } from "./conversation.ts";

import { digest } from "./auth.ts";
import { incoming } from "./decisions.ts";
import { parseImages, type MailImage } from "./mail-images.ts";
import { attachment } from "./media.ts";
import { ancestry, participants, redactAccess } from "./thread.ts";
export type Job = {
  images?: MailImage[];
  htmlOnly?: boolean;
  issue?: string;
  task?: string;
  duplicate?: boolean;
  cc?: string[];
  references?: string[];
  parent?: string;
  context?: string;
  messageId?: string;
  token?: string;
  id: string;
  sender: string;
  subject: string;
  text: string | null;
};
function aligned(method: string, field: string, domain: string) {
  const values = method.split(/\s+/).filter((token) => token.startsWith(field + "="));
  return values.length === 1 && values[0] === field + "=" + domain;
}
function authenticated(header: string, bounce?: { domain: string; envelope: string }) {
  let visible = "";
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (const char of header.toLowerCase()) {
    if (escaped) escaped = false;
    else if (char === "\\" && (quoted || depth)) escaped = true;
    else if (!depth && char === '"') {
      quoted = !quoted;
      visible += '"';
    } else if (!quoted && char === "(") {
      depth++;
      visible += " ";
    } else if (!quoted && char === ")") {
      if (!depth) return false;
      depth--;
    } else if (!quoted && !depth) visible += char;
  }
  if (depth || quoted) return false;
  const [authority, ...methods] = visible.split(";").map((part) => part.trim());
  const dmarc = methods.filter((method) => /^dmarc\s*=/.test(method));
  const signatures = methods.filter((method) => /^dkim\s*=\s*pass(?:\s|$)/.test(method));
  const policy = dmarc[0] ?? "";
  if (
    authority !== "mx.cloudflare.net" ||
    signatures.length === 0 ||
    dmarc.length !== 1 ||
    !/^dmarc\s*=\s*pass(?:\s|$)/.test(policy)
  )
    return false;
  if (!bounce) return true;
  const { domain, envelope } = bounce;
  return (
    aligned(policy, "header.from", domain) &&
    signatures.some((method) => aligned(method, "header.d", domain)) &&
    methods.some(
      (method) =>
        /^spf\s*=\s*pass(?:\s|$)/.test(method) && aligned(method, "smtp.mailfrom", envelope),
    )
  );
}

function caption(html: string) {
  let text = "";
  let hidden = 0;
  const parser = new Parser({
    onopentag(name, attributes) {
      if (
        hidden ||
        ["head", "script", "style", "template", "blockquote"].includes(name) ||
        "hidden" in attributes ||
        attributes["aria-hidden"] === "true"
      )
        hidden++;
      else if (["br", "p", "div", "li", "tr"].includes(name)) text += "\n";
    },
    onclosetag() {
      if (hidden) hidden--;
    },
    ontext(value) {
      if (!hidden) text += value;
    },
  });
  parser.end(html);
  return text.trim();
}

export async function receive(
  raw: ArrayBuffer | string,
  from: string,
  to: string,
  inbox: string,
  allowed: string[],
  transactionalSenders: readonly string[] = [],
) {
  const envelope = from.toLowerCase();
  const route = incoming(to, inbox);
  if (!route || !envelope) return null;
  const domain = inbox.split("@")[1];
  const bounce =
    domain &&
    route.kind === "task" &&
    transactionalSenders.length > 0 &&
    envelope.endsWith("@cf-bounce." + domain) &&
    /^[a-z0-9]+@[^@]+$/.test(envelope)
      ? { domain, envelope }
      : undefined;
  if (!bounce && !allowed.includes(envelope)) return null;
  const msg = await PostalMime.parse(raw);
  const values = (key: string) => msg.headers.filter((h) => h.key === key).map((h) => h.value);
  const auth = values("authentication-results");
  const automatic = values("auto-submitted");
  const addresses = addressParser(values("from")[0] ?? "");
  const sender = addresses[0]?.address?.toLowerCase();
  if (
    !sender ||
    sender === inbox ||
    !allowed.includes(sender) ||
    (bounce
      ? !transactionalSenders.includes(sender) || !sender.endsWith("@" + bounce.domain)
      : sender !== envelope) ||
    values("from").length !== 1 ||
    addresses.length !== 1 ||
    auth.length !== 1 ||
    !authenticated(auth[0] ?? "", bounce) ||
    automatic.length > 1 ||
    (automatic.length > 0 && automatic[0]?.trim().toLowerCase() !== "no") ||
    ["precedence", "list-id", "x-auto-response-suppress"].some((k) => values(k).length)
  )
    return null;
  if (
    values("message-id").length !== 1 ||
    !msg.messageId ||
    !/^<[^<>\s\p{C}]{1,250}>$/u.test(msg.messageId)
  )
    return null;
  const cc = participants([...values("to"), ...values("cc")], to, inbox, sender);
  if (cc.length >= 50) return null;
  const id = await digest(sender + " " + msg.messageId);
  const files = await parseImages(msg.attachments);
  const plain = msg.text?.trim();
  const text = plain || (files?.length && msg.html ? caption(msg.html) : "");
  const job: Job = {
    id,
    messageId: msg.messageId,
    ...(cc.length > 0 && { cc }),
    ...ancestry(values("in-reply-to"), values("references")),
    sender,
    subject: msg.subject?.slice(0, 300) ?? "",
    text: !files || !text || text.length > 12_000 ? null : redactAccess(text),
    ...(!plain && text && { htmlOnly: true }),
    ...(!files && {
      issue:
        "Prześlij proszę do 4 obrazów PNG, JPEG, GIF lub WebP, łącznie do 4 MB i do 25 megapikseli każdy, bez innych załączników.",
    }),
  };
  if (route.kind === "reply") job.token = route.token;
  return files?.length && text.length <= 12_000 ? { ...job, files } : job;
}

export const edits = z
  .array(
    z.strictObject({
      path: z.string(),
      before: z.string().nullable(),
      after: z.string().nullable(),
    }),
  )
  .max(50);
export const pullRequest = z
  .strictObject({
    branch: z
      .string()
      .min(5)
      .max(64)
      .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/),
    title: z
      .string()
      .trim()
      .min(8)
      .max(90)
      .regex(/^[^\r\n]+$/),
    description: z.string().trim().min(12).max(1200),
    testPlan: z.string().trim().min(10).max(1000),
  })
  .refine(
    (value) =>
      !/(?:[a-f0-9]{32,}|[\w.+-]+@[\w.-]+|https?:\/\/|sk-[\w-]{10,})/i.test(JSON.stringify(value)),
  );
export type PullRequest = z.infer<typeof pullRequest>;
export const answer = z.strictObject({
  pullRequest: pullRequest.optional(),
  attachments: z.array(attachment).max(4).optional(),
  focus: z.string().max(120).optional(),
  report: z.string().max(6000).optional(),
  route: z
    .string()
    .regex(/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/)
    .max(200)
    .optional(),
  message: z.string().trim().min(1).max(4000),
  changes: edits,
});
export function validateEdits(output: ReturnType<typeof modelReply>, opened: Set<string>) {
  const plan = answer.parse(output);
  for (const change of plan.changes) {
    if (change.before !== null && !opened.has(change.path)) throw new Error("Unread file");
    opened.add(change.path);
  }
  return plan;
}

export type Change = z.infer<typeof answer>["changes"][number];
export function sourcePath(path: string) {
  return (
    /^(src|app|components|constants|hooks|utils|messages|tests|lib)\//.test(path) &&
    validPath(path, true) &&
    /\.(?:tsx?|jsx?|svelte|json|css|md|html|mjs)$/.test(path)
  );
}
function validPath(path: string, svelte = false) {
  return path
    .split("/")
    .every((part) =>
      /^[\p{L}\p{N}_@()[\]-][\p{L}\p{N}_.@()[\] +-]*$/u.test(
        svelte ? part.replace(/^\+/, "x+") : part,
      ),
    );
}
export function allowedPath(path: string) {
  if (/\.(?:pem|p12|pfx|key|env)$/i.test(path)) return false;
  return (
    sourcePath(path) ||
    (/^(src\/|public\/|package\.json$|(?:bun|nub)\.lock$|astro\.config\.mjs$|tsconfig\.json$)/.test(
      path,
    ) &&
      validPath(path))
  );
}
export function applyChange(
  old: string | null,
  { path, before, after }: Change,
  permits = allowedPath,
) {
  if (!permits(path) || before === after || after?.includes("\0")) throw new Error("Invalid edit");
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
    checks.includes("success") &&
    checks.every((s) => s === "success" || s === "neutral" || s === "skipped")
  );
}
