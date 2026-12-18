import { DurableObject } from "cloudflare:workers";
import { z } from "zod";

import type { MuminekGitHub, MusselGitHub } from "./github-service.ts";
import type { Drafting } from "./worker.ts";

import { previewTool, type PreviewEnv } from "./dev-server.ts";
import { plan, type Proposal } from "./draft.ts";
import { github, installationToken } from "./github.ts";
import { attachment, attachments, mediaFor, type Media } from "./media.ts";
import { receive, type Job } from "./poppy.ts";
export { DevServer } from "./dev-server.ts";

interface Env extends PreviewEnv {
  Tasks: DurableObjectNamespace<Task>;
  JOBS: Queue<Job>;
  EMAIL: SendEmail;
  INBOX: string;
  SENDERS: string;
  LIVE: string;
  AGENT_NAME: "muminek" | "mussel";
  GITHUB: Service<MuminekGitHub> | Service<MusselGitHub>;
  AI: Service<Drafting>;
}
const allowed = (env: Env) => env.SENDERS.split(",").map((s) => s.trim().toLowerCase());

export class Task extends DurableObject<Env> {
  private busy = false;
  private async prepare(job: Job) {
    if (!job.text) return "Wyślij proszę wiadomość bez załączników, do 12 000 znaków.";
    const token = installationToken(async () => this.env.GITHUB.issueToken(this.env.REPOSITORY));
    const git = github(this.env.REPOSITORY, token, this.env.AGENT_NAME);
    let proposal = await this.ctx.storage.get<Proposal>("plan");
    if (!proposal) {
      proposal = await plan(
        job,
        git,
        async (input, image) => this.env.AI.complete(input, image),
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
    this.busy = true;
    try {
      const { storage } = this.ctx;
      let reply = await storage.get<string | { text: string; media: Media } | false>("reply");
      if (reply === false) return;
      if (!reply) {
        try {
          reply = await this.prepare(job);
        } catch (error) {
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
        from: this.env.INBOX,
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
        text: mail.text + "\n\n" + this.env.AGENT_NAME,
        headers: { "Auto-Submitted": "auto-replied" },
      });
      await storage.put("reply", false);
    } finally {
      this.busy = false;
    }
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
    if (job) await env.JOBS.send(job);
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
