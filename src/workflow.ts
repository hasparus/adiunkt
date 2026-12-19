import type { Notice } from "./admin.ts";
import type { github } from "./github.ts";

import { random } from "./auth.ts";
import {
  interpretReply,
  validTicket,
  type Interpret,
  type Ticket,
  type Decision,
} from "./decisions.ts";
import { mediaFor } from "./media.ts";
import { answer, type Job } from "./poppy.ts";
import { authorized, inspectReview, type Grant, type Review } from "./verification.ts";

type Pending = { id: string; head: string };
type Service = {
  storage: {
    review: (id: string) => Promise<Review | undefined>;
    ticket: (token: string) => Promise<Ticket | undefined>;
    pending: (id: string) => Promise<Pending | undefined>;
    save: (review: Review, job?: string) => Promise<void>;
    issue: (token: string, ticket: Ticket) => Promise<void>;
  };
  git: Pick<ReturnType<typeof github>, "diff" | "snapshot" | "propose" | "publish" | "close">;
  ask: Interpret;
  local?: boolean;
  inspect: (r: Review) => ReturnType<typeof inspectReview>;
  origin: string;
  repository: string;
  admin: string;
  notify: (notice: Notice) => Promise<void>;
};
type Work = {
  mode: "task" | "repair" | "question";
  request: string;
  current?: Review;
  grant?: Grant | undefined;
};

const waiting = "Propozycja czeka na decyzję administratora. Dam znać, gdy zapadnie decyzja.";
const week = 604_800_000;
const status = (decision: Decision) =>
  decision === "approve"
    ? "Zmiany zatwierdzone. Aktualizacja iramako.pl może potrwać kilka minut."
    : "Odrzuciłam propozycję. Strona pozostaje bez zmian.";
export const browserLimitMessage =
  "Wyczerpałam limit testów w przeglądarce. Zmiany są zapisane, ale nie zostały opublikowane.";
