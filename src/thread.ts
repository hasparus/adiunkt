import { addressParser } from "postal-mime";
import { z } from "zod";

import type { Job } from "./project.ts";

const address = z.email().max(254);
const idPattern = /<[^<>\s\p{C}]{1,250}>/gu;

export function redactAccess(text: string) {
  return text.replaceAll(/(#|\+)[a-f0-9]{48}\b/gi, "$1[redacted]");
}

export function participants(values: string[], recipient: string, inbox: string, sender: string) {
  const visible = new Set<string>();
  for (const field of values) {
    for (const entry of addressParser(field, { flatten: true })) {
      const email = entry.address?.toLowerCase();
      if (email && address.safeParse(email).success) visible.add(email);
    }
  }
  if (!visible.has(recipient.toLowerCase())) return [];
  visible.delete(sender);
  const [name, domain] = inbox.toLowerCase().split("@");
  return [...visible].filter(
    (email) =>
      email !== inbox.toLowerCase() &&
      !(email.startsWith(name + "+") && email.endsWith("@" + domain)),
  );
}

export function ancestry(replies: string[], references: string[]) {
  const parents = replies.flatMap((value) => value.match(idPattern) ?? []);
  const chain = references.flatMap((value) => value.match(idPattern) ?? []);
  const parent = parents.length === 1 ? parents[0] : undefined;
  if (parent && chain.at(-1) !== parent) chain.push(parent);
  return { ...(parent && { parent }), ...(chain.length > 0 && { references: chain.slice(-12) }) };
}

export function destinations(job: Pick<Job, "sender" | "messageId" | "references" | "cc">) {
  const headers = { "Auto-Submitted": "auto-replied" };
  const recipients = { to: job.sender, ...(job.cc?.length && { cc: job.cc }) };
  if (job.messageId) {
    const chain = [...(job.references ?? []), job.messageId];
    while (chain.join(" ").length > 900) chain.shift();
    return {
      ...recipients,
      headers: { ...headers, "In-Reply-To": job.messageId, References: chain.join(" ") },
    };
  }
  return { ...recipients, headers };
}

type Turn = {
  task?: string;
  members: string[];
  context: string;
  expires: number;
  owner: string;
  token?: string;
};
const key = (id: string) => "thread:" + id;
export function threads(kv: SyncKvStorage) {
  function resolve(job: Job) {
    if (job.token) return job;
    for (const id of job.references?.toReversed() ?? []) {
      const turn = kv.get<Turn>(key(id));
      if (!turn) continue;
      if (turn.expires <= Date.now() || !turn.members.includes(job.sender)) break;
      const ownerReply = turn.owner === job.sender && job.parent === id;
      if (turn.task && !ownerReply) break;
      return {
        ...job,
        ...(turn.task && { task: turn.task }),
        context: turn.context,
        ...(ownerReply && turn.token && { token: turn.token }),
      };
    }
    return job;
  }

  function remember(
    job: Job,
    id: string | undefined,
    answer?: string,
    token?: string,
    resume = false,
  ) {
    if ((!resume && !job.cc?.length && !job.context) || !id) return;
    const messageId = id.startsWith("<") ? id : "<" + id + ">";
    if (kv.get(key(messageId))) return;
    const context = [job.context, job.text && "Sender: " + job.text, answer && "Agent: " + answer]
      .filter(Boolean)
      .join("\n\n")
      .slice(resume ? -24000 : -5000);
    kv.put(key(messageId), {
      ...(resume && { task: job.task ?? job.id }),
      owner: job.sender,
      members: [job.sender, ...(job.cc ?? [])],
      context,
      expires: Date.now() + 30 * 86_400_000,
      ...(token && { token }),
    } satisfies Turn);
  }
  return { remember, resolve };
}
