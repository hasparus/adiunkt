import type { BrowserWorker } from "@cloudflare/puppeteer";

import { Harness } from "@earendil-works/pi-durable";
import { PiHarness } from "agents/harness/pi";
import { Lifecycle } from "agents/lifecycle";
import { DurableObject } from "cloudflare:workers";
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";

import type { Notice } from "./admin.ts";
import type { GitHub } from "./github-service.ts";

import { identity, type Viewer } from "./access.ts";
import { digest, loginPage } from "./auth.ts";
import { validEmoji } from "./avatar.ts";
import { board, event, type Stage } from "./board.ts";
import { reserveBrowser } from "./browser-budget.ts";
import { snapshot } from "./checkpoint.ts";
import { askUser, failure, lowercase, modelReply, outgoing } from "./conversation.ts";
import { replyAddress, type Prompt } from "./decisions.ts";
import { budget, sessionUsage } from "./deepseek.ts";
import { previewTool, type PreviewEnv } from "./dev-server.ts";
import { github, installationToken } from "./github.ts";
import { name, type Inbox } from "./inboxes.ts";
import { InspectionError, type Stop } from "./inspection.ts";
import { journal } from "./journal.ts";
import { mailboxImages, recentImages, visualInput, type MailImage } from "./mail-images.ts";
import { attachments, captureId, contentType, type Media } from "./media.ts";
import { meter, usage, addUsage } from "./meter.ts";
import { enabled, inference } from "./model.ts";
import { confirmCaptures } from "./preview.ts";
import { validateEdits, receive, type Job } from "./project.ts";
import { preamble } from "./prompts.ts";
import { debuggerPage } from "./replay/dashboard.tsx";
import { debugMcp } from "./replay/mcp.ts";
import { OAuthDatabase } from "./replay/oauth-store.ts";
import { oauth, oauthRoute } from "./replay/oauth.tsx";
import { trials, type TrialJob } from "./replay/trials.ts";
import { renderReview as renderPage } from "./review.tsx";
import { picture } from "./shots.ts";
import { tools } from "./tools.ts";
import { inspectReview, type CheckInput } from "./verification.ts";
import { Workflow, blockedMessage } from "./workflow.ts";

const deny = () => new Response("Odmowa dostępu", { status: 403 });
type Message = (Job | Notice) & { inbox?: string };
export { DevServer, Packages } from "./dev-server.ts";

interface Env extends Omit<PreviewEnv, "REPOSITORY"> {
  Inboxes: DurableObjectNamespace<Adiunkt>;
  JOBS: Queue<Message | TrialJob>;
  EMAIL: SendEmail;
  ADMIN_EMAIL: string;
  LIVE: string;
  MODEL: string;
  BILLING: string;
  DEEPSEEK_API_KEY?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GITHUB: Service<GitHub>;
  ORIGIN: string;

  SHOTS: R2Bucket;
  BROWSER: BrowserWorker;
}
const original = "iramako";
const central = (env: Env) => env.Inboxes.getByName(original);
const objectName = (account: Inbox) => (account.legacy ? original : "inbox:" + account.name);
const address = (account: Inbox, env: Env) => account.name + "@" + new URL(env.ORIGIN).hostname;
const senders = (account: Inbox, env: Env) => [
  ...new Set([...account.senders, env.ADMIN_EMAIL].filter(Boolean)),
];

