import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";

import type { Ticket } from "./decisions.ts";
import type { Review } from "./verification.ts";

import { Workflow } from "./workflow.ts";

const reportMail = z.object({ token: z.string() });
const job = { id: "first", sender: "irena@example.org", subject: "UNO", text: "Dodaj UNO" };
function setup() {
  const reviews = new Map<string, Review>(),
    tickets = new Map<string, Ticket>(),
    pending = new Map<string, { id: string; head: string }>();
  const published: string[] = [],
    closed: string[] = [],
    revisions: number[] = [];
  const state = { repairs: 0, waiting: false, fulfilled: true, failOnce: false, verifications: 0 };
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
          return input.text === "Nie"
            ? { intent: "reject", conditions: [], request: "" }
            : { intent: "conditional", conditions: ["70 zł"], request: "Zmień cenę" };
        case "permission":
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
  return { flow, state, published, closed, revisions, revise };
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
