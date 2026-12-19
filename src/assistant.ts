import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { z } from "zod";

import type { MuminekGitHub, MusselGitHub } from "./github-service.ts";
import type { Drafting } from "./worker.ts";

import { mailbox } from "./avatar.ts";
import { board, event, type Stage } from "./board.ts";
import { previewTool, type PreviewEnv } from "./dev-server.ts";
import { plan, type Proposal } from "./draft.ts";
import { github, installationToken } from "./github.ts";
import { journal, type Entry } from "./journal.ts";
import { attachment, attachments, mediaFor, type Media } from "./media.ts";
import { addUsage, usage, type Usage } from "./meter.ts";
import { receive, type Job } from "./poppy.ts";
import { drafting } from "./prompts.ts";
export { DevServer } from "./dev-server.ts";

interface Env extends PreviewEnv {
  Tasks: DurableObjectNamespace<Task>;
  JOBS: Queue<Job>;
  EMAIL: SendEmail;
  INBOX: string;
  SENDERS: string;
  LIVE: string;
  ORIGIN: string;
  AGENT_NAME: "muminek" | "mussel";
  GITHUB: Service<MuminekGitHub> | Service<MusselGitHub>;
  AI: Service<Drafting>;
}
const allowed = (env: Env) => env.SENDERS.split(",").map((s) => s.trim().toLowerCase());

async function serialize(response: Response) {
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers),
    body: response.body === null ? null : await response.arrayBuffer(),
  };
}
export class Task extends DurableObject<Env> {
  private readonly history = journal(this.ctx.storage.sql);
  private readonly token = installationToken(async () =>
    this.env.GITHUB.issueToken(this.env.REPOSITORY),
  );
  private readonly git = github(this.env.REPOSITORY, this.token, this.env.AGENT_NAME);
  private readonly tasks = board(
    this.env.AGENT_NAME,
    this.ctx.storage.kv,
    this.env,
    this.history.record,
    this.git.website,
  );
  async sessions(url: string) {
    return serialize(this.history.read(this.env.AGENT_NAME, new URL(url)));
  }
  async record(id: string, entry: Entry) {
    this.history.record(id, entry);
  }
  async accept(job: Job) {
    await this.tasks.accept(job);
  }
  async mail(sender: string, body: string) {
    return this.tasks.mail(sender, body);
  }
  async avatar(value?: string) {
    return this.tasks.avatar(value);
  }
  async page(req: Request, admin = false) {
    return serialize(await this.tasks.page(req, undefined, admin));
  }
  async update(id: string, stage: Stage, pr?: number, run?: { ms: number; usage: Usage }) {
    this.tasks.update(id, stage, pr, run);
  }
  private busy = false;
  private async prepare(job: Job, costs: Usage) {
    if (!job.text) return "Wyślij proszę wiadomość bez załączników, do 12 000 znaków.";
    const { token, git } = this;
    let proposal = await this.ctx.storage.get<Proposal>("plan");
    if (!proposal) {
      proposal = await plan(
        job,
        git,
        async (input, image) => {
          const start = Date.now();
          const result = await this.env.AI.measured(input, image);
          await this.env.Tasks.getByName("board").record(job.id, {
            kind: "turn",
            system: drafting,
            model: result.model,
            input,
            images: image ? 1 : 0,
            answer: result.text,
            ms: Date.now() - start,
            usage: result.costs,
          });
          addUsage(costs, result.costs);
          return result.text;
        },
        this.env.WEB ? previewTool(this.env, job.id, git, token) : undefined,
      );
      const { changes, attachments } = proposal.result;
      if (!this.env.WEB && attachments?.length) throw new Error("Inspection unavailable");
      if (this.env.WEB && (changes.length > 0 || attachments?.length))
        await this.env.DevServer.getByName(job.id).confirm(
          proposal.base,
          changes,
          attachments?.map((item) => item.id) ?? [],
        );
    }
    const { base, tree, result } = proposal;
    const media = mediaFor(job.id, result.attachments);
    if (result.changes.length === 0) return { text: result.message, media };
    await this.ctx.storage.put("plan", proposal);
    const pr = await git.propose(job.id, base, tree, result.changes);
    await this.ctx.storage.put("pr", pr.number);
    return {
      media,
      text:
        result.message +
        "\n\nPropozycja do sprawdzenia na GitHubie:\nhttps://github.com/" +
        this.env.REPOSITORY +
        "/pull/" +
        pr.number,
    };
  }
  async run(job: Job, attempt: number) {
    if (this.env.LIVE !== "yes" || job.token || !allowed(this.env).includes(job.sender)) return;
    if (this.busy) throw new Error("Already running");
    if (this.ctx.storage.kv.get("reply") === false) return;
    const tracker = this.env.Tasks.getByName("board");
    const start = Date.now();
    const costs = usage();
    let stage: Stage = attempt >= 6 ? "failed" : "working";
    this.busy = true;
    try {
      const { storage } = this.ctx;
      await tracker.update(job.id, "working");
      let reply = await storage.get<string | { text: string; media: Media } | false>("reply");
      if (reply === false) return;
      if (!reply) {
        try {
          reply = await this.prepare(job, costs);
        } catch (error) {
          await tracker.record(job.id, {
            kind: "error",
            category: error instanceof Error ? error.name : "unknown",
          });
          if (String(error).includes("GitHub App 404")) {
            reply =
              "Brak dostępu do repozytorium. Poproś właściciela o dodanie go do aplikacji Adiunkt na GitHubie i wyślij wiadomość ponownie.";
          } else if (String(error).includes("Model request blocked")) {
            reply =
              "Nie mogę teraz połączyć się z modelem. Nie wprowadzono zmian. Spróbuj ponownie później.";
          } else if (attempt < 3) throw error;
          else
            reply =
              "Nie udało się dokończyć zadania. Sprawdź otwarte propozycje na GitHubie przed ponowną próbą.";
        }
        if (typeof reply === "string") await storage.put("failed", true);
        await storage.put("reply", reply);
        await storage.delete("plan");
      }
      const mail = z
        .union([
          z.string().transform((text) => ({ text, media: undefined })),
          z.object({
            text: z.string(),
            media: z.object({ scope: z.string(), items: z.array(attachment) }),
          }),
        ])
        .parse(reply);
      await this.env.EMAIL.send({
        from: mailbox(this.env.AGENT_NAME, this.env.INBOX, await tracker.avatar()),
        to: job.sender,
        subject:
          "Re: " +
          (job.subject || this.env.AGENT_NAME)
            .replaceAll(/[\r\n]/g, " ")
            .replace(/^(Re: )+/i, "")
            .slice(0, 150),
        attachments: await attachments(mail.media, async (scope, id) =>
          this.env.DevServer.getByName(scope).file(id),
        ),
        ...(await tracker.mail(job.sender, mail.text)),
        headers: { "Auto-Submitted": "auto-replied" },
      });
      stage = storage.kv.get("failed") ? "failed" : storage.kv.get("pr") ? "pr" : "done";
      await storage.put("reply", false);
      await tracker.record(job.id, { kind: "sent", text: mail.text });
    } finally {
      this.busy = false;
      await tracker.update(job.id, stage, this.ctx.storage.kv.get<number>("pr"), {
        ms: Date.now() - start,
        usage: costs,
      });
    }
  }
}

