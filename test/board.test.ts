import assert from "node:assert/strict";
import test from "node:test";

import type { Entry } from "../src/journal.ts";

import { board, type Card } from "../src/board.ts";
import { usage } from "../src/meter.ts";
import { receive, type Job } from "../src/project.ts";
import { debuggerPage } from "../src/replay/dashboard.tsx";
import { overview } from "../src/replay/inspect.ts";
import { database } from "./journal.ts";

const origin = "https://mail.example.org";
const url = origin + "/tasks/poppy";
const job = {
  id: "a".repeat(64),
  sender: "one@example.org",
  subject: "<script>alert(1)</script>",
  messageId: "<one@example.org>",
  text: "private body",
};
function fixture() {
  const data = new Map<string, unknown>();
  const kv: SyncKvStorage = {
    get: <T>(key: string) => structuredClone(data.get(key)) as T | undefined,
    list: <T>(options?: SyncKvListOptions) =>
      [...data].filter(([key]) => key.startsWith(options?.prefix ?? "")) as [string, T][],
    delete: (key) => data.delete(key),
    put: (key, val) => {
      data.set(key, structuredClone(val));
    },
  };
  const mails: EmailMessageBuilder[] = [];
  const entries: Entry[] = [];
  const queue: string[] = [];
  const jobs: Job[] = [];
  const env = {
    ORIGIN: origin,
    INBOX: "poppy@example.org",
    REPOSITORY: "owner/repo",
    senders: ["one@example.org", "two@example.org"],
    JOBS: {
      send: async (message: Job) => {
        jobs.push(message);
        queue.push(message.id);
      },
    },
    EMAIL: {
      send: async (mail: EmailMessageBuilder) => {
        mails.push(mail);
        return { messageId: "out-" + mails.length + "@example.org" };
      },
    },
  };
  const tasks = board("poppy", kv, env, (_, entry) => {
    entries.push(entry);
  });
  return { tasks, mails, entries, queue, jobs, env, kv };
}
function post(body: string, cookie = "", source = origin) {
  return new Request(url, {
    method: "POST",
    body,
    headers: {
      Origin: source,
      "Content-Length": String(body.length),
      cookie,
      ...(cookie && { "X-Board": "move" }),
    },
  });
}
test("a new thread gets one receipt and a private, sender-scoped board", async () => {
  const { tasks, mails, queue, env, kv } = fixture();
  await tasks.accept(job);
  await tasks.accept(job);
  const other = "b".repeat(64);
  await tasks.accept({
    ...job,
    id: other,
    subject: "Another sender",
    sender: "two@example.org",
  });
  await tasks.acknowledge(job);
  await tasks.acknowledge(job);
  assert.equal(mails.length, 1);
  assert.deepEqual(queue, [job.id, other]);
  const key = mails[0]?.text?.split("#")[1]?.slice(0, 48);
  assert.ok(key);
  const reply = await tasks.mail(job.sender, "<b>test</b> https://example.org/?id=123");
  for (const mail of [mails[0], reply]) {
    assert.ok(mail?.html?.includes('poppy · <a href="' + url + "#"));
    assert.ok(mail?.text?.includes("poppy · tablica zadań: " + url + "#"));
  }
  assert.ok(reply.html.includes('&lt;b&gt;test&lt;/b&gt; <a href="https://example.org/?id=123">'));
  assert.ok(!reply.html.includes(key));
  assert.equal((await tasks.page(post(key, "", "https://bad.example"))).status, 403);
  const access = await tasks.page(post(key));
  assert.equal(access.status, 204);
  const cookie = access.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  const req = new Request(url, { headers: { cookie } });
  tasks.update(job.id, "working");
  tasks.update(job.id, "working", undefined, {
    ms: 4300,
    usage: { ...usage(), calls: 1, nano: 1_000_000 },
  });
  assert.equal((await tasks.page(post("3," + other, cookie))).status, 403);
  assert.equal((await tasks.page(post("3," + job.id, cookie))).status, 204);
  const card = kv.get<Card>("board:" + job.id);
  assert.equal(card?.stage, "working");
  assert.equal(card?.attempts, 1);
  assert.equal(card?.lane, 3);
  tasks.update(job.id, "ready", 17);
  assert.equal(kv.get<Card>("board:" + job.id)?.lane, undefined);
  const html = await (await tasks.page(req)).text();
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /PR #17/);
  assert.match(html, /4 s pracy/);
  assert.match(html, /0.0010/);
  assert.doesNotMatch(html, /Another sender|private body/);
  env.senders = ["two@example.org"];
  assert.doesNotMatch(await (await tasks.page(req)).text(), /PR #17/);
});
test("queue failure permits retries and receipt failure does not duplicate work", async () => {
  const { tasks, env, entries, queue } = fixture();
  const send = env.JOBS.send;
  env.JOBS.send = async () => {
    throw new Error("offline");
  };
  await assert.rejects(tasks.accept(job));
  env.JOBS.send = send;
  const mail = env.EMAIL.send;
  env.EMAIL.send = async () => {
    throw new Error("offline");
  };
  await tasks.accept(job);
  await tasks.accept(job);
  assert.deepEqual(queue, [job.id]);
  await assert.rejects(tasks.acknowledge(job));
  assert.deepEqual(entries.at(-1), { kind: "receipt", sent: false });
  env.EMAIL.send = mail;
  await tasks.acknowledge(job);
  await tasks.acknowledge(job);
  assert.deepEqual(entries.at(-1), { kind: "receipt", sent: true, messageId: "out-1@example.org" });
});
test("session exports preserve ordering and isolate tasks without leaking access links", async () => {
  using db = database();
  const { history } = db;
  history.record(job.id, {
    kind: "received",
    text: job.text,
    subject: job.subject,
    message: job.id,
  });
  for (let i = 0; i < 100; i++)
    history.record(job.id, { kind: "sent", text: "answer #" + "a".repeat(48) });
  history.record("b".repeat(64), { kind: "sent", text: "another task" });
  const path = new URL(url + "?task=" + job.id);
  const first = await history.read("poppy", path).text();
  assert.match(first, /"next":100/);
  assert.doesNotMatch(first, /#[a-f0-9]{48}/);
  path.searchParams.set("after", "100");
  const last = await history.read("poppy", path).text();
  assert.match(last, /"seq":101/);
  assert.doesNotMatch(last, /another task/);
  history.record(job.id, {
    kind: "received",
    text: job.subject,
    subject: "follow-up",
    message: "next",
  });
  const { tasks } = fixture();
  await tasks.accept(job);
  const dashboard = await debuggerPage(path, "poppy", ["poppy"], tasks.cards(), history);
  const html = await dashboard.text();
  assert.match(html, /Download JSON 2/);
  assert.match(html, /&amp;after=100/);
  assert.match(html, /Message 2/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>|another task|#[a-f0-9]{48}/);
});
test("the debugger pages long timelines and links directly to the first error", async () => {
  using db = database();
  const { history } = db;
  history.record(job.id, { kind: "receipt", sent: true });
  history.record(job.id, {
    kind: "received",
    text: job.text,
    subject: job.subject,
    message: job.id,
  });
  for (let i = 0; i < 498; i++) history.record(job.id, { kind: "receipt", sent: true });
  history.record(job.id, { kind: "error", category: "late failure" });
  const { tasks } = fixture();
  await tasks.accept(job);
  const render = async (page: number) => {
    const params = new URLSearchParams({ task: job.id, message: "1", events: String(page) });
    return debuggerPage(
      new URL(origin + "/traces/poppy?" + params.toString()),
      "poppy",
      ["poppy"],
      tasks.cards(),
      history,
    );
  };
  const first = await (await render(1)).text();
  assert.match(first, /Download JSON 6/);
  assert.match(first, /events=6#event-501/);
  assert.match(first, /events=2#events/);
  assert.doesNotMatch(first, /late failure/);
  const last = await (await render(6)).text();
  assert.match(last, /late failure/);
  assert.match(last, /events=5#events/);
  assert.doesNotMatch(last, /id="event-500"/);
  assert.equal((await render(7)).status, 400);
});
test("journal export links and pages agree at UTF-8 byte boundaries", () => {
  using db = database();
  const { history } = db;
  const text = "ą".repeat(280_000);
  for (let i = 0; i < 3; i++) history.record(job.id, { kind: "sent", text });
  const message = history.message(job.id);
  assert.ok(message);
  assert.deepEqual(history.downloads(job.id), [0, 1, 2]);
  assert.equal(message.page(0).next, 1);
  assert.equal(message.page(1).next, 2);
  assert.equal(message.page(2).next, null);
});
test("task counts use the latest outcome and keep decisions separate from failures", async () => {
  const { tasks } = fixture();
  await tasks.accept(job);
  const [card] = tasks.cards();
  assert.ok(card);
  const stages: Card["stage"][] = [
    "done",
    "pr",
    "approve",
    "reject",
    "ready",
    "waiting",
    "blocked",
    "failed",
  ];
  const cards = stages.map((stage, i) => ({ ...card, id: String(i), stage, attempts: 3 }));
  const { counts, visible } = overview(cards, "failed");
  assert.deepEqual(counts, { complete: 3, failed: 1, blocked: 1, open: 2, rejected: 1 });
  assert.deepEqual(
    visible.map((item) => item.stage),
    ["failed"],
  );
});

test("an agent has one Unicode emoji on its board and outgoing mail", async () => {
  const { tasks, mails } = fixture();
  assert.throws(() => tasks.avatar("A\r\nTo: bad"));
  assert.throws(() => tasks.avatar("🌺🌺"));
  tasks.avatar("👩🏽‍💻");
  await tasks.accept(job);
  await tasks.acknowledge(job);
  assert.deepEqual(mails[0]?.from, { name: "👩🏽‍💻 poppy", email: "poppy@example.org" });
  const page = await (await tasks.page(new Request(url))).text();
  assert.match(page, /👩🏽‍💻 poppy/);
  assert.doesNotMatch(page, /id="identity"/);
  const admin = await (await tasks.page(new Request(url), job.sender, true)).text();
  assert.match(admin, /id="identity"/);
});

test("reply all threads guests into receipts and responses without private credentials", async () => {
  const { tasks, env, mails, jobs, kv } = fixture();
  const token = "a".repeat(48);
  const guest = "guest@example.org";
  const peer = "two@example.org";
  async function parse(sender: string, id: string, headers: string[]) {
    return receive(
      [
        "From: " + sender,
        "Authentication-Results: mx.cloudflare.net; dkim=pass; dmarc=pass",
        "Message-ID: <" + id + "@example.org>",
        ...headers,
        "",
        "Dodaj produkt",
      ].join("\r\n"),
      sender,
      env.INBOX,
      env.INBOX,
      env.senders,
    );
  }
  const group = await parse(job.sender, "new", [
    'To: "Someone, Else" <guest@example.org>, One <ONE@example.org>',
    "Cc: Poppy <poppy@example.org>, Team: two@example.org, GUEST@example.org;",
    "Bcc: hidden@example.org",
    "Reply-To: unrelated@example.org",
  ]);
  assert.ok(group);
  await tasks.accept(group);
  await tasks.acknowledge(group);
  await tasks.send(group, "Re: produkt", "Gotowe", [], token);
  assert.equal(mails.length, 2);
  for (const mail of mails) {
    assert.equal(mail.to, job.sender);
    assert.deepEqual(mail.cc, [guest, peer]);
    assert.equal(mail.headers?.["In-Reply-To"], group.messageId);
    assert.equal(mail.headers?.References, group.messageId);
    assert.equal(mail.replyTo, undefined);
    assert.equal(mail.bcc, undefined);
    assert.doesNotMatch(JSON.stringify(mail), /tasks\/|[a-f0-9]{48}/);
  }
  assert.equal(Array.from(kv.list({ prefix: "access:" })).length, 0);
  const headers = [
    "To: " + env.INBOX,
    "References: <new@example.org>",
    "In-Reply-To: <out-2@example.org>",
  ];
  assert.equal(await parse(guest, "guest", headers), null);
  const follow = await parse(peer, "peer", [...headers, "Cc: " + job.sender]);
  assert.ok(follow);
  await tasks.accept(follow);
  assert.equal(jobs.at(-1)?.token, undefined);
  assert.ok(jobs.at(-1)?.context?.includes("gotowe"));
  await tasks.send(follow, "Re: produkt", "Aktualizacja");
  assert.deepEqual(mails.at(-1)?.cc, [job.sender]);
  assert.equal(
    mails.at(-1)?.headers?.References,
    "<new@example.org> <out-2@example.org> <peer@example.org>",
  );
  const indirect = await parse(job.sender, "other", [
    "To: " + env.INBOX,
    "References: <out-2@example.org>",
    "In-Reply-To: <unknown@example.org>",
  ]);
  assert.ok(indirect);
  await tasks.accept(indirect);
  assert.equal(jobs.at(-1)?.token, undefined);
  const direct = await parse(job.sender, "private", headers);
  assert.ok(direct);
  await tasks.accept(direct);
  assert.equal(jobs.at(-1)?.token, token);
  await tasks.send(direct, "Re: produkt", "Prywatnie", [], token);
  assert.equal(mails.at(-1)?.cc, undefined);
  assert.equal(mails.at(-1)?.replyTo, "poppy+" + token + "@example.org");
  assert.ok(mails.at(-1)?.text?.includes(url + "#"));
  assert.equal(mails.length, 4);
});

test("thread history requires prior participation and grants no review authority", async () => {
  const { tasks, jobs, env } = fixture();
  const message = { ...job, cc: ["two@example.org"] };
  await tasks.accept(message);
  const reply = {
    ...job,
    id: "b".repeat(64),
    messageId: "<follow@example.org>",
    sender: "two@example.org",
    references: [job.messageId],
    parent: job.messageId,
  };
  await tasks.accept(reply);
  assert.ok(jobs.at(-1)?.context?.includes(job.text));
  assert.equal(jobs.at(-1)?.token, undefined);
  env.senders.push("three@example.org");
  await tasks.accept({ ...reply, id: "c".repeat(64), sender: "three@example.org" });
  assert.equal(jobs.at(-1)?.context, undefined);
});

test("the mail boundary discards internal notes in both message formats", async () => {
  for (const body of ["<think>private</think>", "test feedback: private", "harness: private"]) {
    const { tasks, mails } = fixture();
    await tasks.send(job, "Re: zadanie", body);
    assert.doesNotMatch(JSON.stringify(mails), /private|<think>|test feedback|harness/);
    assert.match(mails[0]?.text ?? "", /ponów/);
  }
});
