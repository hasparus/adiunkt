import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";

import type { Review } from "../src/verification.ts";

import { interpretReply, type Ticket } from "../src/decisions.ts";
import { Workflow } from "../src/workflow.ts";

const reportMail = z.object({ token: z.string() });
const job = { id: "first", sender: "irena@example.org", subject: "UNO", text: "Dodaj UNO" };
type Hooks = { inspect?: () => Promise<void> };
function setup() {
  const reviews = new Map<string, Review>(),
    tickets = new Map<string, Ticket>(),
    pending = new Map<string, { id: string; head: string }>();
  const published: string[] = [],
    closed: string[] = [],
    revisions: number[] = [];
  const hooks: Hooks = {};
  const state = {
    interpretations: 0,
    repairs: 0,
    waiting: false,
    exhausted: false,
    fulfilled: true,
    failOnce: false,
    verifications: 0,
  };
  const flow = new Workflow({
    origin: "https://example.org",
    storage: {
      review: async (id) => structuredClone(reviews.get(id)),
      ticket: async (token) => tickets.get(token),
      pending: async (id) => pending.get(id),
      async save(r, jobId) {
        reviews.set(r.id, structuredClone(r));
        if (jobId) pending.set(jobId, { id: r.id, head: r.head });
      },
      async issue(token, ticket) {
        tickets.set(token, ticket);
      },
    },
    git: {
      async snapshot(base = "main") {
        return { base, tree: "tree", paths: [] };
      },
      async propose(id, base, tree, changes, number) {
        assert.equal(id, job.id);
        assert.equal(number, revisions.length > 0 ? 42 : undefined);
        revisions.push(42);
        return { head: String(revisions.length), number: 42 };
      },
      async diff(from, to) {
        return from + ".." + to;
      },
      async publish(id, n, head) {
        if (state.failOnce) {
          state.failOnce = false;
          throw new Error("Retry");
        }
        published.push(head);
      },
      async close(id, n, head) {
        closed.push(head);
      },
    },
    async inspect() {
      await hooks.inspect?.();
      if (state.exhausted) return { status: "budget" };
      if (state.waiting) return { status: "pending" };
      if (state.repairs > 0) {
        state.repairs--;
        return { status: "repair", feedback: "overflow" };
      }
      return { status: "passed" };
    },
    async ask(input) {
      switch (input.mode) {
        case "interpret":
          state.interpretations++;
          if (input.text === "Tak") return { intent: "approve", conditions: [], request: "" };
          return input.text === "Nie"
            ? { intent: "reject", conditions: [], request: "" }
            : { intent: "conditional", conditions: ["70 zł"], request: "Zmień cenę" };
        case "permission":
          if (input.text === "Tak") return { permission: "approve" };
          return { permission: input.text === "Nie" ? "reject" : "conditional" };
        case "verify":
          state.verifications++;
          return { fulfilled: state.fulfilled };
        case "repair":
        case "task":
        case "question":
          return { message: "UNO", changes: [{ path: "src/uno", before: "80", after: "70" }] };
      }
      throw new Error("Unexpected prompt");
    },
  });
  async function revise() {
    assert.equal(await flow.handle(job), "pending");
    const report = reportMail.parse(await flow.handle(job));
    const reply = {
      ...job,
      id: "second",
      token: report.token,
      text: "Zatwierdzam, ale zmień cenę na 70 zł",
    };
    assert.equal(await flow.handle(reply), "pending");
    return reply;
  }
  return { flow, state, hooks, tickets, reviews, published, closed, revisions, revise };
}
test("two repairs stay on one PR and send one final report", async () => {
  const { flow, state, revisions } = setup();
  state.repairs = 2;
  for (let i = 0; i < 3; i++) assert.equal(await flow.handle(job), "pending");
  assert.deepEqual(revisions, [42, 42, 42]);
  const mail = await flow.handle(job);
  reportMail.parse(mail);
  await assert.rejects(flow.decide(job.id, job.sender, "1", "approve"));
});
test("conditional publication waits for verification and retries without another decision", async () => {
  const { flow, state, published, revise } = setup();
  const reply = await revise();
  state.waiting = true;
  assert.equal(await flow.handle(reply), "pending");
  assert.deepEqual(published, []);
  state.waiting = false;
  state.failOnce = true;
  await assert.rejects(flow.handle(reply));
  await flow.handle(reply);
  assert.deepEqual(published, ["2"]);
  assert.equal(state.verifications, 1);
});
test("a failed condition holds publication and a stale reply returns the current thread", async () => {
  const { flow, state, published, revise, closed } = setup();
  const reply = await revise();
  state.fulfilled = false;
  const mail = reportMail.parse(await flow.handle(reply));
  const stale = reportMail.parse(await flow.handle({ ...reply, id: "third", text: "Nie" }));
  assert.equal(stale.token, mail.token);
  assert.notEqual(stale.token, reply.token);
  assert.deepEqual([...published, ...closed], []);
});
test("rejection during testing stops conditional publication and closes the PR", async () => {
  const { flow, revise, closed, published } = setup();
  const reply = await revise();
  await flow.handle({ ...reply, id: "stop", text: "Nie" });
  assert.deepEqual(closed, ["2"]);
  assert.equal(await flow.handle(reply), "ignore");
  assert.deepEqual(published, []);
});
test("timeout stops testing and provides a reply address", async () => {
  const { flow } = setup();
  await flow.handle(job);
  const mail = await flow.timeout(job);
  assert.ok("token" in mail);
  assert.equal((await flow.get(job.id))?.stage, "blocked");
});
test("an expired email never regains authority after requesting a fresh report", async () => {
  const { flow, tickets, published, state } = setup();
  await flow.handle(job);
  const { token } = reportMail.parse(await flow.handle(job));
  const ticket = tickets.get(token);
  assert.ok(ticket);
  ticket.expires = 0;
  const old = { ...job, id: "expired", token, text: "Tak" };
  const current = reportMail.parse(await flow.handle(old));
  assert.notEqual(current.token, token);
  const fresh = tickets.get(current.token);
  assert.ok(fresh);
  fresh.expires -= 1000;
  const { expires } = fresh;
  assert.deepEqual(reportMail.parse(await flow.handle({ ...old, id: "replay" })), current);
  assert.equal(tickets.get(current.token)?.expires, expires);
  assert.equal(state.interpretations, 0);
  await flow.handle({ ...old, id: "valid", token: current.token });
  assert.deepEqual(published, ["1"]);
});
test("publication retries do not reinterpret a direct email approval", async () => {
  const { flow, state, published } = setup();
  await flow.handle(job);
  const { token } = reportMail.parse(await flow.handle(job));
  const approval = { ...job, id: "approve", token, text: "Tak" };
  state.failOnce = true;
  await assert.rejects(flow.handle(approval));
  await flow.handle(approval);
  assert.equal(state.interpretations, 1);
  assert.deepEqual(published, ["1"]);
});
test("a follow-up received during pending checks suspends the grant across retries", async () => {
  const { flow, state, hooks, revise, published } = setup();
  const reply = await revise();
  state.waiting = true;
  hooks.inspect = async () => {
    assert.equal(await flow.handle({ ...reply, id: "stop", text: "Nie" }), "pending");
  };
  assert.equal(await flow.handle(reply), "pending");
  delete hooks.inspect;
  state.waiting = false;
  reportMail.parse(await flow.handle(reply));
  assert.deepEqual(published, []);
});
test("a conditional grant expiring after a publish failure cannot be retried", async () => {
  const { flow, state, reviews, revise, published } = setup();
  const reply = await revise();
  state.failOnce = true;
  await assert.rejects(flow.handle(reply));
  const grant = reviews.get(job.id)?.grant;
  assert.ok(grant);
  grant.expires = 0;
  reportMail.parse(await flow.handle(reply));
  assert.deepEqual(published, []);
});
test("a refusal conflicting with a conditional interpretation cannot trigger edits", async () => {
  const intent = await interpretReply("UNO", "Nie", "", async ({ mode }) =>
    mode === "interpret"
      ? { intent: "conditional", conditions: ["70 zł"], request: "Zmień cenę" }
      : { permission: "reject" },
  );
  assert.equal(intent.kind, "clarify");
});

test("the browser limit holds a conditional approval without repairs or publication", async () => {
  const { flow, state, published, revisions, revise, reviews } = setup();
  const reply = await revise();
  state.exhausted = true;
  const result = await flow.handle(reply);
  assert.match(z.object({ text: z.string() }).parse(result).text, /limit testów/);
  assert.equal(reviews.get(job.id)?.stage, "blocked");
  await assert.rejects(flow.decide(job.id, job.sender, "2", "approve"));
  assert.deepEqual(published, []);
  assert.deepEqual(revisions, [42, 42]);
});
