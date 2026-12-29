import type { Entry } from "./journal.ts";
import type { Job } from "./project.ts";
import type { Review } from "./verification.ts";

import { digest, random } from "./auth.ts";
import { defaultAvatar, validEmoji, mailbox } from "./avatar.ts";
import { boardPage } from "./board-page.tsx";
import { lowercase, outgoing } from "./conversation.ts";
import { replyAddress } from "./decisions.ts";
import { addUsage, usage, type Usage } from "./meter.ts";
import { threads, destinations, redactAccess } from "./thread.ts";

export type Agent = string;
export type Stage = Review["stage"] | "waiting" | "queued" | "working" | "done" | "failed" | "pr";
export type Card = {
  id: string;
  subject: string;
  created: number;
  updated: number;
  stage: Stage;
  pr?: number;
  elapsed: number;
  usage: Usage;
  attempts: number;
  lane?: number;
  rank?: number;
};
type RecordCard = Card & { sender: string };
type Access = { sender: string; expires: number };
type Env = {
  INBOX: string;
  ORIGIN: string;
  REPOSITORY: string;
  senders: string[];
  EMAIL: { send: (message: EmailMessageBuilder) => Promise<EmailSendResult> | Promise<void> };
  JOBS: { send: (job: Job) => Promise<QueueSendResponse> | Promise<void> };
};
const deny = () => new Response(null, { status: 403 });
const lifetime = 30 * 86_400;
export function event(
  agent: string,
  status: string,
  id?: string,
  details?:
    | (Usage & { attempt: number; elapsedMs: number; pr: number | undefined })
    | {
        cache: string;
        elapsedMs: number;
        startupMs: number;
        saveMs: number;
        bytes: number | undefined;
      },
) {
  console.info({ agent, status, task: id?.slice(0, 16), ...details });
}
export function board(
  agent: Agent,
  kv: SyncKvStorage,
  env: Env,
  record: (id: string, entry: Entry) => void,
  website?: () => Promise<URL | null>,
  review = true,
) {
  function avatar(value?: string) {
    if (value !== undefined) {
      if (!validEmoji(value)) throw new Error("Expected one emoji");
      kv.put("avatar", value);
    }
    return kv.get<string>("avatar") ?? defaultAvatar;
  }
  const path = "/tasks/" + agent;
  const cookie = "__Host-board-" + agent;
  const get = (id: string) => kv.get<RecordCard>("board:" + id);
  const save = (task: RecordCard) => {
    task.updated = Date.now();
    kv.put("board:" + task.id, task);
    record(task.id, {
      kind: "stage",
      stage: task.stage,
      elapsed: task.elapsed,
      pr: task.pr,
      attempts: task.attempts,
      usage: task.usage,
    });
    event(agent, task.stage, task.id, {
      attempt: task.attempts,
      elapsedMs: task.elapsed,
      ...task.usage,
      pr: task.pr,
    });
  };
  async function mail(sender: string, body: string) {
    const token = random();
    kv.put("access:" + (await digest(token)), { sender, expires: Date.now() + lifetime * 1000 });
    const link = env.ORIGIN + path + "#" + token;
    const escape = (value: string) =>
      value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
    const content = body
      .split(/(https:\/\/[^\s<>"']+)/g)
      .map((part, index) => {
        const safe = escape(part);
        return index % 2
          ? '<a href="' + safe + '">' + safe + "</a>"
          : safe.replaceAll("\n", "<br>");
      })
      .join("");
    return {
      text: body + "\n\n" + agent + " · tablica zadań: " + link,
      html: content + "<p>" + agent + ' · <a href="' + escape(link) + '">tablica zadań</a></p>',
    };
  }
  const thread = threads(kv);
  async function send(
    job: Job,
    subject: string,
    text: string,
    files: EmailAttachment[] = [],
    token?: string,
    resume = false,
  ) {
    const group = Boolean(job.cc?.length);
    const body = lowercase(outgoing(group ? redactAccess(text) : text));
    const result = await env.EMAIL.send({
      from: mailbox(agent, env.INBOX, avatar()),
      ...destinations(job),
      subject: lowercase(group ? redactAccess(subject) : subject),
      ...(group ? { text: body + "\n\n" + agent } : await mail(job.sender, body)),
      ...(token && !group && { replyTo: replyAddress(env.INBOX, token) }),
      ...(files.length > 0 && { attachments: files }),
    });
    thread.remember(job, result?.messageId, body, token, resume && !token);
    return result?.messageId;
  }
  async function accept(input: Job) {
    const job = thread.resolve(input);
    if (job.token) {
      await env.JOBS.send(job);
      thread.remember(job, job.messageId);
      return;
    }
    const fingerprint =
      !job.task && !job.references && job.text
        ? "request:" +
          (await digest(
            JSON.stringify([
              env.REPOSITORY,
              job.sender,
              job.subject.toLowerCase().trim(),
              job.text.trim().normalize("NFC"),
              job.cc?.toSorted() ?? [],
              ...(job.images?.map((image) => image.hash) ?? []),
            ]),
          ))
        : null;
    if (get(job.id) || kv.get("resumed:" + job.id)) return;
    if (fingerprint) {
      const previous = kv.get<string>(fingerprint);
      const task = previous && get(previous);
      if (
        task &&
        task.sender === job.sender &&
        !["done", "approve", "reject", "failed"].includes(task.stage)
      ) {
        job.task = task.id;
        job.duplicate = true;
      }
    }
    if (job.task) {
      const current = get(job.task);
      if (
        !current ||
        current.sender !== job.sender ||
        (!job.duplicate && !["waiting", "failed", "blocked"].includes(current.stage))
      )
        return;
      kv.put("resumed:" + job.id, true);
      record(job.task, { kind: "received", subject: job.subject, text: job.text, message: job.id });
      if (!job.duplicate) update(job.task, "queued");
      try {
        await env.JOBS.send(job);
      } catch (error) {
        kv.delete("resumed:" + job.id);
        if (!job.duplicate) save(current);
        throw error;
      }
      return;
    }
    if (fingerprint) kv.put(fingerprint, job.id);
    const now = Date.now();
    record(job.id, { kind: "received", subject: job.subject, text: job.text, message: job.id });
    save({
      id: job.id,
      sender: job.sender,
      subject: job.subject,
      stage: "queued",
      created: now,
      updated: now,
      elapsed: 0,
      usage: usage(),
      attempts: 0,
    });
    try {
      await env.JOBS.send(job);
    } catch (error) {
      record(job.id, { kind: "error", category: "enqueue" });
      kv.delete("board:" + job.id);
      throw error;
    }
    thread.remember(job, job.messageId);
  }
  async function acknowledge(job: Job, task = job.id) {
    const key = "receipt:" + job.id;
    if (kv.get(key)) return;
    try {
      const messageId = await send(
        job,
        "Re: " +
          (job.subject || "Zadanie")
            .replace(/^(Re: )+/i, "")
            .replaceAll(/[\r\n]/g, " ")
            .slice(0, 150),
        "Mam Twoją wiadomość. Dam znać, kiedy skończę.",
      );
      kv.put(key, true);
      record(task, { kind: "receipt", sent: true, messageId });
      event(agent, "receipt_sent", job.id);
    } catch (error) {
      record(task, { kind: "receipt", sent: false });
      event(agent, "receipt_failed", job.id);
      throw error;
    }
  }
  function update(id: string, stage: Stage, pr?: number, run?: { ms: number; usage: Usage }) {
    const task = get(id);
    if (!task) return;
    if (stage !== task.stage) {
      delete task.lane;
      delete task.rank;
    }
    if (stage === "working" && !run) task.attempts++;
    if (run) {
      task.elapsed += run.ms;
      addUsage(task.usage, run.usage);
    }
    if (pr) task.pr = pr;
    task.stage = stage;
    save(task);
  }
  async function page(req: Request, user?: string, editable = false, choices: string[] = []) {
    const url = new URL(req.url);

    if (url.origin !== env.ORIGIN || url.pathname !== path) return deny();
    const move = req.method === "POST" && req.headers.get("X-Board") === "move";
    const exchange = req.method === "POST" && !move;
    if (
      (exchange || move) &&
      (req.headers.get("Origin") !== env.ORIGIN ||
        (exchange && req.headers.get("Content-Length") !== "48"))
    )
      return deny();
    if (!(exchange || move) && req.method !== "GET") return deny();
    const key = exchange
      ? await req.text()
      : req.headers
          .get("cookie")
          ?.split(/;\s*/)
          .find((x) => x.startsWith(cookie + "="))
          ?.slice(cookie.length + 1);
    const access =
      key && /^[a-f0-9]{48}$/.test(key)
        ? kv.get<Access>("access:" + (await digest(key)))
        : undefined;
    const viewer = access && access.expires > Date.now() ? access.sender : undefined;
    const owner = exchange ? viewer : (user ?? viewer);
    if (!owner || !env.senders.includes(owner))
      return exchange || move ? deny() : boardPage(agent, null, env.REPOSITORY, avatar(), false);
    if (move) {
      const size = Number(req.headers.get("Content-Length"));
      if (!Number.isInteger(size) || size < 1 || size > 16_384) return deny();
      const raw = await req.text();
      const [lane, ...ids] = raw.split(",");
      if (
        !lane ||
        !/^\d$/.test(lane) ||
        Number(lane) > 3 ||
        ids.length === 0 ||
        new Set(ids).size !== ids.length
      )
        return deny();
      const list = [];
      for (const id of ids) {
        if (!/^[a-f0-9]{64}$/.test(id)) return deny();
        const card = get(id);
        if (!card || card.sender !== owner) return deny();
        list.push(card);
      }
      for (const [rank, card] of list.entries())
        kv.put("board:" + card.id, { ...card, lane: Number(lane), rank });
      return new Response(null, { status: 204 });
    }
    if (exchange)
      return new Response(null, {
        status: 204,
        headers: {
          "Cache-Control": "no-store",
          "Set-Cookie":
            cookie + "=" + key + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" + lifetime,
        },
      });
    const cards = Array.from(kv.list<RecordCard>({ prefix: "board:" }), ([, card]) => card)
      .filter((card) => card.sender === owner)
      .sort((a, b) => (a.rank ?? -1) - (b.rank ?? -1) || b.updated - a.updated);
    return boardPage(
      agent,
      cards,
      env.REPOSITORY,
      avatar(),
      editable,
      await website?.(),
      review,
      choices,
    );
  }
  function cards() {
    return Array.from(kv.list<Card>({ prefix: "board:" }), ([, card]) => card);
  }
  return { send, mail, accept, acknowledge, update, page, avatar, cards };
}