export class BoardService extends WorkerEntrypoint<Env> {
  async avatar(value: string) {
    return this.env.Tasks.getByName("board").avatar(value);
  }
  async page(req: Request, admin = false) {
    const { body, ...init } = await this.env.Tasks.getByName("board").page(req, admin);
    return new Response(body, init);
  }
  async sessions(url: string) {
    const { body, ...init } = await this.env.Tasks.getByName("board").sessions(url);
    return new Response(body, init);
  }
}
const handler = {
  async email(mail, env) {
    if (env.LIVE !== "yes" || mail.rawSize > 500_000 || mail.to.toLowerCase() !== env.INBOX) {
      mail.setReject("Unavailable or oversized");
      return;
    }
    const job = await receive(
      await new Response(mail.raw).arrayBuffer(),
      mail.from,
      mail.to,
      env.INBOX,
      allowed(env),
    );
    if (job) await env.Tasks.getByName("board").accept(job);
    else {
      event(env.AGENT_NAME, "intake_rejected");
      mail.setReject("Message did not pass sender or authentication checks");
    }
  },
  async queue(batch, env) {
    if (env.LIVE !== "yes") throw new Error("Disabled");
    for (const message of batch.messages) {
      await env.Tasks.getByName(message.body.id).run(message.body, message.attempts);
      message.ack();
    }
  },
} satisfies ExportedHandler<Env, Job>;
export { handler as default };
