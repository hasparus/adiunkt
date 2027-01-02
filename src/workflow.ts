import type { Notice } from "./admin.ts";
import type { Outcome } from "./checkpoint.ts";
import type { github } from "./github.ts";

import { random } from "./auth.ts";
import { askUser, outgoing, questions, retry } from "./conversation.ts";
import {
  interpretReply,
  type Interpret,
  validTicket,
  type Ticket,
  type Decision,
} from "./decisions.ts";
import { stopReason, type Stop } from "./inspection.ts";
import { mediaFor } from "./media.ts";
import { answer, type Job } from "./project.ts";
import { canReview, resume, decisionEffect, activeGrant, type Grant } from "./review-policy.ts";
import { authorized, type Review } from "./verification.ts";

type Pending = { id: string; head: string };
export type Service = {
  agent?: string;
  prOnly?: boolean;
  storage: {
    review: (id: string) => Promise<Review | undefined>;
    ticket: (token: string) => Promise<Ticket | undefined>;
    pending: (id: string) => Promise<Pending | undefined>;
    save: (review: Review, job?: string) => Promise<void>;
    issue: (token: string, ticket: Ticket) => Promise<void>;
  };
  git: Pick<
    ReturnType<typeof github>,
    "diff" | "snapshot" | "propose" | "publish" | "close" | "disposition"
  >;
  ask: Interpret;
  local?: boolean;
  inspect: (r: Review) => Promise<Outcome>;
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
    ? "Zmiany zatwierdzone. Aktualizacja strony może potrwać kilka minut."
    : "Odrzuciłam propozycję. Strona pozostaje bez zmian.";
export const browserLimitMessage =
  "Wyczerpałam limit testów w przeglądarce. Zmiany są zapisane, ale nie zostały opublikowane.";
const problems = {
  checks: "nie przeszły testy lub wdrożenie podglądu.",
  preview: "nie udało mi się sprawdzić wyglądu strony w podglądzie.",
  administrator:
    "do publikacji potrzebna jest decyzja administratora. nie ma jeszcze wyznaczonej osoby.",
  verification: "nie udało mi się potwierdzić, że zmiany spełniają prośbę.",
  timeout: "nie udało mi się dokończyć sprawdzania zmian w dostępnym czasie.",
};
export function blockedMessage(r: Review) {
  if (r.questions) return r.questions;
  if (r.browserLimit) return browserLimitMessage;
  const issue = r.issue ?? (r.checksFailed ? "checks" : "verification");
  return (
    "zmiany są zapisane w propozycji #" +
    r.number +
    ". strona pozostaje bez zmian.\n\n" +
    (r.previewStop ? stopReason[r.previewStop] : problems[issue]) +
    (issue === "administrator" || r.previewStop === "shared-limit" ? "" : "\n\n" + retry)
  );
}
const problem = "nie udało się zakończyć kontroli zmian przed upływem czasu.";
const maxAttempts = 5;
function requestText(job: Job) {
  if (job.images?.length) return { text: "Co mam sprawdzić na załączonym obrazie?", waiting: true };
  return { text: job.issue ?? "Prześlij proszę wiadomość tekstową do 12 000 znaków." };
}

export class Workflow {
  constructor(services: Service) {
    this.s = services;
  }
  private readonly s: Service;
  private readonly interrupted = new Set<string>();
  private readonly busy = new Set<string>();
  private link(id: string) {
    return this.s.origin + "/?id=" + id + (this.s.agent ? "&inbox=" + this.s.agent : "");
  }
  async get(id: string) {
    return this.s.storage.review(id);
  }
  private async save(r: Review) {
    await this.s.storage.save(r);
  }
  canReview(r: Review, user: string) {
    return !this.s.prOnly && canReview(r, user, this.s.admin);
  }
  async reconcileDecision(id: string, user: string) {
    const current = await this.get(id);
    if (!current || !this.canReview(current, user)) return;
    if (current.stage === "approve" || current.stage === "reject") return current.stage;
    if (current.stage !== "ready") return;
    const stage = await this.s.git.disposition(id, current.number, current.head);
    if (stage === "open") return;
    const latest = await this.get(id);
    if (
      !latest ||
      latest.head !== current.head ||
      latest.number !== current.number ||
      latest.stage !== "ready" ||
      !this.canReview(latest, user)
    )
      return;
    if (!this.busy.has(id) && !latest.escalation) await this.save({ ...latest, stage });
    return stage;
  }
  private async commit(r: Review, choice: Decision) {
    if (!this.canReview(r, r.sender)) throw new Error("Review unavailable");
    const effect = decisionEffect(r.stage, choice);
    if (effect === "deny") throw new Error("Review unavailable");
    if (effect === "done") return status(choice);
    await this.s.git[effect](r.id, r.number, r.head);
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
    const scope = this.s.agent ? this.s.agent + ":" + job.id : job.id;
    const output = await this.s.ask(
      {
        mode,
        subject: job.subject,
        text: request,
        previous: current
          ? [current.request, current.summary, current.context, current.blocker, current.questions]
              .filter(Boolean)
              .join("\n")
          : job.context,
        base: snapshot.base,
        paths: snapshot.paths,
      },
      scope,
    );
    const clarification = askUser.safeParse(output);
    if (clarification.success) {
      const text = questions(clarification.data.ask_user);
      if (!current) return { text, waiting: true };
      const context = [current.context, mode === "repair" ? current.request : request]
        .filter(Boolean)
        .join("\n")
        .slice(-16_000);
      return this.block({ ...current, context, questions: text, token: random() });
    }
    const plan = answer.parse(output);
    const evidence = this.s.local ? { media: mediaFor(scope, plan.attachments) } : {};
    if (mode === "question" || plan.changes.length === 0) {
      if (current && mode !== "question" && evidence.media?.items.length) {
        if (snapshot.base !== current.head) throw new Error("PR changed");
        const updated = { ...current, media: evidence.media };
        if (mode === "repair") {
          await this.save({ ...updated, attempt: current.attempt + 1 });
          return "pending" as const;
        }
        return this.recheck(updated, job.id);
      }
      if (current && mode !== "repair")
        await this.save({ ...current, context: (request + "\n" + plan.message).slice(0, 6000) });
      return { text: plan.message, ...evidence };
    }
    const id = current?.id ?? job.task ?? job.id;
    const pr = await this.s.git.propose(
      id,
      snapshot.base,
      snapshot.tree,
      plan.changes,
      current?.number,
      plan.pullRequest,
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
          : [
              current?.request,
              current?.context,
              current?.questions,
              job.task ? job.context : undefined,
              request,
            ]
              .filter(Boolean)
              .join("\n")
              .slice(-16_000),
      summary: outgoing(plan.message, "przygotowałam propozycję zmian."),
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
    if (r.stage === "ready") return this.report(r, "aktualna propozycja:\n\n");
    if (r.stage === "blocked") {
      return this.report(r, blockedMessage(r), true);
    }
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
    if (!job.text) return requestText(job);
    if (r.stage === "blocked" && r.questions) {
      return this.plan(job, { mode: "task", current: r, request: job.text });
    }
    const intent = await interpretReply(
      job.subject,
      job.text,
      [r.subject, r.summary, r.context, r.blocker].filter(Boolean).join("\n"),
      this.s.ask,
    );
    if (job.htmlOnly && intent.kind === "decide")
      return {
        text: "Potwierdź decyzję w zwykłym tekście lub na stronie propozycji: " + this.link(id),
      };
    if (r.stage === "blocked" && intent.kind === "revise") {
      const result = await this.plan(job, {
        mode: "task",
        current: r,
        request: intent.request || job.text,
      });
      if (result === "pending" || "token" in result) return result;
      return this.recheck(r, job.id);
    }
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
        if (!job.htmlOnly && intent.authorized && r.stage === "ready")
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
    const blocked: Review = { ...r, stage: "blocked" };
    delete blocked.grant;
    await this.save(blocked);
    return this.stale(blocked);
  }
  async timeout(job: Job, reason?: string, stop?: Stop) {
    const pending = await this.s.storage.pending(job.id);
    if (pending && !this.busy.has(pending.id)) {
      this.busy.add(pending.id);
      try {
        const r = await this.get(pending.id);
        if (r?.sender !== job.sender) return { text: problem };
        if (r.head === pending.head && r.stage === "testing")
          return await this.block({
            ...r,
            ...(stop && { previewStop: stop }),
            issue: r.issue ?? "timeout",
          });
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
    return {
      text:
        (stop ? stopReason[stop] : (reason ?? problem)) +
        (stop === "shared-limit" ? "" : "\n\n" + retry),
      failed: true,
    };
  }
  private async handoff(r: Review) {
    const { escalation } = r;
    if (!escalation || !this.canReview(r, this.s.admin) || r.stage !== "ready")
      return "ignore" as const;
    const mail = await this.report(r, "");
    if (!mail.token) throw new Error("Missing review ticket");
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
        const blocker =
          (check.reason ?? check.feedback).trim().slice(0, 500) ||
          "podgląd nie potwierdził oczekiwanego efektu.";
        r.blocker = blocker;
        r.issue = check.checksFailed ? "checks" : check.preview ? "preview" : "verification";
        await this.save(r);
        if (r.attempt < maxAttempts) {
          const next = await this.plan(job, {
            current: r,
            mode: "repair",
            request: r.request + "\nTest feedback: " + check.feedback,
            grant: r.grant,
          });
          if (next === "pending" || "token" in next || "waiting" in next) return next;
          await this.save({ ...r, attempt: r.attempt + 1, blocker });
          return "pending" as const;
        }
        return this.block(r);
      }
      r = { ...r, stage: "ready" };
      if (this.s.prOnly) {
        if ("noChecks" in check && check.noChecks)
          r.summary += "\n\ngithub nie zgłosił automatycznych kontroli.";
        await this.save(r);
        return this.report(r, "");
      }
      if (check.reason && r.sender !== this.s.admin) {
        if (!this.s.admin)
          return this.block({
            ...r,
            issue: "administrator",
          });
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
      !activeGrant(r.grant, r.head, Date.now(), this.interrupted.has(r.id))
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
    if (this.s.prOnly) {
      if (blocked)
        return { text: intro.trim(), waiting: Boolean(r.questions), failed: !r.questions };
      return {
        text:
          r.summary +
          "\n\npropozycja do sprawdzenia na githubie:\nhttps://github.com/" +
          this.s.repository +
          "/pull/" +
          r.number,
        ...(r.media && { media: r.media }),
      };
    }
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
        text: intro.trim(),
        waiting: Boolean(r.questions),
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
  private async recheck(r: Review, message: string) {
    const again: Review = { ...r, stage: "testing", attempt: 1, token: random() };
    delete again.previewStop;
    delete again.browserLimit;
    delete again.blocker;
    delete again.issue;
    delete again.questions;
    delete again.checksFailed;
    delete again.grant;
    await this.s.storage.save(again, message);
    return "pending" as const;
  }
  private async followUp(job: Job, current: Review) {
    if (current.escalation?.requester === job.sender) return { text: waiting };
    if (current.sender !== job.sender) return "ignore" as const;
    if (job.duplicate) {
      const state = await this.s.git.disposition(current.id, current.number, current.head);
      if (state !== "open") {
        await this.save({ ...current, stage: state });
        return {
          text:
            state === "approve"
              ? "zmiany są już połączone z główną gałęzią."
              : "propozycja została zamknięta bez publikacji.",
        };
      }
      if (current.stage === "blocked" && !current.questions) return this.recheck(current, job.id);
      if (current.stage === "testing" || current.stage === "publishing")
        return { text: "wciąż sprawdzam tę propozycję. dam znać w pierwotnym wątku." };
    }
    if (this.s.prOnly && current.stage === "blocked" && !job.duplicate && job.text)
      return this.plan(job, { mode: "task", current, request: job.text });
    return this.stale(current);
  }
  async handle(job: Job) {
    const { storage } = this.s;
    const pending = await storage.pending(job.id);
    const ticket = job.token ? await storage.ticket(job.token) : undefined;
    if (job.token && (this.s.prOnly || ticket?.sender !== job.sender)) return "ignore" as const;
    const id = pending?.id ?? ticket?.id ?? job.task ?? job.id;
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
        if (!r) return "ignore" as const;
        const action = resume(r, pending.head, job.sender, this.s.admin);
        if (action === "ignore") return "ignore" as const;
        if (action === "handoff") return await this.handoff(r);
        return await this.finish(job, r);
      }
      if (ticket) return await this.reply(job, id, ticket);
      if (job.task) {
        const current = await this.get(id);
        if (current) return await this.followUp(job, current);
        if (job.duplicate)
          return { text: "pracuję już nad tym zadaniem. dam znać w pierwotnym wątku." };
      }
      if (!job.text) return requestText(job);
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