class Adiunkt extends DurableObject<Env> {
  private account?: Inbox;
  private get profile() {
    if (!this.account) throw new Error("Inbox not loaded");
    return this.account;
  }
  private bind(account: Inbox) {
    if (!account.active || this.ctx.id.name !== objectName(account)) throw new Error("Wrong inbox");
    if (this.account && account.sandbox !== this.account.sandbox)
      throw new Error("Cannot change running inspection mode");
    if (!this.account || account.revision > this.account.revision) this.account = account;
    if (this.account.revision !== account.revision) throw new Error("Stale settings");
  }
  private get agent() {
    return this.profile.name;
  }
  private get prOnly() {
    return this.profile.policy === "pull-request";
  }
  private get allowed() {
    return senders(this.profile, this.env);
  }
  private readonly history = journal(this.ctx.storage.sql);
  private readonly delivery = new AsyncLocalStorage<string>();
  private readonly current = new AsyncLocalStorage<string>();
  private readonly incoming = new AsyncLocalStorage<MailImage[]>();
  async accept(account: Inbox, job: Job) {
    this.bind(account);
    await this.tasks.accept(job);
  }
  private readonly ledger = budget(this.ctx.storage.kv);
  async reserve() {
    return this.ledger.reserve();
  }
  async settle(key: string, cost: number) {
    this.ledger.settle(key, cost);
  }
  async browser() {
    return reserveBrowser(this.ctx.storage.kv);
  }
  private readonly token = installationToken(async () => this.env.GITHUB.issueToken(this.agent));
  private client?: ReturnType<typeof github>;
  private get git() {
    return (this.client ??= github(
      this.profile.repository,
      this.token,
      this.agent,
      !this.local,
      this.ctx.storage.kv,
    ));
  }
  private get local() {
    return Boolean(this.env.WEB && this.profile.sandbox);
  }
  private get tasks() {
    return board(
      this.agent,
      this.ctx.storage.kv,
      {
        ORIGIN: this.env.ORIGIN,
        INBOX: address(this.profile, this.env),
        senders: this.allowed,
        REPOSITORY: this.profile.repository,
        EMAIL: this.env.EMAIL,
        JOBS: { send: async (job) => this.env.JOBS.send({ ...job, inbox: this.agent }) },
      },
      this.history.record,
      this.git.website,
      !this.prOnly,
    );
  }
  private readonly monthly: NonNullable<Parameters<typeof inference>[1]> =
    this.ctx.id.name === original
      ? this.ledger
      : {
          reserve: async () => central(this.env).reserve(),
          settle: async (key, cost) => central(this.env).settle(key, cost),
        };
  private readonly provider = inference(this.env, this.monthly);
  private readonly trialHistory = journal(this.ctx.storage.sql, "trials");
  private get trials() {
    return trials(
      this.ctx.storage.kv,
      this.history,
      this.trialHistory,
      this.agent,
      this.profile.repository,
    );
  }
  private get replayKey() {
    return this.env.BILLING === "deepseek" ? this.env.DEEPSEEK_API_KEY?.trim() : undefined;
  }
  private trialScope(id: string) {
    return this.agent + ":replay:" + id;
  }
  async executeTrial(account: Inbox, job: TrialJob) {
    this.bind(account);
    await this.trials.execute(job, {
      key: this.replayKey,
      image: mailboxImages(this.env.SHOTS, this.agent).read,
      git: this.git,
      monthly: this.monthly,
      prOnly: this.prOnly,
      preview: this.local
        ? previewTool(
            { DevServer: this.env.DevServer, REPOSITORY: this.profile.repository },
            this.trialScope(job.trial),
            this.git,
            this.ctx.storage.kv,
            this.token,
          )
        : undefined,
    });
  }
  private readonly harness = new PiHarness({
    defaults: {
      model: this.provider.model,
      maxTurns: 25,
    },
    harness: async ({ storage, context, instrument }) => {
      if (!this.account) {
        const { name } = this.ctx.id;
        if (!name) throw new Error("Missing inbox name");
        const account = await this.env.GITHUB.lookup(
          name === original ? undefined : name.slice("inbox:".length),
        );
        if (!account) throw new Error("Missing inbox");
        this.bind(account);
      }
      const { kv } = this.ctx.storage;
      const registry = tools({
        stopped: (id) => kv.get<Stop>("stop:" + id),
        stop: (id, reason) => kv.put("stop:" + id, reason),
        session: async (id) => {
          const values = await this.ctx.storage.get<string>(["snapshot:" + id, "scope:" + id]);
          const revision = kv.get<number>("settings:" + id);
          if (revision !== undefined && revision !== this.profile.revision)
            throw new Error("Inbox settings changed");
          const base = values.get("snapshot:" + id);
          const scope = values.get("scope:" + id);
          if (!base || !scope) throw new Error("Missing session");
          return { base, scope, task: kv.get<string>("task:" + id) };
        },
        question: (id, request) => this.ctx.storage.kv.put("ask:" + id, request),
        opened: (id, path) => {
          const key = "read:" + id;
          const files = this.ctx.storage.kv.get<string[]>(key) ?? [];
          if (!files.includes(path)) this.ctx.storage.kv.put(key, [...files, path]);
        },
        task: () => this.current.getStore(),
        record: this.history.record,
        read: this.git.read,
        local: this.local,
        preview: (scope, retry) =>
          previewTool(
            { DevServer: this.env.DevServer, REPOSITORY: this.profile.repository },
            scope,
            this.git,
            this.ctx.storage.kv,
            this.token,
            retry,
          ),
      });
      return Harness.open(storage, instrument({ models: this.provider.models, registry }), context);
    },
  });
  readonly lifecycle = Lifecycle.install(this).use(this.harness);
  private async prompt(input: Prompt | CheckInput, images: string[] = [], scope?: string) {
    if (!enabled(this.env)) throw new Error("Inference disabled");
    const base = "base" in input ? input.base : null;
    const payload =
      base && this.profile.instructions
        ? { ...input, preferences: this.profile.instructions }
        : input;
    const task = this.current.getStore();
    const { kv } = this.ctx.storage;
    const refs =
      task && (base || input.mode === "audit")
        ? recentImages(
            kv.get<MailImage[]>("references:" + task) ?? [],
            this.incoming.getStore() ?? [],
          )
        : [];
    if (task && base && refs.length) kv.put("references:" + task, refs);
    const system = preamble(this.agent, this.profile.repository, input.mode);
    const delivery = this.delivery.getStore();
    if (!delivery) throw new Error("Missing delivery");
    const operationId = await digest(
      JSON.stringify([delivery, task, this.profile.revision, system, payload, scope, refs, images]),
    );
    const key = "prompt:" + delivery;
    const pending = kv.get<{ operationId: string; session: string; recorded?: boolean }>(key);
    if (pending && pending.operationId !== operationId) this.clearPrompt(delivery);
    const session =
      pending?.operationId === operationId
        ? this.harness.sessions.get(pending.session)
        : await this.harness.sessions.create({
            agent: { instructions: system, ...(!base && { tools: [], maxTurns: 1 }) },
          });
    if (base) {
      kv.put("settings:" + session.id, this.profile.revision);
      kv.put("snapshot:" + session.id, base);
      kv.put("scope:" + session.id, scope ?? session.id);
      if (task) kv.put("task:" + session.id, task);
    }
    const recorded = pending?.operationId === operationId && pending.recorded;
    if (!recorded) kv.put(key, { session: session.id, operationId });
    try {
      const start = Date.now();
      const costs = usage();
      let response: string | null = null;
      try {
        const result = await meter.run(costs, async () =>
          session.prompt(
            [
              { type: "text", text: JSON.stringify(payload) },
              ...images.map((data) => ({ type: "image" as const, data, mimeType: "image/jpeg" })),
              ...(await visualInput(refs, mailboxImages(this.env.SHOTS, this.agent).read)),
            ],
            { operationId },
          ),
        );
        if (!recorded && pending?.operationId === operationId && this.env.BILLING === "deepseek") {
          const recovered = sessionUsage(await session.messages());
          if (recovered.calls > costs.calls) Object.assign(costs, recovered);
        }
        const stop = kv.get<Stop>("stop:" + session.id);
        if (stop) throw new InspectionError(stop, "Preview stopped");
        const question = base && this.ctx.storage.kv.get("ask:" + session.id);
        response = question ? JSON.stringify(question) : (result.text ?? null);
        if (result.status !== "done" || !response) throw new Error("Incomplete response");
      } finally {
        const total = meter.getStore();
        if (total) addUsage(total, costs);
        const id = this.current.getStore();
        if (id && !recorded) {
          this.history.record(id, {
            kind: "turn",
            system,
            session: session.id,
            model: this.provider.model.id,
            input: JSON.stringify(payload),
            images: images.length + refs.length,
            ...(refs.length && { references: refs }),
            answer: response,
            ms: Date.now() - start,
            usage: costs,
          });
          kv.put(key, { session: session.id, operationId, recorded: true });
        }
      }
      const output = modelReply(response);
      if (base && !askUser.safeParse(output).success) {
        const plan = validateEdits(
          output,
          new Set(this.ctx.storage.kv.get<string[]>("read:" + session.id)),
        );
        if (scope && this.local && (plan.changes.length > 0 || plan.attachments?.length))
          await confirmCaptures(
            this.git,
            await this.env.DevServer.getByName(scope).observations(),
            base,
            plan,
          );
      }
      return output;
    } catch (error) {
      if (!(error instanceof InspectionError)) this.clearPrompt(delivery);
      throw error;
    }
  }
  private clearPrompt(delivery: string) {
    const { kv } = this.ctx.storage;
    const key = "prompt:" + delivery;
    const pending = kv.get<{ session: string }>(key);
    if (!pending) return;
    for (const prefix of ["snapshot", "scope", "task", "ask", "read", "stop", "settings"])
      kv.delete(prefix + ":" + pending.session);
    kv.delete(key);
  }
  private get admin() {
    return this.env.ADMIN_EMAIL;
  }
  private workflow?: Workflow;
  private get flow() {
    return (this.workflow ??= new Workflow({
      agent: this.agent,
      admin: this.admin,
      prOnly: this.prOnly,
      repository: this.profile.repository,
      notify: async (notice) => {
        await this.env.JOBS.send({ ...notice, inbox: this.agent });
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
      local: this.local,
      inspect: async (r) => {
        this.history.record(r.id, {
          kind: "checkpoint",
          version: 1,
          review: snapshot(r),
          repository: this.profile.repository,
          local: this.local,
          prOnly: this.prOnly,
        });
        const result = await inspectReview(
          r,
          this.git,
          this.env,
          async () => (this.profile.legacy ? this.browser() : central(this.env).browser()),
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
          this.prOnly,
        );
        this.history.record(r.id, {
          kind: "verification",
          head: r.head,
          attempt: r.attempt,
          result,
        });
        return result;
      },
    }));
  }
  private async processJob(job: Job) {
    try {
      const result = await this.flow.handle(job);
      this.ctx.storage.kv.delete("failure:" + job.id);
      return result;
    } catch (error) {
      const id = this.current.getStore();
      if (id)
        this.history.record(id, {
          kind: "error",
          category: error instanceof Error ? error.name : "unknown",
        });
      if (error instanceof InspectionError && error.fault !== "application")
        return this.flow.timeout(job, undefined, error.fault);
      await this.ctx.storage.put(
        "failure:" + job.id,
        failure(error instanceof Error ? error : new Error("Unhandled failure")),
      );
      return "pending" as const;
    }
  }
  private readonly deliveries = new Set<string>();
  async run(account: Inbox, job: Message, attempt: number) {
    this.bind(account);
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
      if (!this.allowed.includes(job.sender)) return true;
      const ticket = job.token
        ? this.ctx.storage.kv.get<{ id: string; sender: string }>("ticket:" + job.token)
        : undefined;
      if (job.token && ticket?.sender !== job.sender) return true;
      const id = ticket?.id ?? job.task ?? job.id;
      if (this.ctx.storage.kv.get("reply:" + job.id) === false) return true;
      if (
        job.duplicate &&
        !this.ctx.storage.kv.get("review:" + id) &&
        this.ctx.storage.kv.get<{ stage: Stage }>("board:" + id)?.stage === "waiting"
      ) {
        const waiting = this.ctx.storage.kv.get<string>("waiting:" + id);
        if (waiting)
          await this.ctx.storage.put("reply:" + job.id, { text: waiting, waiting: true });
      }
      if (ticket && attempt === 1)
        this.history.record(id, {
          kind: "received",
          subject: job.subject,
          text: job.text,
          message: job.id,
        });
      await this.tasks.acknowledge(job, id);
      const start = Date.now();
      const costs = usage();
      const stage = () => {
        const review = this.ctx.storage.kv.get<{ stage: Stage; questions?: string }>(
          "review:" + id,
        );
        if (review?.stage === "ready" && this.prOnly) return "pr";
        if (review?.stage === "blocked" && review.questions) return "waiting";
        return review?.stage ?? this.ctx.storage.kv.get<Stage>("result:" + job.id);
      };
      if (!job.token && !job.duplicate && !stage()) this.tasks.update(id, "working");
      let fallback: Stage = "failed";
      try {
        const sent = await this.current.run(id, async () =>
          this.incoming.run(job.images ?? [], async () =>
            meter.run(costs, async () => this.deliver(job, attempt)),
          ),
        );
        fallback = sent ? (job.text && attempt < 17 ? "done" : "failed") : "working";
        return sent;
      } finally {
        if (!job.duplicate || stage())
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
    if (!this.allowed.includes(job.sender)) return true;
    const key = "reply:" + job.id;
    let response = await this.ctx.storage.get<
      | {
          text: string;
          token?: string;
          subject?: string;
          media?: Media;
          waiting?: boolean;
          failed?: boolean;
        }
      | false
    >(key);
    if (response === false) return true;
    if ("notice" in job) {
      if (job.notice !== "outcome" && job.sender !== this.admin) return true;
      if (job.notice === "login") return true;
      response = { text: job.text, ...(job.media && { media: job.media }) };
    } else if (!response) {
      const result = await this.delivery.run(job.id, async () => this.processJob(job));
      if (result === "ignore") {
        this.clearPrompt(job.id);
        return true;
      }
      if (result === "pending" && attempt < 17) return false;
      response =
        result === "pending"
          ? await this.flow.timeout(job, this.ctx.storage.kv.get<string>("failure:" + job.id))
          : result;
      await this.ctx.storage.put(key, response);
      this.clearPrompt(job.id);
    }
    const token = response.token ?? job.token;
    const subject = (response.subject || job.subject || this.agent)
      .replaceAll(/[\r\n]/g, " ")
      .slice(0, 150);
    const files = await attachments(response.media, async (scope, id) =>
      this.env.DevServer.getByName(scope).file(id),
    );
    const title = "notice" in job ? subject : "Re: " + subject.replace(/^(Re: )+/i, "");
    const messageId = await this.tasks.send(
      job,
      title,
      response.text,
      files,
      token,
      Boolean(response.waiting || response.failed),
    );
    if (response.waiting && !job.text && "images" in job && job.images) {
      const key = "references:" + (this.current.getStore() ?? job.id);
      const { kv } = this.ctx.storage;
      kv.put(key, recentImages(kv.get<MailImage[]>(key) ?? [], job.images));
    }
    if (response.waiting)
      this.ctx.storage.kv.put("waiting:" + (this.current.getStore() ?? job.id), response.text);
    if (response.waiting || response.failed)
      this.ctx.storage.kv.put("result:" + job.id, response.waiting ? "waiting" : "failed");
    const id = this.current.getStore();
    if (id)
      this.history.record(id, {
        kind: "sent",
        text: lowercase(outgoing(response.text)),
        messageId,
      });
    await this.ctx.storage.put(key, false);
    return true;
  }
  async identity(req: Request) {
    return identity(req, this.env, this.ctx.storage);
  }
  #oauth?: OAuthDatabase;
  async oauthStore(write: boolean) {
    this.#oauth ??= new OAuthDatabase(this.ctx.storage.sql);
    return this.#oauth.open(write);
  }
  async mcp(account: Inbox, req: Request) {
    this.bind(account);
    return debugMcp(req, {
      agent: this.agent,
      cards: this.tasks.cards,
      history: this.history,
      trials: this.trials,
      trialScope: (id) => this.trialScope(id),
      capture: async (scope, id) => this.env.DevServer.getByName(scope).encoded(id),
    });
  }
  async web(account: Inbox, req: Request, viewer: Viewer | null) {
    const user = viewer?.email ?? null;
    this.bind(account);
    const { env } = this;
    const url = new URL(req.url);
    const admin = Boolean(this.admin && user === this.admin);
    if (url.pathname === "/traces/" + this.agent) {
      if (!viewer && req.method === "GET") return loginPage(false, this.agent);
      if (!viewer || !admin) return deny();
      const runs = this.trials;
      if (req.method === "POST")
        return this.replayKey
          ? runs.enqueue(req, async (job) => {
              await this.env.JOBS.send(job);
            })
          : deny();
      const file = url.searchParams.get("file");
      if (file) {
        const id = url.searchParams.get("trial") ?? "";
        const task = url.searchParams.get("task") ?? "";
        if (!/^[a-f0-9]{64}$/.test(task) || !runs.list(task).some((r) => r.id === id))
          return deny();
        if (file === "json") {
          url.searchParams.set("task", id);
          return runs.history.read(this.agent, url);
        }
        if (!captureId.safeParse(file).success) return deny();
        const data = await env.DevServer.getByName(this.trialScope(id)).file(file);
        return data
          ? new Response(data, {
              headers: {
                "Content-Type": contentType(file),
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
              },
            })
          : new Response(null, { status: 404 });
      }
      return debuggerPage(url, this.agent, viewer.names, this.tasks.cards(), this.history, {
        ...runs,
        enabled: Boolean(this.replayKey),
        local: this.local,
      });
    }
    if (url.pathname === "/sessions/" + this.agent)
      return admin && req.method === "GET" ? this.history.read(this.agent, url) : deny();
    if (url.pathname === "/avatar/" + this.agent) {
      if (
        !user ||
        !this.allowed.includes(user) ||
        req.method !== "POST" ||
        req.headers.get("Origin") !== env.ORIGIN
      )
        return deny();
      const value = await req.text();
      if (!validEmoji(value)) return deny();
      this.tasks.avatar(value);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/tasks/" + this.agent)
      return this.tasks.page(
        req,
        user ?? undefined,
        Boolean(user && this.allowed.includes(user)),
        viewer?.names,
      );
    if (this.prOnly) return deny();
    const renderReview = async (state: Parameters<typeof renderPage>[0]) =>
      renderPage(state, this.tasks.avatar() + " " + this.agent, this.agent);
    if (!["/", "/before", "/after", "/media"].includes(url.pathname)) return deny();
    if (!user) return req.method === "GET" ? loginPage(false, this.agent) : deny();
    if (!this.allowed.includes(user)) return deny();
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
        const choice = z.enum(["approve", "reject"]).safeParse(data.get("choice"));
        if (!choice.success) return deny();
        const head = data.get("head");
        if (head === r.head && r.stage !== "approve" && r.stage !== "reject")
          await this.flow.decide(id, user, head, choice.data);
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
          problem: blockedMessage(r),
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
        replyTo: replyAddress(address(this.profile, this.env), r.token),
        subject: r.subject,
        summary: r.escalation ? r.escalation.reason + " " + r.summary : r.summary,
        report: r.report,
        id,
        route: r.route,
        ...(r.media && { media: r.media.items }),
      });
    } catch {
      if (url.pathname !== "/") return new Response(null, { status: 503 });
      const outcome = await this.flow.reconcileDecision(id, user).catch(() => undefined);
      console.warn({
        agent: this.agent,
        task: id.slice(0, 16),
        method: req.method,
        status: outcome ?? "review_unavailable",
      });
      if (outcome)
        return renderReview(outcome === "approve" ? { merged: true } : { rejected: true });
      return renderReview({ error: true });
    }
  }
}
export { Adiunkt as Poppy };
const handler = {
  async email(mail, env) {
    const slug = name.safeParse(mail.to.toLowerCase().split(/[+@]/)[0]);
    if (!enabled(env) || mail.rawSize > 6 * 1024 * 1024 || !slug.success) {
      mail.setReject("Unavailable or oversized");
      return;
    }
    const account = await env.GITHUB.lookup(slug.data);
    if (!account?.active) {
      mail.setReject("Unknown mailbox");
      return;
    }
    const job = await receive(
      await new Response(mail.raw).arrayBuffer(),
      mail.from,
      mail.to,
      address(account, env),
      senders(account, env),
      account.policy === "pull-request"
        ? account.senders.filter((sender) => sender !== env.ADMIN_EMAIL)
        : [],
    );
    if (job) {
      const inbox = env.Inboxes.getByName(objectName(account));
      if ("files" in job) {
        const { files, ...message } = job;
        const images = await mailboxImages(env.SHOTS, account.name).store(files);
        await inbox.accept(account, { ...message, images });
      } else await inbox.accept(account, job);
    } else {
      event(account.name, "intake_rejected");
      mail.setReject("Message did not pass sender or authentication checks");
    }
  },
  async queue(batch, env) {
    if (!enabled(env)) throw new Error("Disabled");
    for (const m of batch.messages) {
      const account = await env.GITHUB.lookup(m.body.inbox);
      if (!account) throw new Error("Inbox not registered");
      if (!account.active) {
        m.retry({ delaySeconds: 900 });
        continue;
      }
      const inbox = env.Inboxes.getByName(objectName(account));
      if ("trial" in m.body) {
        await inbox.executeTrial(account, m.body);
        m.ack();
        continue;
      }
      if (await inbox.run(account, m.body, m.attempts)) m.ack();
      else m.retry({ delaySeconds: 30 });
    }
  },
  async fetch(req: Request, env, ctx) {
    const url = new URL(req.url);
    if (url.origin !== env.ORIGIN || !["GET", "POST"].includes(req.method)) return deny();
    const session = () =>
      central(env).identity(
        new Request(req.url, { headers: { cookie: req.headers.get("cookie") ?? "" } }),
      );
    const route = oauthRoute(url);
    if (route) {
      if (route === "protocol" && !enabled(env)) return deny();
      return oauth(req, ctx, {
        admin: env.ADMIN_EMAIL,
        store: async (write) => env.Inboxes.getByName("oauth").oauthStore(write),
        viewer: session,
        serve: async (agent, request) => {
          const account = await env.GITHUB.lookup(agent);
          if (!account?.active) return deny();
          return env.Inboxes.getByName(objectName(account)).mcp(account, request);
        },
      });
    }
    if (req.method === "POST") {
      const size = Number(req.headers.get("Content-Length"));
      if (
        (size < 1 && url.pathname !== "/logout") ||
        !Number.isSafeInteger(size) ||
        size > 65_536 ||
        req.headers.get("Origin") !== env.ORIGIN
      )
        return deny();
    }
    const authRoute =
      ["/logout", "/enroll", "/admin", "/settings"].includes(url.pathname) ||
      url.pathname.startsWith("/auth/");
    const identity = authRoute
      ? await central(env).identity(req)
      : req.headers.get("cookie")?.includes("__Host-adiunkt=")
        ? await session()
        : null;
    if (identity instanceof Response) return identity;
    if (url.pathname === "/" && !url.search && !identity) return loginPage(false);
    const slug =
      /^\/(?:sessions|traces|tasks|avatar)\/([^/]+)$/.exec(url.pathname)?.[1] ??
      url.searchParams.get("inbox") ??
      undefined;
    if (slug !== undefined && !name.safeParse(slug).success) return deny();
    if (url.pathname === "/" && !url.search && identity) {
      const target =
        identity.email === env.ADMIN_EMAIL
          ? "/admin"
          : identity.names[0]
            ? "/tasks/" + identity.names[0]
            : "/settings";
      return Response.redirect(env.ORIGIN + target, 303);
    }
    const account = await env.GITHUB.lookup(slug);
    if (!account?.active || !enabled(env)) return deny();
    return env.Inboxes.getByName(objectName(account)).web(account, req, identity);
  },
} satisfies ExportedHandler<Env, Message | TrialJob>;
export { handler as default };
