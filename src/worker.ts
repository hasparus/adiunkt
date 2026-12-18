import type { BrowserWorker } from "@cloudflare/puppeteer";

import { InMemoryCredentialStore, type Credential } from "@earendil-works/pi-ai";
import { registerLazyOAuthFlows } from "@earendil-works/pi-ai/lazy-oauth";
import { createModels } from "@earendil-works/pi-ai/models";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { createRegistry, Harness, type ToolRegistration } from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";
import { PiHarness } from "agents/harness/pi";
import { Lifecycle } from "agents/lifecycle";
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { z } from "zod";

import type { PoppyGitHub } from "./github-service.ts";

import { checkSession, type Notice } from "./admin.ts";
import { auth, loginPage } from "./auth.ts";
import { reserveBrowser } from "./browser-budget.ts";
import { replyAddress, type Prompt } from "./decisions.ts";
import { github, installationToken } from "./github.ts";
import { receive, type Job } from "./poppy.ts";
import { preamble, drafting } from "./prompts.ts";
import { renderReview as renderPage } from "./review.ts";
import { picture } from "./shots.ts";
import { inspectReview, type CheckInput } from "./verification.ts";
import { Workflow, browserLimitMessage } from "./workflow.ts";

registerLazyOAuthFlows();
const deny = () => new Response("Odmowa dostępu", { status: 403 });
type Message = Job | Notice;
interface Env {
  Poppy: DurableObjectNamespace<Poppy>;
  JOBS: Queue<Message>;
  EMAIL: SendEmail;
  INBOX: string;
  SENDERS: string;
  ADMIN_EMAIL: string;
  LIVE: string;
  MODEL: string;
  PI_LOGIN: string;
  REPOSITORY: string;
  GITHUB: Service<PoppyGitHub>;
  ORIGIN: string;
  AGENT_NAME?: string;
  DEVICES: string;
  SHOTS: R2Bucket;
  BROWSER: BrowserWorker;
}
const allowed = (env: Env) => env.SENDERS.split(",").map((s) => s.trim().toLowerCase());
const authSchema = z
  .object({
    type: z.literal("oauth"),
    access: z.string(),
    refresh: z.string(),
    expires: z.number(),
    version: z.string(),
  })
  .loose();
