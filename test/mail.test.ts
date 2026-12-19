import { build } from "esbuild";
import { Miniflare, Response, type Request } from "miniflare";
import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { z } from "zod";

import type { Change } from "../src/poppy.ts";

const sender = "editor@example.org";
const inbox = "poppy@example.org";
const root = "https://mail.example.org";
const repository = "owner/website";
const base = "a".repeat(40);
const tree = "b".repeat(40);
const path = "src/pages/index.astro";
const summary = "Dodałam przycisk udostępniania.";

const head = "c".repeat(40);
const before = "Produkt";
const after = "Produkt <button>Udostępnij</button>";

function github(events: string[]) {
  let branch = "";
  const pull = () => ({
    number: 22,
    state: "open",
    base: { ref: "main" },
    head: { sha: head, ref: branch, repo: { full_name: repository } },
  });
  return async (request: Request) => {
    const url = new URL(request.url);
    const route = url.pathname.slice(("/repos/" + repository).length);
    if (route === "/commits/main")
      return Response.json({ sha: base, commit: { tree: { sha: tree } } });
    if (route === "/git/trees/" + tree)
      return Response.json({ truncated: false, tree: [{ path, mode: "100644" }] });
    if (route.startsWith("/contents/")) {
      const content = url.searchParams.get("ref") === head && route.endsWith(path) ? after : before;
      return Response.json({
        type: "file",
        encoding: "base64",
        content: btoa(String.fromCodePoint(...new TextEncoder().encode(content))),
      });
    }
    if (route === "/git/trees") {
      const body = z
        .object({ tree: z.array(z.object({ content: z.string() })) })
        .parse(await request.json());
      if (body.tree[0]?.content !== after) throw new Error("Missing edit");
      return Response.json({ sha: "d".repeat(40) });
    }
    if (route.startsWith("/git/ref/heads/")) return new Response(null, { status: 404 });
    if (route === "/git/commits") return Response.json({ sha: head });
    if (route === "/git/refs") return Response.json({});
    if (route === "/pulls" && request.method === "GET") return Response.json([]);
    if (route === "/pulls" && request.method === "POST") {
      branch = z.object({ head: z.string() }).parse(await request.json()).head;
      events.push("pull request");
      return Response.json(pull());
    }
    if (route === "/pulls/22") return Response.json(pull());
    if (route === "/commits/" + head + "/status")
      return Response.json({ state: "success", statuses: [{}] });
    if (route === "/commits/" + head + "/check-runs")
      return Response.json({ total_count: 0, check_runs: [] });
    if (route === "/compare/" + base + "..." + head)
      return Response.json({
        status: "ahead",
        base_commit: { sha: base },
        merge_base_commit: { sha: base },
        total_commits: 1,
        commits: [{ sha: head }],
        files: [
          {
            filename: path,
            status: "modified",
            additions: 1,
            deletions: 1,
            changes: 2,
            patch: "@@ -1 +1 @@\n-" + before + "\n+" + after,
          },
        ],
      });
    throw new Error("Unexpected GitHub request " + route);
  };
}

const envelope = z.looseObject({
  to: z.string(),
  cc: z.array(z.string()).optional(),
  subject: z.string(),
  text: z.string(),
  replyTo: z.string().optional(),
  headers: z.record(z.string(), z.string()),
});
const text = (value: string) => ({ type: "text", value }) as const;
function stream(
  answer:
    | { message: string; changes: Change[] }
    | { pass: boolean; impact: "routine"; feedback: string },
) {
  const chunk = {
    choices: [{ index: 0, delta: { content: JSON.stringify(answer) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 10, prompt_cache_hit_tokens: 80 },
  };
  return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });
}

async function runtime(handler: (request: Request) => Promise<Response>) {
  const buildResult = await build({
    entryPoints: ["test/mail-worker.ts"],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "esnext",
    external: ["cloudflare:*"],
    write: false,
    conditions: ["workerd", "worker"],
  });
  const script = buildResult.outputFiles[0]?.text;
  assert.ok(script);
  return new Miniflare({
    unsafeTriggerHandlers: true,
    cf: false,
    workers: [
      {
        config: {
          name: "mail",
          compatibilityDate: "2026-04-01",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "worker.mjs",
            modules: { "worker.mjs": { type: "esm", contents: script } },
          },
          env: {
            LIVE: text("yes"),
            BILLING: text("deepseek"),
            MODEL: text("deepseek-flash"),
            DEEPSEEK_API_KEY: text("fake-key"),
            INBOX: text(inbox),
            SENDERS: text(sender),
            ADMIN_EMAIL: text(sender),
            ORIGIN: text(root),
            REPOSITORY: text(repository),
            WEB: text("test"),
            Poppy: { type: "durable-object", worker: "mail", exportName: "Poppy" },
            JOBS: { type: "queue", name: "jobs" },
          },
          exports: { Poppy: { type: "durable-object", storage: "sqlite" } },
          triggers: [
            {
              type: "queue",
              name: "jobs",
              maxBatchSize: 1,
              maxBatchTimeout: 0,
              maxRetries: 2,
              retryDelay: 0,
            },
          ],
        },
        dev: {
          outboundService: {
            type: "fetcher",
            handler,
          },
        },
      },
    ],
  });
}

