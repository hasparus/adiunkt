import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { board, type Card } from "../src/board.ts";
import { journal, type Entry } from "../src/journal.ts";
import { usage } from "../src/meter.ts";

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
  const env = {
    ORIGIN: origin,
    INBOX: "poppy@example.org",
    REPOSITORY: "owner/repo",
    SENDERS: "one@example.org,two@example.org",
    JOBS: {
      send: async ({ id }: { id: string }) => {
        queue.push(id);
      },
    },
    EMAIL: {
      send: async (mail: EmailMessageBuilder) => {
        mails.push(mail);
      },
    },
  };
  const tasks = board("poppy", kv, env, (_, entry) => {
    entries.push(entry);
  });
  return { tasks, mails, entries, queue, env, kv };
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
    threadReply: true,
  });
  assert.equal(mails.length, 1);
  assert.deepEqual(queue, [job.id, other]);
  const key = mails[0]?.text?.split("#")[1]?.slice(0, 48);
  assert.ok(key);
  const reply = await tasks.mail(job.sender, "<b>test</b> https://example.org/?id=123");
  for (const mail of [mails[0], reply]) {
    assert.ok(mail?.html?.includes('poppy · <a href="' + url + "#"));
    assert.ok(mail?.text?.includes("poppy · Twoje zadania: " + url + "#"));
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
  env.SENDERS = "two@example.org";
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
  env.EMAIL.send = async () => {
    throw new Error("offline");
  };
  await tasks.accept(job);
  await tasks.accept(job);
  assert.deepEqual(queue, [job.id]);
  assert.deepEqual(entries.at(-1), { kind: "receipt", sent: false });
});
test("session exports preserve ordering and isolate tasks without leaking access links", async () => {
  const db = new DatabaseSync(":memory:");
  const history = journal({
    exec: (query: string, ...params: string[]) => db.prepare(query).all(...params),
  } as unknown as SqlStorage);
  for (let i = 0; i < 101; i++)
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
  db.close();
});
test("an agent has one Unicode emoji on its board and outgoing mail", async () => {
  const { tasks, mails } = fixture();
  assert.throws(() => tasks.avatar("A\r\nTo: bad"));
  assert.throws(() => tasks.avatar("🌺🌺"));
  tasks.avatar("👩🏽‍💻");
  await tasks.accept(job);
  assert.deepEqual(mails[0]?.from, { name: "👩🏽‍💻 poppy", email: "poppy@example.org" });
  const page = await (await tasks.page(new Request(url))).text();
  assert.match(page, /👩🏽‍💻 poppy/);
  assert.doesNotMatch(page, /id="identity"/);
  const admin = await (await tasks.page(new Request(url), job.sender, true)).text();
  assert.match(admin, /id="identity"/);
});
