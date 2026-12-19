import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";

import config from "../cloudflare.config.ts";
import { github } from "../src/github.ts";
import { inference } from "../src/model.ts";
import { receive, applyChange, canPublish, allowedPath, answer } from "../src/poppy.ts";
import { renderReview } from "../src/review.ts";

const inbox = "poppy@example.org",
  sender = "irena@example.net";
const raw = [
  "From: " + sender,
  "Authentication-Results: mx.cloudflare.net; dkim=pass; dmarc=pass",
  "Message-ID: <xyz@example.net>",
  "Reply-To: unrelated@example.org",
  "",
  "Cześć",
].join("\r\n");
const parse = async (s: string) => receive(s, sender, inbox, inbox, [sender]);
test("authenticated email is deduplicable and ignores Reply-To", async () => {
  const job = await parse(raw);
  assert.equal(job?.sender, sender);
  assert.equal(job.text, "Cześć");
  assert.equal(job.id.length, 64);
  assert.equal(job.id, (await parse(raw))?.id);
});
test("fail closed for spoofed senders, loops, duplicates and failed authentication", async () => {
  for (const bad of [
    "Auto-Submitted: auto-replied\r\n" + raw,
    "Authentication-Results: mx.cloudflare.net; dkim=pass; dmarc=pass\r\n" + raw,
    "From: " + sender + "\r\n" + raw,
    raw.replace("dkim=pass", "dkim=fail"),
    raw.replace("dmarc=pass", "dmarc=fail"),
    raw.replace("mx.cloudflare.net", "bad"),
    raw.replace(sender, "other@example.net"),
  ])
    assert.equal(await parse(bad), null);
  assert.equal(await receive(raw, sender, inbox, inbox, []), null);
});
const path = "src/pages/produkty/[slug].astro";
test("page creation, update, removal and package changes", () => {
  assert.equal(applyChange(null, { path, before: null, after: "hello" }), "hello");
  assert.equal(applyChange("hello", { path, before: "hello", after: null }), null);
  assert.equal(applyChange("hello", { path, before: "ell", after: "$&" }), "h$&o");
  assert.ok(allowedPath("package.json"));
  assert.throws(() => applyChange("hello", { path, before: "ell", after: null }));
  assert.throws(() => applyChange("hello", { path, before: "l", after: "hi" }));
});
test("metadata, traversal and unrecognized instructions rejected", () => {
  for (const p of [
    ".github/workflows/test.yml",
    "src/../other",
    "public/.env",
    "src/%2e%2e/test",
    "https://github.com/x/y",
  ])
    assert.equal(allowedPath(p), false);
  assert.throws(() => answer.parse({ message: "", changes: [], repository: "bad" }));
});
test("closed, stale, pending and untested PRs cannot merge", () => {
  const head = "a".repeat(40);
  assert.equal(canPublish("open", head, head, ["success"]), true);
  assert.equal(canPublish("closed", head, head, ["success"]), false);
  assert.equal(canPublish("open", head, "b".repeat(40), ["success"]), false);
  assert.ok(canPublish("open", head, head, ["success", "neutral", "skipped"]));
  for (const checks of [
    [],
    ["pending"],
    ["neutral", "skipped"],
    ["success", "pending"],
    ["success", "cancelled"],
    ["success", "failure"],
  ])
    assert.equal(canPublish("open", head, head, checks), false);
});
test("GitHub merge call pins the approved head and targets Iramako only", async (t) => {
  const head = "b".repeat(40);
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.ok(url.startsWith("https://api.github.com/repos/hasparus/iramako/"));
    urls.push(url);
    if (url.endsWith("/merge")) {
      assert.equal(
        z.object({ sha: z.string() }).parse(JSON.parse(z.string().parse(init.body))).sha,
        head,
      );
      return Response.json({ merged: true });
    }
    if (url.includes("/deployments?"))
      return Response.json([
        {
          id: 5,
          sha: head,
          creator: { login: "vercel[bot]" },
          environment: "Preview",
        },
      ]);
    if (url.includes("/deployments/5/statuses"))
      return Response.json([
        {
          state: "success",
          creator: { login: "vercel[bot]" },
          environment_url: "https://iramako-preview.vercel.app",
        },
      ]);
    if (url.includes("/check-runs"))
      return Response.json({
        total_count: 2,
        check_runs: [{ conclusion: "success" }, { conclusion: "neutral" }],
      });
    if (url.endsWith("/status")) return Response.json({ state: "pending", statuses: [] });
    return Response.json({
      number: 1,
      state: "open",
      head: {
        sha: head,
        ref: "poppy/abc",
        repo: { full_name: "hasparus/iramako" },
      },
      base: { ref: "main" },
    });
  });
  const agent = github("hasparus/iramako", async () => "test");
  await assert.rejects(agent.publish("abc", 1, "c".repeat(40)));
  assert.equal(urls.length, 1);
  await agent.publish("abc", 1, head);
  assert.ok(urls.at(-1)?.endsWith("/pulls/1/merge"));
});
test("configured model uses the selected provider API", () => {
  const { worker } = config({ mode: undefined, isPreview: false });
  assert.ok("env" in worker && "MODEL" in worker.env);
  const { MODEL, BILLING } = worker.env;
  const { model } = inference({ MODEL: MODEL.value, BILLING: BILLING.value, LIVE: "no" });
  assert.equal(
    model.api,
    BILLING.value === "deepseek"
      ? "openai-completions"
      : BILLING.value === "anthropic"
        ? "anthropic-messages"
        : "openai-responses",
  );
});
test("each Worker gets its own GitHub entrypoint and job queue", () => {
  for (const [mode, agent] of [
    ["poppy", "Poppy"],
    ["muminek", "Muminek"],
    ["mussel", "Mussel"],
  ] as const) {
    const { worker } = config({ mode, isPreview: false });
    const name = mode === "poppy" ? "adiunkt" : "adiunkt-" + mode;
    assert.equal(worker.name, name);
    assert.ok("env" in worker);
    assert.deepEqual(worker.env.GITHUB, {
      type: "worker",
      worker: "adiunkt-github",
      exportName: agent + "GitHub",
    });
    assert.deepEqual(worker.env.JOBS, { type: "queue", name: name + "-jobs" });
    assert.equal(worker.workersDev, false);
    assert.equal(worker.previewUrls, false);
  }
  const { worker } = config({ mode: "github", isPreview: false });
  assert.equal(worker.name, "adiunkt-github");
  assert.equal("env" in worker, false);
});
test("review form pins the reviewed commit and escapes email subjects", async () => {
  const state = {
    head: "a".repeat(40),
    ready: true,
    replyTo: "poppy+test@example.org",
    preview: "https://preview.vercel.app",
    subject: "<script>alert(1)</script>",
  };
  const page = await (await renderReview(state)).text();
  assert.match(page, /form method="post"/);
  assert.ok(page.includes('name="head" value="' + state.head + '"'));
  assert.ok(!page.includes("<script"));
  for (const other of [
    { ...state, ready: false },
    { ...state, preview: null },
    { merged: true } as const,
    { error: true } as const,
  ]) {
    assert.ok(!(await (await renderReview(other)).text()).includes('name="choice"'));
  }
});

test("hidden delivery, agent aliases and invalid recipients stay off the CC list", async () => {
  const hidden = await parse("To: other@example.org\r\nBcc: " + inbox + "\r\n" + raw);
  assert.ok(hidden);
  assert.equal(hidden.cc, undefined);
  const alias = "poppy+" + "d".repeat(48) + "@example.org";
  const group = await receive(
    "To: " + alias + ", " + inbox + ", other@example.org, broken\r\n" + raw,
    sender,
    alias,
    inbox,
    [sender],
  );
  assert.deepEqual(group?.cc, ["other@example.org"]);
  const many = Array.from({ length: 50 }, (_, i) => "guest" + i + "@example.org");
  assert.equal(await parse("To: " + inbox + ", " + many.join(",") + "\r\n" + raw), null);
});
