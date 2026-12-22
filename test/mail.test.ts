import { Effect } from "effect";
import { build } from "esbuild";
import { Miniflare, Response, type Request } from "miniflare";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { z } from "zod";

import type { Change } from "../src/project.ts";

import { runtime as workerRuntime } from "../cloudflare.config.ts";
import { digest } from "../src/auth.ts";
import { run, recorded } from "../src/replay/runner.ts";
import { page as sessionPage, segment, thread } from "../src/replay/trace.ts";

const sender = "editor@mail.example.org";
const key = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ format: "pem", type: "pkcs1" })
  .toString();
const root = "https://mail.example.org";
const repository = "owner/website";
const base = "a".repeat(40);
const tree = "b".repeat(40);
const path = "src/pages/index.astro";
const metadata = {
  branch: "share-product-links",
  title: "Share product links from the product page",
  description: "Use the native share sheet with a clipboard fallback.",
  testPlan: "Open UNO and share its canonical URL.",
};
const summary = "Dodałam przycisk udostępniania.";

const head = "c".repeat(40);
const before = "Produkt";
const after = "Produkt <button>Udostępnij</button>";

function github(events: string[], agent: string) {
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
    if (route === "/deployments") return Response.json([]);
    if (route === "") return Response.json({ homepage: "https://site.example.org" });
    if (route === "/installation")
      return Response.json({
        id: 42,
        account: { login: "owner" },
        repository_selection: "selected",
        suspended_at: null,
      });
    if (route === "/commits/main" || route === "/commits/" + base)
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
      const data = z
        .object({ head: z.string(), title: z.string(), body: z.string() })
        .parse(await request.json());
      branch = data.head;
      if (agent === "smoke") {
        assert.match(branch, /^smoke\/[a-z][a-z-]+$/);
        assert.ok(data.title && data.body);
      } else {
        assert.equal(branch, agent + "/share-product-links");
        assert.equal(data.title, metadata.title);
        assert.ok(data.body.includes(metadata.testPlan));
      }
      events.push("pull request");
      return Response.json(pull());
    }
    if (route === "/pulls/22/merge") {
      assert.equal(request.method, "PUT");
      assert.deepEqual(await request.json(), { sha: head, merge_method: "squash" });
      events.push("merge");
      return Response.json({ merged: true });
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
    | { questions: string[] }
    | { path: string }
    | { permission: "approve" }
    | { intent: "approve"; request: string; conditions: string[] }
    | { message: string; changes: Change[]; pullRequest?: typeof metadata }
    | { pass: boolean; impact: "routine"; feedback: string },
) {
  const tool = "questions" in answer ? "ask_user" : "path" in answer ? "read_file" : null;
  const delta = tool
    ? {
        tool_calls: [
          {
            index: 0,
            id: "call_1",
            type: "function",
            function: { name: tool, arguments: JSON.stringify(answer) },
          },
        ],
      }
    : { content: JSON.stringify(answer) };
  const chunk = {
    choices: [{ index: 0, delta, finish_reason: tool ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 10, prompt_cache_hit_tokens: 80 },
  };
  return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });
}

