import type { BrowserWorker } from "@cloudflare/puppeteer";

import { createRegistry, Harness, type ToolRegistration } from "@earendil-works/pi-durable";
import { arr, bool, int, nullable, obj, opt, str } from "@earendil-works/pi-schema";
import { PiHarness } from "agents/harness/pi";
import { Lifecycle } from "agents/lifecycle";
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";

import type { Notice } from "./admin.ts";
import type { BoardService } from "./assistant.ts";
import type { PoppyGitHub } from "./github-service.ts";

import { auth, loginPage } from "./auth.ts";
import { mailbox, validEmoji } from "./avatar.ts";
import { board, event, type Stage } from "./board.ts";
import { reserveBrowser } from "./browser-budget.ts";
import { replyAddress, type Prompt } from "./decisions.ts";
import { previewTool, type PreviewEnv } from "./dev-server.ts";
import { github, installationToken } from "./github.ts";
import { journal } from "./journal.ts";
import { attachments, contentType, type Media } from "./media.ts";
import { meter, usage, addUsage } from "./meter.ts";
import { enabled, inference } from "./model.ts";
import { answer, receive, type Job } from "./poppy.ts";
import { inspection, tooling } from "./preview.ts";
import { preamble, drafting } from "./prompts.ts";
import { renderReview as renderPage } from "./review.ts";
import { picture } from "./shots.ts";
import { inspectReview, type CheckInput } from "./verification.ts";
import { Workflow, browserLimitMessage } from "./workflow.ts";

const deny = () => new Response("Odmowa dostępu", { status: 403 });
type Message = Job | Notice;
export { DevServer } from "./dev-server.ts";