test("each email gets a receipt before DeepSeek starts and a reply with the result", async (t) => {
  const outbox: z.infer<typeof envelope>[] = [];
  const events: string[] = [];
  const git = github(events);
  const gate = new EventTarget();
  const inputs: string[] = [];
  const errors: unknown[] = [];
  let sends = 0;

  async function outbound(request: Request) {
    try {
      if (request.url === root + "/send") {
        const mail = envelope.parse(await request.json());
        sends++;
        if (sends === 1) return new Response(null, { status: 503 });
        if (sends === 2) await once(gate, "accept");
        events.push(mail.text.startsWith("Mam Twoją") ? "receipt" : "reply");
        outbox.push(mail);
        return Response.json({ messageId: "out-" + outbox.length + "@example.org" });
      }
      if (request.url === "https://api.deepseek.com/chat/completions") {
        inputs.push(await request.text());
        events.push("deepseek");
        if (inputs.length === 1)
          return stream({ message: summary, changes: [{ path, before, after }] });
        if (inputs.length === 2) return stream({ pass: true, impact: "routine", feedback: "" });
        return stream({ message: "Na stronie produktu.", changes: [] });
      }
      if (request.url.startsWith("https://api.github.com/repos/" + repository + "/"))
        return await git(request);
      throw new Error("Unexpected request " + request.url);
    } catch (error) {
      errors.push(error);
      return new Response(null, { status: 400 });
    }
  }
  const mf = await runtime(outbound);
  t.after(async () => {
    gate.dispatchEvent(new Event("accept"));
    await mf.dispose();
  });
  async function send(id: string, body: string, headers: string[] = []) {
    const raw = [
      "From: " + sender,
      "To: " + inbox,
      "Message-ID: <" + id + "@example.org>",
      "Authentication-Results: mx.cloudflare.net; dkim=pass; dmarc=pass",
      "Subject: sharing",
      ...headers,
      "",
      body,
    ].join("\r\n");
    const response = await mf.dispatchFetch(
      root + "/cdn-cgi/local/email?" + new URLSearchParams({ from: sender, to: inbox }).toString(),
      { method: "POST", body: raw },
    );
    assert.equal(response.status, 200, await response.text());
  }
  const wait = async (condition: () => boolean) => {
    await t.waitFor(
      () => {
        assert.deepEqual(errors, []);
        assert.ok(condition(), JSON.stringify(events));
      },
      { timeout: 5000 },
    );
  };
  await send("sharing", "Dodaj udostępnianie.");
  await wait(() => sends === 2);
  assert.deepEqual(events, []);
  gate.dispatchEvent(new Event("accept"));
  await wait(() => outbox.length === 2);
  assert.deepEqual(events, ["receipt", "deepseek", "pull request", "deepseek", "reply"]);
  assert.match(inputs[0] ?? "", /Dodaj udostępnianie/);
  assert.match(inputs[1] ?? "", /Udostępnij/);
  assert.match(outbox[0]?.text ?? "", /Mam Twoją wiadomość/);
  assert.ok(outbox[1]?.text.includes(summary));
  assert.match(outbox[1]?.text ?? "", /https:\/\/mail.example.org\/\?id=[a-f0-9]{64}/);
  assert.match(outbox[1]?.replyTo ?? "", /^poppy\+[a-f0-9]{48}@example.org$/);
  for (const mail of outbox) {
    assert.equal(mail.to, sender);
    assert.equal(mail.subject, "Re: sharing");
    assert.equal(mail.headers["In-Reply-To"], "<sharing@example.org>");
  }
  await send("sharing", "Dodaj udostępnianie.");
  await send("question", "Gdzie jest przycisk?", [
    "In-Reply-To: <sharing@example.org>",
    "Cc: guest@example.org",
  ]);
  await wait(() => outbox.length === 4);
  assert.deepEqual(events.slice(5), ["receipt", "deepseek", "reply"]);
  assert.match(inputs[2] ?? "", /Gdzie jest przycisk/);
  assert.match(outbox[3]?.text ?? "", /Na stronie produktu/);
  for (const mail of outbox.slice(2)) {
    assert.equal(mail.to, sender);
    assert.equal(mail.subject, "Re: sharing");
    assert.deepEqual(mail.cc, ["guest@example.org"]);
    assert.equal(mail.headers["In-Reply-To"], "<question@example.org>");
    assert.doesNotMatch(JSON.stringify(mail), /tasks\//);
  }
});