async function runtime(handler: (request: Request) => Promise<Response>, seed = true) {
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
          ...workerRuntime,
          manifest: {
            mainModule: "worker.mjs",
            modules: { "worker.mjs": { type: "esm", contents: script } },
          },
          env: {
            LIVE: text("yes"),
            SEED: text(seed ? "yes" : "no"),
            GITHUB: { type: "worker", worker: "mail", exportName: "GitHub" },
            Directory: { type: "durable-object", worker: "mail", exportName: "Directory" },
            GITHUB_APP_ID: text("1234"),
            GITHUB_APP_PRIVATE_KEY: text(key),
            BILLING: text("deepseek"),
            MODEL: text("deepseek-flash"),
            DEEPSEEK_API_KEY: text("fake-key"),
            ADMIN_EMAIL: text("admin@example.org"),
            ORIGIN: text(root),

            WEB: text("test"),
            DevServer: { type: "durable-object", worker: "mail", exportName: "DevServer" },
            Inboxes: { type: "durable-object", worker: "mail", exportName: "Poppy" },
            JOBS: { type: "queue", name: "jobs" },
          },
          exports: {
            DevServer: { type: "durable-object", storage: "sqlite" },
            Directory: { type: "durable-object", storage: "sqlite" },
            Poppy: { type: "durable-object", storage: "sqlite" },
          },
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

test("the production Workers runtime downloads preview files and rejects unexpected redirects", async (t) => {
  let redirect = false;
  const calls: string[] = [];
  const mf = await runtime(async (req) => {
    const host = new URL(req.url).hostname;
    calls.push(host);
    if (host === "api.github.com")
      return Response.redirect("https://codeload.github.com/owner/website/tar.gz/" + base, 302);
    if (redirect) return Response.redirect("https://unexpected.example.org", 302);
    return new Response("contents");
  });
  t.after(async () => mf.dispose());
  for (const route of ["/archive", "/package"]) {
    redirect = false;
    assert.equal(await (await mf.dispatchFetch(root + route)).text(), "contents");
    redirect = true;
    assert.equal((await mf.dispatchFetch(root + route)).status, 502);
  }
  assert.ok(!calls.includes("unexpected.example.org"));
});

const paid = process.argv.includes("--live");
if (paid && !process.env.DEEPSEEK_API_KEY) throw new Error("Missing DEEPSEEK_API_KEY");
const scripted = [
  ["poppy", "review"],
  ["mussel", "pull-request"],
  ["new-inbox", "review"],
] as const;
const smoke = [["smoke", "review"]] as const;
for (const [agent, policy] of paid ? smoke : scripted)
  test(
    paid
      ? "a real DeepSeek edit reaches the review email"
      : agent +
          " sends a receipt before DeepSeek starts, asks for context and returns one proposal",
    async (t) => {
      const inbox = agent + "@mail.example.org";
      const outbox: z.infer<typeof envelope>[] = [];
      const events: string[] = [];
      const git = github(events, agent);
      const gate = new EventTarget();
      const inputs: string[] = [];
      const errors: unknown[] = [];
      let sends = 0;
      const trialInputs: string[] = [];
      let replaying = false;
      let missingRevision = false;
      let installed = agent !== "new-inbox";

      async function outbound(request: Request) {
        try {
          if (!installed && request.url.endsWith("/installation"))
            return new Response(null, { status: 404 });
          if (request.url === "https://api.github.com/app/installations/42/access_tokens") {
            assert.deepEqual(
              z.object({ repositories: z.array(z.string()) }).parse(await request.json())
                .repositories,
              ["website"],
            );
            return Response.json({
              token: "fake-token",
              expires_at: new Date(Date.now() + 3_600_000).toISOString(),
            });
          }
          if (request.url === root + "/send") {
            const mail = envelope.parse(await request.json());
            sends++;
            if (!paid && sends === 1) return new Response(null, { status: 503 });
            if (!paid && sends === 2) await once(gate, "accept");
            events.push(mail.text.startsWith("mam twoją") ? "receipt" : "reply");
            outbox.push(mail);
            return Response.json({ messageId: "out-" + outbox.length + "@example.org" });
          }
          if (request.url === "https://api.deepseek.com/chat/completions") {
            if (replaying) {
              trialInputs.push(await request.text());
              if (trialInputs.length === 1) return stream({ path });
              if (trialInputs.length === 2)
                return stream({
                  message: summary,
                  pullRequest: metadata,
                  changes: [{ path, before, after }],
                });
              return stream({ pass: true, impact: "routine", feedback: "" });
            }
            inputs.push(await request.text());
            events.push("deepseek");
            if (paid) {
              assert.equal(events[0], "receipt");
              assert.ok(inputs.length <= 4, "Four completion limit");
              const body = inputs.at(-1);
              assert.ok(body && new TextEncoder().encode(body).length <= 32_768);
              z.object({
                model: z.literal("deepseek-flash"),
                max_tokens: z.int().positive().max(16_384),
              }).parse(JSON.parse(body));
              const response = await fetch("https://api.deepseek.com/chat/completions", {
                method: "POST",
                body,
                headers: {
                  "Content-Type": "application/json",
                  Authorization: "Bearer " + process.env.DEEPSEEK_API_KEY,
                },
                redirect: "error",
                signal: AbortSignal.timeout(90_000),
              });
              assert.equal(response.status, 200);
              return new Response(await response.arrayBuffer(), {
                headers: { "content-type": "text/event-stream" },
              });
            }
            if (inputs.length === 1)
              return stream({ questions: ["Który produkt?", "Jaki podpis?"] });
            if (inputs.length === 2) return stream({ path });
            if (inputs.length === 3)
              return stream({
                message: summary,
                pullRequest: metadata,
                changes: [{ path, before, after }],
              });
            if (inputs.length === 6)
              return stream({ intent: "approve", conditions: [], request: "" });
            if (inputs.length === 7) return stream({ permission: "approve" });
            if (inputs.length === 4) return stream({ pass: true, impact: "routine", feedback: "" });
            return stream({ message: "Na stronie produktu.", changes: [] });
          }
          const repo = "https://api.github.com/repos/" + repository;
          if (replaying) assert.equal(request.method, "GET");
          if (missingRevision && request.url.endsWith("/commits/" + base))
            return new Response(null, { status: 404 });
          if (request.url === repo || request.url.startsWith(repo + "/")) return await git(request);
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
      const form = new URLSearchParams({
        name: agent,
        repository,
        senders: sender,
        policy,
        instructions: "Pisz krótko.",
        ...(agent === "new-inbox" ? {} : { sandbox: "on" }),
        active: "on",
        revision: "0",
      }).toString();
      const post = async (cookie: string) =>
        mf.dispatchFetch(root + "/admin", {
          method: "POST",
          redirect: "manual",
          headers: { origin: root, "Content-Type": "application/x-www-form-urlencoded", cookie },
          body: form,
        });
      assert.equal((await post("")).status, 403);
      const added = await post("__Host-adiunkt=" + "a".repeat(48));
      assert.equal(added.status, 303, (await added.text()).slice(-180));
      const cookie = "__Host-adiunkt=" + "a".repeat(48);
      const admin = root + "/admin?edit=" + agent;
      if (!installed) {
        const pending = await (await mf.dispatchFetch(admin, { headers: { cookie } })).text();
        assert.match(pending, /Sprawdź dostęp i aktywuj/);
        assert.doesNotMatch(pending, /Utwórz zaproszenie|Instalacja GitHub #/);
        installed = true;
        const activation = new URLSearchParams(form);
        activation.set("revision", "1");
        const saved = await mf.dispatchFetch(admin, {
          method: "POST",
          redirect: "manual",
          headers: { origin: root, "Content-Type": "application/x-www-form-urlencoded", cookie },
          body: activation.toString(),
        });
        assert.equal(saved.status, 303);
      }
      const page = await mf.dispatchFetch(admin, { headers: { cookie } });
      assert.equal(page.status, 200);
      assert.ok((await page.text()).includes("Instalacja GitHub #42"));
      const invitation = await mf.dispatchFetch(admin, {
        method: "POST",
        headers: { origin: root, cookie, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ invite: sender }).toString(),
      });
      assert.equal(invitation.status, 200);
      assert.match(await invitation.text(), /enroll#[a-f0-9]{48}/);
      async function send(id: string, body: string, headers: string[] = [], recipient = inbox) {
        const from = policy === "pull-request" ? "b1test@cf-bounce.mail.example.org" : sender;
        const raw = [
          "From: " + sender,
          "To: " + recipient,
          "Message-ID: <" + id + "@example.org>",
          "Authentication-Results: mx.cloudflare.net; dkim=pass header.d=mail.example.org; dmarc=pass header.from=mail.example.org; spf=pass smtp.mailfrom=" +
            from,
          "Subject: sharing",
          ...headers,
          "",
          body,
        ].join("\r\n");
        const response = await mf.dispatchFetch(
          root + "/cdn-cgi/local/email?" + new URLSearchParams({ from, to: recipient }).toString(),
          { method: "POST", body: raw },
        );
        assert.equal(response.status, 200, await response.text());
      }
      const wait = async (condition: () => boolean) => {
        await t.waitFor(
          () => {
            assert.ok(errors.length > 0 || condition(), JSON.stringify(events));
          },
          { timeout: paid ? 360_000 : 5000 },
        );
        assert.deepEqual(errors, []);
      };
      if (paid) {
        await send(
          "edit",
          "W pliku src/pages/index.astro zamień dokładnie „Produkt” na „Produkt <button>Udostępnij</button>”. To tylko zmiana tekstu i znacznika. Bez obsługi kliknięcia i zrzutów ekranu. Przygotuj propozycję do oceny.",
        );
        await wait(() => outbox.length === 2);
        assert.equal(events.filter((e) => e === "pull request").length, 1);
        assert.equal(events.at(-1), "reply");
        assert.match(
          outbox[1]?.text ?? "",
          /https:\/\/mail\.example\.org\/\?id=[a-f0-9]{64}&inbox=smoke/,
        );
        assert.doesNotMatch(
          outbox[1]?.text ?? "",
          /harness|test feedback|<think|ask_user|read_file/i,
        );
        assert.ok(outbox[1]?.replyTo?.startsWith("smoke+"));
        return;
      }
      await send("sharing", "Dodaj udostępnianie.");
      await wait(() => sends === 2);
      assert.equal(events.length, 0);
      gate.dispatchEvent(new Event("accept"));
      await wait(() => outbox.length === 2);
      assert.deepEqual(events, ["receipt", "deepseek", "reply"]);
      assert.match(inputs[0] ?? "", /ask_user/);
      assert.match(inputs[0] ?? "", /pullRequest/);
      assert.doesNotMatch(inputs[0] ?? "", /interpret:|permission:|audit:|verify:/);
      assert.match(outbox[0]?.text ?? "", /mam twoją wiadomość/);
      assert.ok(outbox[0]?.text.includes(agent + " · tablica zadań"));
      assert.match(outbox[1]?.text ?? "", /1. który produkt\?\n2. jaki podpis\?/);
      assert.equal(outbox[1]?.replyTo, undefined);
      const editor = "__Host-adiunkt=" + "b".repeat(48);
      const preferences = root + "/settings?edit=" + agent;
      const read = async (url: string, session = editor) =>
        mf.dispatchFetch(url, { headers: { cookie: session } });
      await t.waitFor(async () => {
        const board = await read(root + "/tasks/" + agent);
        assert.equal(board.status, 200);
        const content = await board.text();
        assert.ok(content.includes('data-state="waiting"'));
        assert.ok(content.includes('href="https://site.example.org/"'));
      });
      await send("answer", "UNO, Udostępnij", ["In-Reply-To: <out-2@example.org>"]);
      await wait(() => outbox.length === 4);
      assert.deepEqual(events.slice(3), [
        "receipt",
        "deepseek",
        "deepseek",
        "pull request",
        "deepseek",
        "reply",
      ]);
      assert.match(inputs[1] ?? "", /Dodaj udostępnianie/);
      assert.match(inputs[1] ?? "", /który produkt/);
      assert.match(inputs[1] ?? "", /UNO, Udostępnij/);
      assert.match(inputs[2] ?? "", /Produkt/);
      assert.match(inputs[3] ?? "", /Udostępnij/);
      assert.match(inputs[0] ?? "", /Pisz krótko/);
      assert.match(inputs[3] ?? "", /missingPreview/);
      assert.doesNotMatch(inputs[3] ?? "", /Pisz krótko|pullRequest|interpret:|permission:/);
      assert.ok(outbox[3]?.text.includes(summary.toLowerCase()));
      const id = await digest(sender + " <sharing@example.org>");
      const history = await read(root + "/sessions/" + agent + "?task=" + id, cookie);
      assert.equal(history.status, 200);
      const messages = thread([sessionPage.parse(await history.json())]);
      const reply = messages[1];
      assert.ok(reply);
      const recordedTask = segment(reply);
      const checkpoint = recordedTask.points[0]?.seq;
      assert.ok(checkpoint);
      const dashboard = root + "/traces/" + agent;
      assert.equal((await read(dashboard)).status, 403);
      const task = dashboard + "?task=" + id;
      const beforeReplay = [...events];
      const debug = await read(task, cookie);
      assert.equal(debug.status, 200);
      assert.match(debug.headers.get("Cache-Control") ?? "", /no-store/);
      assert.equal(debug.headers.get("Referrer-Policy"), "same-origin");
      const htmlTrace = await debug.text();
      assert.match(htmlTrace, /Message 2/);
      assert.ok(htmlTrace.includes("From checkpoint #" + checkpoint));
      assert.equal((await read(task + "&from=999999", cookie)).status, 400);
      for (const from of ["email", checkpoint]) {
        const response = await read(task + "&from=" + from, cookie);
        assert.equal(response.status, 200);
        assert.match(await response.text(), /Reply matches original/);
      }
      const update = async (url: string, body: string, session = editor) =>
        mf.dispatchFetch(url, {
          method: "POST",
          redirect: "manual",
          headers: {
            origin: root,
            "Content-Type": "application/x-www-form-urlencoded",
            cookie: session,
          },
          body,
        });
      {
        replaying = true;
        const message = String(reply.events[0]?.seq);
        const submit = async (from: string, nonce: string, session = cookie) =>
          update(
            dashboard,
            new URLSearchParams({ task: id, from, message, nonce }).toString(),
            session,
          );
        assert.equal((await submit("email", crypto.randomUUID(), editor)).status, 403);
        assert.equal((await submit("99999", crypto.randomUUID())).status, 400);
        let lastTrial = "";
        for (const from of ["email", String(checkpoint)]) {
          const nonce = crypto.randomUUID();
          const response = await submit(from, nonce);
          assert.equal(response.status, 303);
          const location = response.headers.get("location")?.split("#")[0];
          assert.ok(location?.includes("trial=") && location);
          if (!location) throw new Error("Missing redirect");
          assert.equal(
            (await submit(from, nonce)).headers.get("location"),
            response.headers.get("location"),
          );
          await t.waitFor(
            async () => {
              const result = await (await read(location, cookie)).text();
              assert.ok(
                result.includes("Live events") &&
                  result.includes("Draft reply") &&
                  !result.includes('http-equiv="refresh"'),
                result.slice(-550),
              );
            },
            { timeout: 10_000 },
          );
          const download = location + "&file=json";
          assert.equal((await read(download)).status, 403);
          const output = sessionPage.parse(await (await read(download, cookie)).json());
          assert.notEqual(output.events[0]?.task, id);
          lastTrial = output.events[0]?.task ?? "";
          assert.equal(
            output.events.at(-1)?.event.stage,
            policy === "pull-request" ? "pr" : "ready",
          );
          assert.equal(
            output.events.filter((e) => e.event.kind === "turn").length,
            from === "email" ? 2 : 1,
          );
        }
        const access = dashboard + "?mcp=access";
        assert.equal((await update(access, "action=issue")).status, 403);
        const issue = await update(access, "action=issue", cookie);
        assert.equal(issue.status, 200);
        const token = /adiunkt\.[a-z-]+\.[a-f0-9]{48}/.exec(await issue.text())?.[0];
        assert.ok(token);
        assert.ok(!(await (await read(access, cookie)).text()).includes(token));
        const rpc = async (
          method: string,
          params: Record<string, string | Record<string, string | number>>,
          credential = token,
          origin?: string,
        ) =>
          mf.dispatchFetch(root + "/mcp", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
              "MCP-Protocol-Version": "2025-11-25",
              Authorization: "Bearer " + credential,
              ...(origin && { origin }),
            },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          });
        assert.equal((await rpc("tools/list", {}, "wrong")).status, 401);
        assert.equal((await rpc("tools/list", {}, token, "https://wrong.example.org")).status, 403);
        const init = await rpc("initialize", {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "adiunkt-test", version: "1" },
        });
        assert.equal(init.status, 200, init.ok ? "" : await init.text());
        assert.match(await init.text(), /serverInfo/);
        const list = await rpc("tools/list", {});
        const text = await list.text();
        assert.equal(list.status, 200, text.slice(0, 200));
        for (const name of [
          "list_runs",
          "get_trace",
          "get_artifact",
          "replay",
          "compare_runs",
          "export_fixture",
        ])
          assert.ok(text.includes(name), text.slice(0, 250));
        const reference = { task: id, message: Number(message) };
        const call = async (name: string, args: Record<string, string | number>) => {
          const response = await rpc("tools/call", { name, arguments: args });
          const content = await response.text();
          assert.equal(response.status, 200, content.slice(0, 200));
          const { result } = z
            .object({
              result: z.object({
                content: z.array(z.object({ text: z.string() })),
                isError: z.boolean().optional(),
              }),
            })
            .parse(JSON.parse(/^data: (.+)$/m.exec(content)?.[1] ?? content));
          assert.ok(!result.isError, result.content[0]?.text);
          return result.content[0]?.text ?? "";
        };
        assert.ok((await call("list_runs", {})).includes(id));
        assert.match(await call("get_trace", reference), /UNO/);
        assert.match(await call("replay", { ...reference, checkpoint }), /"matches":true/);
        const example = await call("export_fixture", reference);
        assert.doesNotMatch(example, /Udostępnij|UNO|owner\/website|Pisz krótko/);
        const sample = thread([sessionPage.parse(JSON.parse(example))])[0];
        assert.ok(sample);
        const source = segment(sample);
        const replay = await Effect.runPromise(run(source).pipe(Effect.provide(recorded(source))));
        assert.equal(replay.stage, "ready");
        const fork = { ...reference, trial: lastTrial };
        const trialData = sessionPage.parse(JSON.parse(await call("export_fixture", fork)));
        const start = trialData.events.find((row) => row.event.kind === "checkpoint")?.seq;
        assert.ok(start);
        assert.equal(
          z.object({ from: z.number() }).parse(JSON.parse(await call("replay", fork))).from,
          start,
        );
        const forkPage = await (
          await read(task + "&message=" + message + "&trial=" + lastTrial, cookie)
        ).text();
        assert.ok(forkPage.includes("case.json --from " + start + " --compare"));
        assert.match(await call("compare_runs", { ...reference, trial: lastTrial }), /"trial"/);
        assert.match(
          await (
            await rpc("tools/call", {
              name: "get_trace",
              arguments: { task: id, message: 999_999, trial: lastTrial },
            })
          ).text(),
          /"isError":true/,
        );
        assert.match(
          await (
            await rpc("tools/call", {
              name: "get_artifact",
              arguments: { ...reference, event: checkpoint, file: "1.jpg" },
            })
          ).text(),
          /"isError":true/,
        );
        assert.equal((await update(access, "action=revoke", cookie)).status, 303);
        assert.equal((await rpc("tools/list", {})).status, 401);

        missingRevision = true;
        const failed = await submit("email", crypto.randomUUID());
        const failedUrl = failed.headers.get("location")?.split("#")[0];
        assert.ok(failedUrl);
        await t.waitFor(async () => {
          const html = await (await read(failedUrl, cookie)).text();
          assert.ok(html.includes("GitHub 404"));
        });
        missingRevision = false;
        assert.equal(trialInputs.length, 4);
        assert.match(trialInputs[0] ?? "", /UNO, Udostępnij/);
        assert.match(trialInputs[2] ?? "", /Udostępnij/);
        assert.match(trialInputs[3] ?? "", /Udostępnij/);
        replaying = false;
      }
      assert.deepEqual(events, beforeReplay);
      const unchanged = await read(root + "/sessions/" + agent + "?task=" + id, cookie);
      assert.deepEqual(thread([sessionPage.parse(await unchanged.json())]), messages);
      for (const seq of [undefined, checkpoint]) {
        const replay = await Effect.runPromise(
          run(recordedTask, seq).pipe(Effect.provide(recorded(recordedTask, seq))),
        );
        assert.equal(replay.pr, 22);
        assert.equal(replay.stage, "ready");
        assert.equal(replay.unused, 0);
        assert.equal(replay.email.replace("https://review.invalid", root), recordedTask.original);
      }
      if (policy === "review") {
        assert.ok(outbox[3]?.text.includes(root + "/?id=" + id + "&inbox=" + agent));
        assert.ok(outbox[3]?.replyTo?.startsWith(agent + "+"));
      } else {
        assert.ok(outbox[3]?.text.includes("https://github.com/" + repository + "/pull/22"));
        assert.equal(outbox[3]?.replyTo, undefined);
      }
      for (const [i, mail] of outbox.entries()) {
        assert.equal(mail.to, sender);
        assert.equal(mail.subject, "re: sharing");
        assert.equal(
          mail.headers["In-Reply-To"],
          i < 2 ? "<sharing@example.org>" : "<answer@example.org>",
        );
      }
      await send("sharing", "Dodaj udostępnianie.");
      await send("second-copy", "Dodaj udostępnianie.");
      await wait(() => outbox.length === 6);
      assert.deepEqual(events.slice(9), ["receipt", "reply"]);
      assert.equal(inputs.length, 4);
      assert.equal(events.filter((x) => x === "pull request").length, 1);
      await send("question", "Gdzie jest przycisk?", [
        "In-Reply-To: <sharing@example.org>",
        "Cc: guest@example.org",
      ]);
      await wait(() => outbox.length === 8);
      assert.deepEqual(events.slice(11), ["receipt", "deepseek", "reply"]);
      assert.match(inputs[4] ?? "", /Gdzie jest przycisk/);
      assert.match(outbox[7]?.text ?? "", /na stronie produktu/);
      for (const mail of outbox.slice(6)) {
        assert.equal(mail.to, sender);
        assert.equal(mail.subject, "re: sharing");
        assert.deepEqual(mail.cc, ["guest@example.org"]);
        assert.equal(mail.headers["In-Reply-To"], "<question@example.org>");
        assert.doesNotMatch(JSON.stringify(mail), /tasks\//);
      }
      if (policy === "review") {
        const recipient = outbox[3]?.replyTo;
        assert.ok(recipient);
        await send("approval", "Zatwierdzam.", [], recipient);
        await wait(() => outbox.length === 10);
        assert.deepEqual(events.slice(-5), ["receipt", "deepseek", "deepseek", "merge", "reply"]);
        assert.match(outbox[9]?.text ?? "", /zmiany zatwierdzone/);
        assert.match(inputs[5] ?? "", /interpret:/);
        assert.doesNotMatch(inputs[5] ?? "", /permission:|pullRequest/);
        assert.match(inputs[6] ?? "", /permission:/);
        assert.doesNotMatch(inputs[6] ?? "", /Pisz krótko|interpret:|pullRequest/);
      } else assert.ok(!events.includes("merge"));
      const single = await read(preferences);
      assert.equal(single.status, 200);
      const html = await single.text();
      assert.ok(html.includes("Pisz krótko."));
      assert.doesNotMatch(html, /<select|name="senders"|name="active"|name="policy"|name="invite"/);
      assert.equal((await read(admin)).status, 403);
      const revision = Number(/name="revision" value="(\d+)"/.exec(html)?.[1]);
      assert.equal(revision, agent === "new-inbox" ? 2 : 1);
      const change = "instructions=test&revision=" + revision;
      assert.equal((await update(preferences, change + "&policy=review")).status, 403);
      assert.equal((await update(preferences, change)).status, 303);
      assert.equal((await update(preferences, change)).status, 400);
      assert.equal((await read(root + "/sessions/" + agent)).status, 403);
      if (agent === "new-inbox") {
        const extra = new URLSearchParams(form);
        extra.set("name", "private");
        extra.set("senders", "other@example.org");
        assert.equal((await update(root + "/admin", extra.toString(), cookie)).status, 303);
        assert.equal((await read(root + "/settings?edit=private")).status, 403);
        assert.equal(
          (await update(root + "/settings?edit=private", "instructions=test&revision=1")).status,
          403,
        );
        assert.doesNotMatch(await (await read(preferences)).text(), /private/);
        extra.set("name", "second");
        extra.set("senders", sender);
        assert.equal((await update(root + "/admin", extra.toString(), cookie)).status, 303);
        const selector = await (await read(preferences)).text();
        assert.match(selector, /<select aria-label="Agent"/);
        assert.match(selector, /value="second"/);
        assert.doesNotMatch(selector, /private/);
        const visible = await (await read(root + "/tasks/" + agent)).text();
        assert.match(visible, /id="switch-agent"/);
        assert.match(visible, /value="second"/);
        assert.doesNotMatch(visible, /value="private"/);
      }
      const paused = new URLSearchParams(form);
      paused.delete("active");
      paused.set("revision", String(revision + 1));
      const save = await mf.dispatchFetch(admin, {
        method: "POST",
        redirect: "manual",
        headers: { origin: root, cookie, "Content-Type": "application/x-www-form-urlencoded" },
        body: paused.toString(),
      });
      assert.equal(save.status, 303);
      const board = await mf.dispatchFetch(root + "/tasks/" + agent, { headers: { cookie } });
      assert.equal(board.status, 403);
    },
  );

test("first passkey setup emails only the configured owner and throttles repeat requests", async (t) => {
  const recipients: string[] = [];
  const mf = await runtime(async (request) => {
    assert.equal(request.url, root + "/send");
    const mail = z.object({ to: z.string(), text: z.string() }).parse(await request.json());
    assert.match(mail.text, /enroll#[a-f0-9]{48}/);
    recipients.push(mail.to);
    return Response.json({ messageId: "setup@example.org" });
  }, false);
  t.after(async () => mf.dispose());
  for (let i = 0; i < 2; i++) {
    const result = await mf.dispatchFetch(root + "/admin", {
      method: "POST",
      headers: { origin: root, "Content-Type": "application/x-www-form-urlencoded" },
      body: "setup=start&email=guest@example.org",
    });
    assert.equal(result.status, 200);
    assert.doesNotMatch(await result.text(), /enroll#|admin@example.org/);
  }
  assert.deepEqual(recipients, ["admin@example.org"]);
});