export class Poppy extends DurableObject<Env> {
  private readonly git = github(
    this.env.REPOSITORY,
    installationToken(async () => this.env.GITHUB.issueToken(this.env.REPOSITORY)),
  );
  private makeModels() {
    const { storage } = this.ctx;
    const credentials = new (class extends InMemoryCredentialStore {
      override async modify(...args: Parameters<InMemoryCredentialStore["modify"]>) {
        const result = await super.modify(...args);
        if (result) await storage.put("credential", result);
        return result;
      }
    })();
    const models = createModels({ credentials });
    models.setProvider(openaiCodexProvider());
    return { models, credentials };
  }
  private readonly provider = this.makeModels();
  private initialized?: Promise<void>;
  private async loadCredential(seed: z.infer<typeof authSchema>) {
    const { storage } = this.ctx;
    const [saved, version] = await Promise.all([
      storage.get<Credential>("credential"),
      storage.get<string>("version"),
    ]);
    await this.provider.credentials.modify("openai-codex", async () =>
      version === seed.version && saved ? saved : seed,
    );
    await storage.put("version", seed.version);
  }
  async checkLogin() {
    const seed = authSchema.parse(JSON.parse(this.env.PI_LOGIN));
    this.initialized ??= this.loadCredential(seed);
    await this.initialized;
    const ok = await checkSession(
      async () => this.provider.models.getAuth("openai-codex"),
      this.admin,
      seed.version,
      async (notice) => {
        if (this.ctx.storage.kv.get("reply:" + notice.id) !== false)
          await this.env.JOBS.send(notice);
      },
    );
    if (!ok) throw new Error("ChatGPT authentication unavailable");
  }
  async draft(input: string) {
    await this.checkLogin();
    const model = this.provider.models.getModel("openai-codex", this.env.MODEL)!;
    const result = await this.provider.models.completeSimple(
      model,
      {
        systemPrompt: drafting,
        messages: [{ role: "user", content: input, timestamp: Date.now() }],
      },
      { transport: "sse" },
    );
    if (result.stopReason !== "stop") {
      if (/blocked/i.test(result.errorMessage ?? "")) throw new Error("Model request blocked");
      throw new Error("Incomplete draft");
    }
    return result.content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("");
  }
  private readonly harness = new PiHarness({
    defaults: {
      model: this.provider.models.getModel("openai-codex", this.env.MODEL)!,
      maxTurns: 25,
    },
    harness: async ({ storage, context, instrument }) => {
      const registry = createRegistry();
      const parameters = obj({ path: str() });
      const read: ToolRegistration<typeof parameters> = {
        name: "read_file",
        description: "Read a text file from this task’s Iramako snapshot by path.",
        parameters,
        replay: "safe",
        execute: async ({ path }, { conversationId }) => {
          const base = await this.ctx.storage.get<string>("snapshot:" + conversationId);
          if (!base) throw new Error("No snapshot for this session");
          return {
            output: [{ type: "text", text: (await this.git.read(base, path)) ?? "Missing file" }],
          };
        },
      };
      registry.install({
        name: "iramako",
        tools: [read],
        sections: [
          {
            key: "preamble",
            tag: false,
            render: () => preamble,
          },
        ],
      });
      return Harness.open(storage, instrument({ models: this.provider.models, registry }), context);
    },
  });
  readonly lifecycle = Lifecycle.install(this).use(this.harness);
  private async prompt(input: Prompt | CheckInput, images: string[] = []) {
    await this.checkLogin();
    const base = "base" in input ? input.base : null;
    const session = await this.harness.sessions.create(
      base ? {} : { agent: { tools: [], maxTurns: 1 } },
    );
    const key = "snapshot:" + session.id;
    if (base) await this.ctx.storage.put(key, base);
    try {
      const result = await session.prompt([
        { type: "text", text: JSON.stringify(input) },
        ...images.map((data) => ({ type: "image" as const, data, mimeType: "image/jpeg" })),
      ]);
      if (result.status !== "done" || !result.text) throw new Error("Incomplete response");
      return z.looseObject({}).parse(JSON.parse(result.text));
    } finally {
      if (base) await this.ctx.storage.delete(key);
    }
  }
  private readonly admin = allowed(this.env).includes(this.env.ADMIN_EMAIL)
    ? this.env.ADMIN_EMAIL
    : "";
  private readonly flow = new Workflow({
    admin: this.admin,
    repository: this.env.REPOSITORY,
    notify: async (notice) => {
      await this.env.JOBS.send(notice);
    },
    git: this.git,
    storage: {
      review: async (id) => this.ctx.storage.get("review:" + id),
      ticket: async (token) => this.ctx.storage.get("ticket:" + token),
      pending: async (id) => this.ctx.storage.get("pending:" + id),
      save: async (r, job) =>
        job
          ? this.ctx.storage.put({
              ["review:" + r.id]: r,
              ["pending:" + job]: { id: r.id, head: r.head },
            })
          : this.ctx.storage.put("review:" + r.id, r),
      issue: async (token, ticket) => this.ctx.storage.put("ticket:" + token, ticket),
    },
    origin: this.env.ORIGIN,
    ask: async (input) => this.prompt(input),
    inspect: async (r) =>
      inspectReview(
        r,
        this.git,
        this.env,
        () => reserveBrowser(this.ctx.storage.kv),
        async (input, before, after) => this.prompt(input, [before, after]),
      ),
  });
  private async processJob(job: Job) {
    try {
      return await this.flow.handle(job);
    } catch (error) {
      await this.ctx.storage.put(
        "failure:" + job.id,
        error instanceof Error ? error.name : "Unknown",
      );
      return "pending" as const;
    }
  }
  private readonly deliveries = new Set<string>();
  async run(job: Message, attempt: number) {
    if (this.deliveries.has(job.id)) return false;
    this.deliveries.add(job.id);
    try {
      return await this.deliver(job, attempt);
    } finally {
      this.deliveries.delete(job.id);
    }
  }
  private async deliver(job: Message, attempt: number) {
    if (!allowed(this.env).includes(job.sender)) return true;
    const key = "reply:" + job.id;
    let response = await this.ctx.storage.get<
      { text: string; token?: string; subject?: string } | false
    >(key);
    if (response === false) return true;
    if ("notice" in job) {
      if (job.notice !== "outcome" && job.sender !== this.admin) return true;
      if (
        job.notice === "login" &&
        job.id !== "login:" + authSchema.parse(JSON.parse(this.env.PI_LOGIN)).version
      )
        return true;
      response = { text: job.text };
    } else if (!response) {
      const result = await this.processJob(job);
      if (result === "ignore") return true;
      if (result === "pending" && attempt < 17) return false;
      response = result === "pending" ? await this.flow.timeout(job) : result;
      await this.ctx.storage.put(key, response);
    }
    const token = response.token ?? job.token;
    const subject = (response.subject || job.subject || "Iramako")
      .replaceAll(/[\r\n]/g, " ")
      .slice(0, 150);
    const mail: EmailMessageBuilder = {
      from: this.env.INBOX,
      to: job.sender,
      subject: "notice" in job ? subject : "Re: " + subject.replace(/^(Re: )+/i, ""),
      text: response.text + "\n\nPoppy · Iramako",
      headers: { "Auto-Submitted": "auto-replied" },
    };
    if (token) mail.replyTo = replyAddress(this.env.INBOX, token);
    await this.env.EMAIL.send(mail);
    await this.ctx.storage.put(key, false);
    return true;
  }
  async web(req: Request) {
    const renderReview = async (state: Parameters<typeof renderPage>[0]) =>
      renderPage(state, this.env.AGENT_NAME);
    const { env } = this,
      url = new URL(req.url);

    if (env.LIVE !== "yes" || url.origin !== env.ORIGIN) return deny();
    const login = auth(this.ctx.storage, env, allowed(env));
    if (url.pathname.startsWith("/auth/") || url.pathname === "/logout") {
      try {
        return await login.handle(req);
      } catch {
        return deny();
      }
    }
    if (url.pathname === "/enroll") return loginPage(true, env.AGENT_NAME);
    if (!["/", "/before", "/after"].includes(url.pathname)) return deny();
    const user = await login.user(req);
    if (!user) return req.method === "GET" ? loginPage(false, env.AGENT_NAME) : deny();
    const id = url.searchParams.get("id") ?? "";
    if (!id && url.pathname === "/") return renderReview({ signedIn: true });
    if (!/^[a-f0-9]{64}$/.test(id)) return deny();
    const r = await this.flow.get(id);
    if (!r) return deny();
    if (r.escalation?.requester === user && req.method === "GET" && url.pathname === "/") {
      if (r.stage === "approve") return renderReview({ merged: true });
      if (r.stage === "reject") return renderReview({ rejected: true });
      return renderReview({
        working: true,
        subject: r.subject,
        problem: "Propozycja czeka na decyzję administratora.",
      });
    }
    if (!this.flow.canReview(r, user)) return deny();
    try {
      if (url.pathname !== "/") {
        if (req.method !== "GET") return deny();
        if ((r.stage !== "ready" && r.stage !== "approve") || url.searchParams.get("v") !== r.head)
          return deny();
        return await picture(env.SHOTS, r.head, url.pathname === "/before" ? "before" : "after");
      }
      if (req.method === "POST") {
        if (
          req.headers.get("Origin") !== env.ORIGIN ||
          req.headers.get("Content-Type") !== "application/x-www-form-urlencoded"
        )
          return deny();
        const data = new URLSearchParams(await req.text());
        if (data.getAll("choice").length !== 1 || data.getAll("head").length !== 1) return deny();
        const choice = z.enum(["approve", "reject"]).parse(data.get("choice"));
        await this.flow.decide(id, user, data.get("head") ?? "", choice);
        return new Response(null, {
          status: 303,
          headers: { Location: url.href },
        });
      }
      if (req.method !== "GET") return deny();
      if (r.stage === "testing" || r.stage === "publishing")
        return await renderReview({ working: true, subject: r.subject });
      if (r.stage === "blocked")
        return await renderReview({
          working: true,
          subject: r.subject,
          problem: r.browserLimit
            ? browserLimitMessage
            : "Nie udało się potwierdzić poprawności zmian.",
        });
      if (r.stage === "approve" || r.stage === "reject")
        return await renderReview(r.stage === "approve" ? { merged: true } : { rejected: true });
      const checks = await this.git.review(id, r.number, r.head);
      if (!checks.ready)
        return await renderReview({
          working: true,
          subject: r.subject,
          problem:
            "Podgląd jest niedostępny. Odśwież stronę lub odpowiedz na e-mail w sprawie zmian.",
        });
      return await renderReview({
        ...checks,
        replyTo: replyAddress(this.env.INBOX, r.token),
        subject: r.subject,
        summary: r.escalation ? r.escalation.reason + " " + r.summary : r.summary,
        report: r.report,
        id,
        route: r.route,
      });
    } catch {
      return renderReview({ error: true });
    }
  }
}
export class Drafting extends WorkerEntrypoint<Env> {
  async complete(input: string) {
    if (this.env.LIVE !== "yes" || input.length > 200_000) throw new Error("Drafting unavailable");
    return this.env.Poppy.getByName("iramako").draft(input);
  }
}
const handler = {
  async scheduled(_event, env) {
    if (env.LIVE === "yes" && env.PI_LOGIN) await env.Poppy.getByName("iramako").checkLogin();
  },
  async email(mail, env) {
    if (env.LIVE !== "yes" || mail.rawSize > 500_000) {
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
    for (const m of batch.messages) {
      if (await env.Poppy.getByName("iramako").run(m.body, m.attempts)) m.ack();
      else m.retry({ delaySeconds: 30 });
    }
  },
  async fetch(req, env) {
    if (env.LIVE !== "yes" || new URL(req.url).origin !== env.ORIGIN)
      return new Response("Forbidden", { status: 403 });
    if (req.method !== "GET" && req.method !== "POST") return deny();
    if (req.method === "POST") {
      const size = Number(req.headers.get("Content-Length"));
      if (
        (size < 1 && new URL(req.url).pathname !== "/logout") ||
        !Number.isSafeInteger(size) ||
        size > 65_536
      )
        return deny();
    }
    return env.Poppy.getByName("iramako").web(req);
  },
} satisfies ExportedHandler<Env, Message>;

export { handler as default };
