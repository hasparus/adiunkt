import { Effect } from "effect";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { Entry } from "../src/journal.ts";

import { snapshot } from "../src/checkpoint.ts";
import { budget } from "../src/deepseek.ts";
import { usage } from "../src/meter.ts";
import { inspection } from "../src/preview.ts";
import { allowance, live } from "../src/replay/live.ts";
import { recorded, run } from "../src/replay/runner.ts";
import { fixture as synthetic } from "../src/replay/synthetic.ts";
import { trace, page, thread } from "../src/replay/trace.ts";
import { capped } from "../src/replay/trials.ts";
import { virtual } from "../src/replay/virtual.ts";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const head = "c".repeat(40);
const base = "a".repeat(40);
const received = {
  kind: "received",
  subject: "udostępnianie",
  text: "dodaj przycisk udostępniania",
};
const review = {
  base,
  head,
  subject: received.subject,
  number: 23,
  summary: "dodałam przycisk.",
  request: received.text,
  report: "",
  route: "/",
  focus: "",
  attempt: 1,
};
const first = {
  kind: "checkpoint",
  version: 1,
  repository: "owner/site",
  local: true,
  prOnly: false,
  review,
};
const feedback = "przed ponowną oceną uruchom harness. sprawdź Astro.site";
const repair = {
  kind: "verification",
  head,
  attempt: 1,
  result: { status: "repair", preview: true, feedback },
};
const attachments = [
  { id: "1.jpg", label: "telefon" },
  { id: "2.jpg", label: "komputer" },
];
const task = "a".repeat(64);
const plan = (input: Record<string, string>, reply: Record<string, string | boolean | object>) => ({
  kind: "turn",
  input: JSON.stringify(input),
  answer: JSON.stringify(reply),
});
const entry = plan(
  { mode: "task", text: received.text, base },
  {
    message: review.summary,
    changes: [{ path: "src/share.ts", before: null, after: "export {}" }],
    pullRequest: {
      branch: "add-sharing",
      title: "Add sharing",
      description: "Share product links",
      testPlan: "Open the share sheet",
    },
  },
);
function fixture(events: object[]) {
  return trace([
    page.parse({
      agent: "flower",
      version: 1,
      next: null,
      events: events.map((event, i) => ({ seq: i + 1, task, event })),
    }),
  ]);
}
async function playback(t: ReturnType<typeof trace>, from?: number) {
  return Effect.runPromise(run(t, from).pipe(Effect.provide(recorded(t, from))));
}

test("replay and a checkpoint retain screenshot-only repairs on one PR", async () => {
  const events = [
    received,
    entry,
    first,
    repair,
    plan(
      { mode: "repair", base: head, text: received.text + "\nTest feedback: " + feedback },
      { message: "gotowe", changes: [], attachments },
    ),
    {
      ...first,
      review: { ...review, attempt: 2, media: { scope: "flower:" + task, items: attachments } },
    },
    { kind: "verification", head, attempt: 2, result: { status: "passed" } },
  ];
  const t = fixture(events);
  const before = structuredClone(t);
  for (const from of [undefined, 3, 6]) {
    const result = await playback(t, from);
    assert.equal(result.pr, 23);
    assert.equal(result.unused, 0);
    assert.equal(result.stage, "ready");
    assert.deepEqual(result.attachments, attachments);
    assert.match(result.email, /dodałam przycisk/);
    assert.doesNotMatch(result.email, /harness|Astro/i);
  }
  assert.deepEqual(t, before);
  const message = thread([
    {
      agent: "flower",
      version: 1,
      next: null,
      events: events.map((event, i) => ({ seq: i + 1, task, event })),
    },
  ])[0];
  assert.ok(message);
  const example = synthetic(message);
  assert.doesNotMatch(
    JSON.stringify(example),
    /udostępniania|harness|Astro|telefon|flower|owner|gotowe/,
  );
  for (const start of [undefined, 3, 6]) {
    const replay = await playback(trace([example]), start);
    assert.equal(replay.stage, "ready");
    assert.equal(replay.unused, 0);
    assert.deepEqual(
      replay.attachments.map((item) => item.id),
      ["1.jpg", "2.jpg"],
    );
  }
});

