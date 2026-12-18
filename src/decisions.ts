import { z } from "zod";
export type Decision = "approve" | "reject";
const interpretation = z.strictObject({
  intent: z.enum(["approve", "reject", "revise", "conditional", "clarify", "question"]),
  conditions: z.array(z.string().trim().min(1)).max(30),
  request: z.string().max(4000),
});
const confirmation = z.strictObject({
  permission: z.enum(["approve", "reject", "conditional", "hold"]),
});
export type Prompt =
  | { mode: "interpret"; subject: string; text: string; context: string }
  | { mode: "permission"; subject: string; text: string }
  | { mode: "verify"; authorization: string; conditions: string; diff: string }
  | {
      mode: "repair" | "task" | "question";
      subject: string;
      text: string;
      previous: string | undefined;
      base: string;
      paths: string[];
    };
export type Interpret = (prompt: Prompt, scope?: string) => Promise<object>;
export async function interpretReply(
  subject: string,
  text: string,
  context: string,
  ask: Interpret,
) {
  const intent = interpretation.parse(await ask({ mode: "interpret", subject, text, context }));
  if (intent.intent === "conditional" && intent.conditions.length > 0 && intent.request.trim()) {
    const check = confirmation.parse(await ask({ mode: "permission", subject, text }));
    if (check.permission === "reject") return { kind: "clarify", question: "" } as const;
    return {
      kind: "revise",
      request: [intent.request, ...intent.conditions].join("\n"),
      authorized: check.permission === "conditional",
    } as const;
  }
  if (intent.intent === "revise" && intent.request.trim())
    return {
      kind: "revise",
      authorized: false,
      request: [intent.request, ...intent.conditions].join("\n"),
    } as const;
  if (intent.conditions.length > 0 || intent.intent === "clarify")
    return {
      kind: "clarify",
      question: intent.intent === "clarify" ? intent.request : "",
    } as const;
  if (intent.intent === "question") return { kind: "question", request: intent.request } as const;
  if (!["approve", "reject"].includes(intent.intent) || intent.request.trim())
    return { kind: "clarify", question: "" } as const;
  const check = confirmation.parse(await ask({ mode: "permission", subject, text }));
  if (
    check.permission === "hold" ||
    check.permission === "conditional" ||
    check.permission !== intent.intent
  )
    return { kind: "clarify", question: "" } as const;
  return { kind: "decide", choice: check.permission } as const;
}
export function replyAddress(inbox: string, token: string) {
  const [local, domain] = inbox.split("@");
  if (!domain || !local || local.length > 15 || !/^\w{48}$/.test(token))
    throw new Error("Use a shorter mailbox");
  return local + "+" + token + "@" + domain;
}
export function incoming(to: string, inbox: string) {
  if (to.toLowerCase() === inbox) return { kind: "task" } as const;
  const token = /\+([a-f0-9]{48})@/.exec(to.toLowerCase())?.[1];
  if (token && replyAddress(inbox, token) === to.toLowerCase())
    return { kind: "reply", token } as const;
  return void 0;
}
export type Ticket = {
  id: string;
  head: string;
  sender: string;
  expires: number;
};
export function validTicket(ticket: Ticket | undefined, sender: string, head: string, now: number) {
  return !!ticket && ticket.sender === sender && ticket.head === head && ticket.expires > now;
}