interface Env extends PreviewEnv {
  MUMINEK: Service<BoardService>;
  MUSSEL: Service<BoardService>;
  Poppy: DurableObjectNamespace<Poppy>;
  JOBS: Queue<Message>;
  EMAIL: SendEmail;
  INBOX: string;
  SENDERS: string;
  ADMIN_EMAIL: string;
  LIVE: string;
  MODEL: string;
  BILLING: string;
  DEEPSEEK_API_KEY?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GITHUB: Service<PoppyGitHub>;
  ORIGIN: string;
  AGENT_NAME?: string;
  DEVICES: string;
  SHOTS: R2Bucket;
  BROWSER: BrowserWorker;
}
const allowed = (env: Env) => env.SENDERS.split(",").map((s) => s.trim().toLowerCase());
export class Poppy extends DurableObject<Env> {
  private readonly history = journal(this.ctx.storage.sql);
  private readonly current = new AsyncLocalStorage<string>();
  async accept(job: Job) {
    await this.tasks.accept(job);
  }
  async measured(input: string, image?: string) {
    const costs = usage();
    const text = await meter.run(costs, async () => this.draft(input, image));
    return { text, costs };
  }
  private readonly token = installationToken(async () =>
    this.env.GITHUB.issueToken(this.env.REPOSITORY),
  );
  private readonly git = github(this.env.REPOSITORY, this.token, "poppy", !this.env.WEB);
  private readonly tasks = board(
    "poppy",
    this.ctx.storage.kv,
    this.env,
    this.history.record,
    this.git.website,
  );
  private readonly provider = inference(this.env, this.ctx.storage.kv);
  async draft(input: string, image?: string) {
    if (!enabled(this.env)) throw new Error("Inference disabled");
    const { models, model } = this.provider;
    const result = await models.completeSimple(
      model,
      {
        systemPrompt: drafting,
        messages: [
          {
            role: "user",
            content: image
              ? [
                  { type: "text", text: input },
                  { type: "image", mimeType: "image/jpeg", data: image },
                ]
              : input,
            timestamp: Date.now(),
          },
        ],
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
      model: this.provider.model,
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
          const id = this.current.getStore();
          if (id)
            this.history.record(id, { kind: "read", session: String(conversationId), base, path });
          return {
            output: [{ type: "text", text: (await this.git.read(base, path)) ?? "Missing file" }],
          };
        },
      };
      const options = obj({
        route: opt(str()),
        selector: opt(str()),
        width: opt(int()),
        height: opt(int()),
        video: opt(bool()),
        steps: opt(arr(obj({ action: str(), selector: str(), value: opt(str()) }))),
        changes: opt(arr(obj({ path: str(), before: nullable(str()), after: nullable(str()) }))),
      });
      const inspect: ToolRegistration<typeof options> = {
        name: "inspect",
        description: tooling,
        parameters: options,
        replay: "safe",
        execute: async (input, { conversationId }) => {
          const values = await this.ctx.storage.get<string>([
            "snapshot:" + conversationId,
            "scope:" + conversationId,
          ]);
          const base = values.get("snapshot:" + conversationId);
          const scope = values.get("scope:" + conversationId);
          if (!base || !scope) throw new Error("Missing session");
          const run = previewTool(this.env, scope, this.git, this.token, true);
          const { jpeg, ...metrics } = await run(base, inspection.parse(input));
          const id = this.current.getStore();
          if (id)
            this.history.record(id, {
              kind: "inspect",
              session: String(conversationId),
              request: JSON.stringify(input),
              metrics: JSON.stringify(metrics),
            });
          return {
            output: [
              { type: "text", text: JSON.stringify(metrics) },
              { type: "image", data: jpeg, mimeType: "image/jpeg" },
            ],
          };
        },
      };
      registry.install({
        name: "iramako",
        tools: this.env.WEB ? [read, inspect] : [read],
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
  private async prompt(input: Prompt | CheckInput, images: string[] = [], scope?: string) {
    if (!enabled(this.env)) throw new Error("Inference disabled");
    const base = "base" in input ? input.base : null;
    const session = await this.harness.sessions.create(
      base ? {} : { agent: { tools: [], maxTurns: 1 } },
    );
    const key = "snapshot:" + session.id;
    if (base)
      await this.ctx.storage.put({ [key]: base, ["scope:" + session.id]: scope ?? session.id });
    try {
      const start = Date.now();
      const costs = usage();
      let response: string | null = null;
      try {
        const result = await meter.run(costs, async () =>
          session.prompt([
            { type: "text", text: JSON.stringify(input) },
            ...images.map((data) => ({ type: "image" as const, data, mimeType: "image/jpeg" })),
          ]),
        );
        response = result.text ?? null;
        if (result.status !== "done" || !response) throw new Error("Incomplete response");
      } finally {
        const total = meter.getStore();
        if (total) addUsage(total, costs);
        const id = this.current.getStore();
        if (id)
          this.history.record(id, {
            kind: "turn",
            system: preamble,
            session: session.id,
            model: this.env.MODEL,
            input: JSON.stringify(input),
            images: images.length,
            answer: response,
            ms: Date.now() - start,
            usage: costs,
          });
      }
      const output = z.looseObject({}).parse(JSON.parse(response));
      if (base && scope && this.env.WEB) {
        const plan = answer.parse(output);
        if (plan.changes.length > 0 || plan.attachments?.length)
          await this.env.DevServer.getByName(scope).confirm(
            base,
            plan.changes,
            plan.attachments?.map((item) => item.id) ?? [],
          );
      }
      return output;
    } finally {
      if (base) await this.ctx.storage.delete([key, "scope:" + session.id]);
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
      save: async (r, job) => {
        this.tasks.update(r.id, r.stage, r.number);
        return job
          ? this.ctx.storage.put({
              ["review:" + r.id]: r,
              ["pending:" + job]: { id: r.id, head: r.head },
            })
          : this.ctx.storage.put("review:" + r.id, r);
      },
      issue: async (token, ticket) => this.ctx.storage.put("ticket:" + token, ticket),
    },
    origin: this.env.ORIGIN,
    ask: async (input, scope) => this.prompt(input, [], scope),
    local: Boolean(this.env.WEB),
    inspect: async (r) =>
      inspectReview(
        r,
        this.git,
        this.env,
        () => reserveBrowser(this.ctx.storage.kv),
        async (input, ...images) => this.prompt(input, images),
        async (media) => {
          return Promise.all(
            media.items
              .filter((item) => item.id.endsWith(".jpg"))
              .map(async (item) => {
                const jpeg = await this.env.DevServer.getByName(media.scope).encoded(item.id);
                if (!jpeg) throw new Error("Missing screenshot");
                return jpeg;
              }),
          );
        },
      ),
  });
  private async processJob(job: Job) {
    try {
      return await this.flow.handle(job);
    } catch (error) {
      const id = this.current.getStore();
      if (id)
        this.history.record(id, {
          kind: "error",
          category: error instanceof Error ? error.name : "unknown",
        });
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
      if ("notice" in job) {
        const id = job.token
          ? this.ctx.storage.kv.get<{ id: string }>("ticket:" + job.token)?.id
          : job.id.split(":")[1];
        return id
          ? await this.current.run(id, async () => this.deliver(job, attempt))
          : await this.deliver(job, attempt);
      }
      const id = job.token
        ? this.ctx.storage.kv.get<{ id: string }>("ticket:" + job.token)?.id
        : job.id;
      if (!id) return await this.deliver(job, attempt);
      if (
        job.token &&
        attempt === 1 &&
        this.ctx.storage.kv.get<{ sender: string }>("ticket:" + job.token)?.sender === job.sender
      )
        this.history.record(id, {
          kind: "received",
          subject: job.subject,
          text: job.text,
          message: job.id,
        });
      const start = Date.now();
      const costs = usage();
      const stage = () => this.ctx.storage.kv.get<{ stage: Stage }>("review:" + id)?.stage;
      if (!job.token && !stage()) this.tasks.update(id, "working");
      let fallback: Stage = "failed";
      try {
        const sent = await this.current.run(id, async () =>
          meter.run(costs, async () => this.deliver(job, attempt)),
        );
        fallback = sent ? (job.text && attempt < 17 ? "done" : "failed") : "working";
        return sent;
      } finally {
        this.tasks.update(id, stage() ?? fallback, undefined, {
          ms: Date.now() - start,
          usage: costs,
        });
      }
    } finally {
      this.deliveries.delete(job.id);
    }
  }
  private async deliver(job: Message, attempt: number) {
    if (!allowed(this.env).includes(job.sender)) return true;
    const key = "reply:" + job.id;
    let response = await this.ctx.storage.get<
      { text: string; token?: string; subject?: string; media?: Media } | false
    >(key);
    if (response === false) return true;
    if ("notice" in job) {
      if (job.notice !== "outcome" && job.sender !== this.admin) return true;
      if (job.notice === "login") return true;
      response = { text: job.text, ...(job.media && { media: job.media }) };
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
      from: mailbox("poppy", this.env.INBOX, this.tasks.avatar()),
      to: job.sender,
      subject: "notice" in job ? subject : "Re: " + subject.replace(/^(Re: )+/i, ""),
      ...(await this.tasks.mail(job.sender, response.text)),
      headers: { "Auto-Submitted": "auto-replied" },
    };
    if (response.media)
      mail.attachments = await attachments(response.media, async (scope, id) =>
        this.env.DevServer.getByName(scope).file(id),
      );
    if (token) mail.replyTo = replyAddress(this.env.INBOX, token);
    await this.env.EMAIL.send(mail);
    const id = this.current.getStore();
    if (id) this.history.record(id, { kind: "sent", text: response.text });
    await this.ctx.storage.put(key, false);
    return true;
  }
  async isAdministrator(cookie: string) {
    if (!this.admin) return false;
    const login = auth(this.ctx.storage, this.env, allowed(this.env));
    return (await login.user(new Request(this.env.ORIGIN, { headers: { cookie } }))) === this.admin;
  }
  async web(req: Request) {
    const renderReview = async (state: Parameters<typeof renderPage>[0]) =>
      renderPage(state, this.tasks.avatar() + " " + (this.env.AGENT_NAME || "adiunkt"));
    const { env } = this,
      url = new URL(req.url);

    if (!enabled(env) || url.origin !== env.ORIGIN) return deny();
    const login = auth(this.ctx.storage, env, allowed(env));
    if (url.pathname.startsWith("/auth/") || url.pathname === "/logout") {
      try {
        return await login.handle(req);
      } catch {
        return deny();
      }
    }
    if (url.pathname === "/enroll") return loginPage(true, env.AGENT_NAME);
    if (url.pathname.startsWith("/sessions/")) {
      if (req.method !== "GET" || !this.admin || (await login.user(req)) !== this.admin)
        return deny();
      if (url.pathname === "/sessions/poppy") return this.history.read("poppy", url);
      if (url.pathname === "/sessions/muminek") return env.MUMINEK.sessions(req.url);
      if (url.pathname === "/sessions/mussel") return env.MUSSEL.sessions(req.url);
      return deny();
    }
    const user = await login.user(req);
    const admin = Boolean(this.admin && user === this.admin);
    if (url.pathname.startsWith("/avatar/")) {
      if (!admin || req.method !== "POST" || req.headers.get("Origin") !== env.ORIGIN)
        return deny();
      const value = await req.text();
      if (!validEmoji(value)) return deny();
      if (url.pathname === "/avatar/poppy") this.tasks.avatar(value);
      else if (url.pathname === "/avatar/muminek") await env.MUMINEK.avatar(value);
      else if (url.pathname === "/avatar/mussel") await env.MUSSEL.avatar(value);
      else return deny();
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/tasks/poppy") return this.tasks.page(req, user ?? undefined, admin);
    if (!["/", "/before", "/after", "/media"].includes(url.pathname)) return deny();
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
        if (url.pathname === "/media") {
          const file = url.searchParams.get("file");
          if (!file || !r.media?.items.some((item) => item.id === file)) return deny();
          const buffer = await env.DevServer.getByName(r.media.scope).file(file);
          return buffer
            ? new Response(buffer, {
                headers: {
                  "Content-Type": contentType(file),
                  "X-Content-Type-Options": "nosniff",
                  "Cache-Control": "private, no-store",
                },
              })
            : new Response(null, { status: 404 });
        }
        if (r.media) return deny();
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
        ...(r.media && { media: r.media.items }),
      });
    } catch {
      return renderReview({ error: true });
    }
  }
}
export class Drafting extends WorkerEntrypoint<Env> {
  async measured(input: string, image?: string) {
    if (!enabled(this.env) || input.length > 200_000 || (image?.length ?? 0) > 1_500_000)
      throw new Error("Drafting unavailable");
    const result = await this.env.Poppy.getByName("iramako").measured(input, image);
    return { text: result.text, costs: { ...result.costs }, model: this.env.MODEL };
  }
  async complete(input: string, image?: string) {
    if (!enabled(this.env) || input.length > 200_000 || (image?.length ?? 0) > 1_500_000)
      throw new Error("Drafting unavailable");
    return this.env.Poppy.getByName("iramako").draft(input, image);
  }
}
const handler = {
  async email(mail, env) {
    if (!enabled(env) || mail.rawSize > 500_000) {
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
    if (job) await env.Poppy.getByName("iramako").accept(job);
    else {
      event("poppy", "intake_rejected");
      mail.setReject("Message did not pass sender or authentication checks");
    }
  },
  async queue(batch, env) {
    if (!enabled(env)) throw new Error("Disabled");
    for (const m of batch.messages) {
      if (await env.Poppy.getByName("iramako").run(m.body, m.attempts)) m.ack();
      else m.retry({ delaySeconds: 30 });
    }
  },
  async fetch(req, env) {
    if (!enabled(env) || new URL(req.url).origin !== env.ORIGIN)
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
    const path = new URL(req.url).pathname;
    const poppy = env.Poppy.getByName("iramako");
    if (path === "/tasks/muminek" || path === "/tasks/mussel") {
      const secondary = path === "/tasks/muminek" ? env.MUMINEK : env.MUSSEL;
      const cookies = req.headers.get("Cookie")?.split(/;\s*/) ?? [];
      const login = cookies.find((cookie) => cookie.startsWith("__Host-poppy="));
      const admin = Boolean(login && req.method === "GET" && (await poppy.isAdministrator(login)));
      const headers = new Headers(req.headers);
      headers.set(
        "Cookie",
        cookies.find((cookie) => cookie.startsWith("__Host-board-" + path.slice(7) + "=")) ?? "",
      );
      const response = await secondary.page(new Request(req, { headers }), admin);
      return new Response(response.body === null ? null : await response.arrayBuffer(), response);
    }
    return poppy.web(req);
  },
} satisfies ExportedHandler<Env, Message>;

export { handler as default };