test("checkpoint removes authority and replay never mails the auditor's notes", async () => {
  const saved = snapshot({
    ...review,
    attempt: 5,
    stage: "testing",
    token: "private",
    source: "private",
    sender: "private",
    id: task,
    grant: { from: base, message: "private", conditions: "private", expires: Date.now() + 10_000 },
  });
  assert.doesNotMatch(JSON.stringify(saved), /private/);
  const t = fixture([received, { ...first, review: saved }, { ...repair, attempt: 5 }]);
  const result = await playback(t, 2);
  assert.equal(result.stage, "blocked");
  assert.match(result.email, /#23.*strona pozostaje bez zmian/);
  assert.match(result.email, /podglądzie/);
  assert.doesNotMatch(result.email, /harness|astro|uruchom|sprawdź/);
});

test("unknown checkpoints, missing calls or mismatched revisions stop offline", async () => {
  await assert.rejects(playback(fixture([received, first]), 2), /exhausted/);
  await assert.rejects(playback(fixture([received, first]), 1), /checkpoint/);
  await assert.rejects(
    playback(fixture([received, first, { ...repair, head: base }]), 2),
    /mismatch/,
  );
  await assert.rejects(
    playback(fixture([received, entry, first, { ...repair, attempt: 2 }])),
    /mismatch/,
  );
});

test("a legacy task reconstructs its first review from a pinned repair", async () => {
  const t = fixture([
    received,
    entry,
    { kind: "stage", stage: "testing", pr: 23, elapsed: 100, usage: usage() },
    plan({ mode: "audit" }, { pass: false, feedback, impact: "routine" }),
    plan(
      { mode: "repair", base: head, text: received.text + "\nTest feedback: " + feedback },
      { message: "ok", changes: [], attachments },
    ),
    plan({ mode: "audit" }, { pass: true, feedback: "", impact: "routine" }),
  ]);
  const result = await playback(t, 3);
  assert.ok(result.reconstructed);
  assert.equal(result.stage, "ready");
  assert.equal(result.head, head);
});

test("a new Pi session runs in a disposable Git repository and captures its reply", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "adiunkt-shallow-"));
  t.after(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  git("clone", "--quiet", "--bare", "--no-local", "--depth=1", ".", directory);
  assert.equal(git("-C", directory, "rev-parse", "--is-shallow-repository"), "true");
  const start = git("-C", directory, "rev-parse", "HEAD");
  const input = fixture([
    received,
    plan({ mode: "task", text: received.text, base: start }, { message: "old", changes: [] }),
  ]);
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | Request) => {
    calls.push(typeof url === "string" ? url : url.url);
    const reply =
      calls.length === 1
        ? entry.answer
        : JSON.stringify({ pass: true, feedback: "", impact: "routine" });
    const chunk = {
      choices: [{ index: 0, delta: { content: reply }, finish_reason: "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 10, prompt_cache_hit_tokens: 80 },
    };
    return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n", {
      headers: { "content-type": "text/event-stream" },
    });
  });
  const cost = usage();
  const events: Entry[] = [];
  const services = live(input, {
    key: "fake",
    directory,
    repository: "owner/site",
    budget: allowance(500_000_000),
    events,
    cost,
  });
  const result = await Effect.runPromise(run(input).pipe(Effect.provide(services)));
  assert.equal(result.stage, "ready");
  const offline = await playback(fixture(events));
  assert.equal(offline.stage, result.stage);
  assert.equal(offline.head, result.head);
  assert.equal(offline.email, result.email);
  assert.equal(offline.unused, 0);
  assert.equal(calls.length, 2);
  assert.equal(cost.calls, 2);
  assert.notEqual(result.head, start);
  assert.equal(git("-C", directory, "rev-parse", "HEAD"), start);
  assert.match(result.email, /przycisk/);
});

test("the replay budget holds reservations for calls with missing usage", () => {
  const ledger = allowance(500_000_000);
  const id = ledger.reserve();
  assert.throws(() => ledger.reserve(), /exhausted/);
  assert.throws(() => {
    ledger.settle(id, -1);
  }, /Invalid/);
  ledger.settle(id, 5_000);
  assert.throws(() => {
    ledger.settle(id, 5_000);
  }, /Invalid/);
  ledger.settle(ledger.reserve(), 200_000_000);
  assert.throws(() => ledger.reserve(), /exhausted/);
});

test("a fork previews repairs on the pinned PR revision and keeps the original files intact", async () => {
  const path = "src/product.ts";
  const repo = virtual(
    {
      async snapshot(version) {
        assert.equal(version, head);
        return { base: head, tree: head, paths: [path] };
      },
      async read(version, file) {
        assert.equal(file, path);
        return version === base ? "old" : "new";
      },
      async diff(from, to) {
        assert.equal(from, base);
        assert.equal(to, head);
        return "-old\n+new";
      },
    },
    head,
    base,
    async (version, query) => {
      assert.equal(version, head);
      assert.deepEqual(
        query.changes.map((c) => c.after),
        ["repaired", "tested"],
      );
      return {
        screenshot: "1.jpg",
        elements: [],
        jpeg: "/9j/",
        pathname: "/",
        status: 200,
        errors: 0,
        overflow: false,
        blank: false,
        broken: 0,
        viteError: false,
      };
    },
  );
  const revision = await repo.commit(head, [{ path, before: "new", after: "repaired" }]);
  assert.equal((await repo.snapshot()).base, revision);
  assert.equal(await repo.read(revision, path), "repaired");
  assert.equal(await repo.read(base, path), "old");
  assert.match(await repo.diff(base, revision), /\+new[\s\S]+repaired/);
  const request = inspection.parse({ changes: [{ path, before: "repaired", after: "tested" }] });
  await repo.inspect(revision, request);
  await assert.rejects(repo.inspect(head, request), /Stale/);
  await assert.rejects(repo.read(revision, ".env"), /Unsupported/);
  await assert.rejects(
    repo.commit(revision, [
      { path, before: "repaired", after: "partial" },
      { path, before: "missing", after: null },
    ]),
    /Ambiguous/,
  );
  assert.equal(await repo.read(revision, path), "repaired");
});

test("live trials share the monthly limit and retain unresolved reservations", async () => {
  const ledger = new Map<string, number>();
  const monthly = budget({
    get: (key) => ledger.get(key),
    put(key, value) {
      ledger.set(key, value);
    },
  });
  const run = capped(monthly);
  const id = await run.reserve();
  await assert.rejects(run.reserve(), /Replay budget/);
  await run.settle(id, 500);
  assert.deepEqual([...ledger.values()], [500]);
  await assert.rejects(run.settle(id, 500), /Missing reservation/);
  await run.reserve();
  await assert.rejects(run.reserve(), /Replay budget/);
  for (let i = 0; i < 13; i++) await capped(monthly).reserve();
  await assert.rejects(capped(monthly).reserve(), /Monthly inference/);
});