const problem = "Nie udało mi się potwierdzić poprawności zmian. Nie zostały opublikowane.";
export class Workflow {
  constructor(services: Service) {
    this.s = services;
  }
  private readonly s: Service;
  private readonly interrupted = new Set<string>();
  private readonly busy = new Set<string>();
  private link(id: string) {
    return this.s.origin + "/?id=" + id;
  }
  async get(id: string) {
    return this.s.storage.review(id);
  }
  private async save(r: Review) {
    await this.s.storage.save(r);
  }
  canReview(r: Review, user: string) {
    return r.sender === user && (!r.escalation || user === this.s.admin);
  }
  private async commit(r: Review, choice: Decision) {
    if (!this.canReview(r, r.sender)) throw new Error("Review unavailable");
    if (r.stage === choice) return status(choice);
    if (choice === "approve") {
      if (r.stage !== "ready" && r.stage !== "publishing") throw new Error("Review unavailable");
      await this.s.git.publish(r.id, r.number, r.head);
    } else {
      if (!["ready", "testing", "blocked"].includes(r.stage)) throw new Error("Review unavailable");
      await this.s.git.close(r.id, r.number, r.head);
    }
    if (r.escalation)
      await this.s.notify({
        notice: "outcome",
        id: "outcome:" + r.id,
        sender: r.escalation.requester,
        subject: r.subject,
        text: status(choice),
      });
    await this.save({ ...r, stage: choice });
    return status(choice);
  }
  async decide(id: string, user: string, head: string, choice: Decision) {
    if (this.busy.has(id)) throw new Error("In progress");
    this.busy.add(id);
    try {
      const r = await this.get(id);
      if (!r || !this.canReview(r, user) || r.head !== head) throw new Error("Stale");
      return await this.commit(r, choice);
    } finally {
      this.busy.delete(id);
      this.interrupted.delete(id);
    }
  }
  private async plan(job: Job, work: Work) {
    const { current, request, mode, grant } = work;
    const snapshot = await this.s.git.snapshot(current?.head);
    const plan = answer.parse(
      await this.s.ask(
        {
          mode,
          subject: job.subject,
          text: request,
          previous: current?.summary,
          base: snapshot.base,
          paths: snapshot.paths,
        },
        job.id,
      ),
    );
    const evidence = this.s.local ? { media: mediaFor(job.id, plan.attachments) } : {};
    if (mode === "question" || plan.changes.length === 0) {
      if (current && mode !== "repair")
        await this.save({ ...current, context: (request + "\n" + plan.message).slice(0, 6000) });
      return { text: plan.message, ...evidence };
    }
    const id = current?.id ?? job.id;
    const pr = await this.s.git.propose(
      id,
      snapshot.base,
      snapshot.tree,
      plan.changes,
      current?.number,
    );
    const r: Review = {
      ...pr,
      ...evidence,
      id,
      base: current?.base ?? snapshot.base,
      token: random(),
      sender: job.sender,
      subject: current?.subject ?? job.subject,
      request:
        mode === "repair" && current
          ? current.request
          : [current?.request, request].filter(Boolean).join("\n").slice(-16_000),
      summary: plan.message,
      report: plan.report ?? "",
      route: plan.route ?? current?.route ?? "/",
      focus: plan.focus ?? "",
      stage: "testing",
      attempt: mode === "repair" && current ? current.attempt + 1 : 1,
    };
    if (current?.escalation) r.escalation = current.escalation;
    if (grant) r.grant = grant;
    if (current)
      r.source = current.stage === "testing" ? (current.source ?? current.token) : current.token;
    await this.s.storage.save(r, job.id);
    return "pending" as const;
  }
  private async stale(r: Review) {
    if (r.stage === "ready")
      return this.report(r, "To wcześniejsza wiadomość. Aktualna propozycja:\n\n");
    if (r.stage === "blocked")
      return this.report(
        r,
        r.browserLimit
          ? browserLimitMessage
          : r.checksFailed
            ? "Nie powiodły się testy lub wdrożenie podglądu. Niczego nie opublikowałam."
            : problem,
        true,
      );
    return { text: "Sprawdź stan zmian: " + this.link(r.id) };
  }
  private async reply(job: Job, id: string, ticket: Ticket) {
    const r = await this.get(id);
    if (!r) return "ignore" as const;
    if (r.escalation?.requester === job.sender)
      return { text: r.stage === "approve" || r.stage === "reject" ? status(r.stage) : waiting };
    if (!this.canReview(r, job.sender)) return "ignore" as const;
    if (r.stage === "approve" || r.stage === "reject") return { text: status(r.stage) };
    if (r.stage === "publishing") {
      if (!r.grant || job.token !== r.source || ticket.expires <= Date.now())
        return "pending" as const;
      r.stage = "ready";
      delete r.grant;
      await this.save(r);
    }
    const editing = r.stage === "testing" && job.token === r.source && ticket.expires > Date.now();
    if (!editing && (job.token !== r.token || !validTicket(ticket, job.sender, r.head, Date.now())))
      return this.stale(r);
    if (editing && r.grant) {
      delete r.grant;
      await this.save(r);
    }
    if (!job.text) return { text: "Prześlij proszę odpowiedź w zwykłym tekście bez załączników." };
    const intent = await interpretReply(
      job.subject,
      job.text,
      [r.subject, r.summary, r.context].filter(Boolean).join("\n"),
      this.s.ask,
    );
    if (r.stage !== "ready" && intent.kind === "decide" && intent.choice === "approve")
      return { text: "Publikacja wstrzymana. Sprawdź stan zmian: " + this.link(id) };
    switch (intent.kind) {
      case "decide":
        if (ticket.expires <= Date.now()) return this.stale(r);
        if (intent.choice === "approve") {
          delete r.grant;
          r.stage = "publishing";
          await this.s.storage.save(r, job.id);
        }
        return { text: await this.commit(r, intent.choice) };
      case "clarify": {
        const text = intent.question || "Co mam zrobić przed publikacją?";
        await this.save({ ...r, context: (job.text + "\n" + text).slice(0, 6000) });
        return { text };
      }
      case "question":
        return this.plan(job, {
          mode: "question",
          current: r,
          request: intent.request || job.text,
        });
      case "revise": {
        const work: Work = { mode: "task", current: r, request: intent.request };
        if (intent.authorized && r.stage === "ready")
          work.grant = {
            from: r.head,
            expires: ticket.expires,
            message: job.text,
            conditions: intent.request,
          };
        return this.plan(job, work);
      }
      default:
        throw new Error("Unsupported intent");
    }
  }
  private async block(r: Review) {
    const blocked = { ...r, stage: "blocked" } as const;
    await this.save(blocked);
    return this.stale(blocked);
  }
  async timeout(job: Job) {
    const pending = await this.s.storage.pending(job.id);
    if (pending && !this.busy.has(pending.id)) {
      this.busy.add(pending.id);
      try {
        const r = await this.get(pending.id);
        if (r?.sender !== job.sender) return { text: problem };
        if (r.head === pending.head && r.stage === "testing") return await this.block(r);
        if (r.head === pending.head && r.stage === "publishing") {
          await this.save({ ...r, stage: "blocked" });
          return {
            text: "Nie udało mi się potwierdzić publikacji. Sprawdź stronę przed ponowną próbą.",
          };
        }
      } finally {
        this.busy.delete(pending.id);
        this.interrupted.delete(pending.id);
      }
    }
    return { text: "Nie udało mi się potwierdzić wyniku. Sprawdź stan zmian przed ponowną próbą." };
  }
  private async handoff(r: Review) {
    const { escalation } = r;
    if (!escalation || !this.canReview(r, this.s.admin) || r.stage !== "ready")
      return "ignore" as const;
    const mail = await this.report(r, "");
    await this.s.notify({
      notice: "review",
      id: "review:" + mail.token,
      sender: this.s.admin,
      subject: "Do decyzji · " + r.subject,
      text:
        mail.text + "\n\nhttps://github.com/" + this.s.repository + "/pull/" + r.number + "/files",
      token: mail.token,
      ...(r.media && { media: r.media }),
    });
    return { text: escalation.reason + " " + waiting };
  }
  private async finish(job: Job, r: Review) {
    const { git, inspect, ask } = this.s;
    if (r.stage === "testing") {
      const check = await inspect(r);
      if (check.status === "pending") return "pending" as const;
      if (check.status === "budget") return this.block({ ...r, browserLimit: true });
      if (check.status === "repair") {
        if (r.attempt < 3) {
          const next = await this.plan(job, {
            current: r,
            mode: "repair",
            request: r.request + "\nTest feedback: " + check.feedback,
            grant: r.grant,
          });
          if (next === "pending") return next;
        }
        return this.block("checksFailed" in check ? { ...r, checksFailed: true } : r);
      }
      r = { ...r, stage: "ready" };
      if (check.reason && r.sender !== this.s.admin) {
        if (!this.s.admin) return this.block(r);
        r.escalation = { requester: r.sender, reason: check.reason };
        if (r.grant) r.summary += "\n\nWarunki publikacji do sprawdzenia: " + r.grant.conditions;
        r.sender = this.s.admin;
        r.token = random();
        delete r.source;
        delete r.grant;
        await this.save(r);
        return this.handoff(r);
      }
      if (!this.interrupted.has(r.id) && (await authorized(r, git, ask).catch(() => false)))
        r.stage = "publishing";
      await this.save(r);
    }
    if (
      r.stage === "publishing" &&
      r.grant &&
      (r.grant.expires <= Date.now() || this.interrupted.has(r.id))
    ) {
      r.stage = "ready";
      await this.save(r);
    }
    if (r.stage === "reject") return "ignore" as const;
    if (r.stage === "blocked") return this.block(r);
    if (r.stage === "approve" || r.stage === "publishing")
      return { text: r.summary + "\n\n" + (await this.commit(r, "approve")), subject: r.subject };
    return this.report(
      r,
      r.grant ? "Nie udało mi się potwierdzić wszystkich warunków publikacji.\n\n" : "",
    );
  }
  private async report(r: Review, intro: string, blocked = false) {
    const { storage } = this.s;
    const ticket = await storage.ticket(r.token);
    if (!ticket || !validTicket(ticket, r.sender, r.head, Date.now())) {
      if (ticket) {
        r.token = random();
        await this.save(r);
      }
      await storage.issue(r.token, {
        id: r.id,
        sender: r.sender,
        head: r.head,
        expires: Date.now() + week,
      });
    }
    if (blocked)
      return {
        subject: r.subject,
        token: r.token,
        text:
          intro.trim() +
          "\n\nZmiany: https://github.com/" +
          this.s.repository +
          "/pull/" +
          r.number,
      };
    return {
      subject: r.subject,
      ...(r.media && { media: r.media }),
      token: r.token,
      text:
        intro +
        (r.escalation ? r.escalation.reason + "\n\n" : "") +
        r.summary +
        "\n\nZobacz propozycję: " +
        this.link(r.id) +
        "\n\nMożesz też odpowiedzieć na tę wiadomość. Napisz, czy opublikować zmiany lub co poprawić.",
    };
  }
  async handle(job: Job) {
    const { storage } = this.s;
    const pending = await storage.pending(job.id);
    const ticket = job.token ? await storage.ticket(job.token) : undefined;
    if (job.token && ticket?.sender !== job.sender) return "ignore" as const;
    const id = pending?.id ?? ticket?.id ?? job.id;
    if (this.busy.has(id)) {
      if (ticket && !pending && ticket.expires > Date.now()) {
        const r = await this.get(id);
        if (r && (job.token === r.source || job.token === r.token) && this.busy.has(id))
          this.interrupted.add(id);
      }
      return "pending" as const;
    }
    this.busy.add(id);
    try {
      if (pending) {
        const r = await this.get(id);
        if (!r || r.head !== pending.head) return "ignore" as const;
        if (r.escalation?.requester === job.sender) return await this.handoff(r);
        if (!this.canReview(r, job.sender)) return "ignore" as const;
        return await this.finish(job, r);
      }
      if (ticket) return await this.reply(job, id, ticket);
      if (!job.text)
        return { text: "Prześlij proszę wiadomość tekstową do 12 000 znaków, bez załączników." };
      return await this.plan(job, { mode: "task", request: job.text });
    } finally {
      try {
        if (this.interrupted.has(id)) {
          const r = await this.get(id);
          if (r?.grant && (r.stage === "testing" || r.stage === "publishing")) {
            if (r.stage === "publishing") r.stage = "ready";
            delete r.grant;
            await this.save(r);
          }
        }
      } finally {
        this.busy.delete(id);
        this.interrupted.delete(id);
      }
    }
  }
}
