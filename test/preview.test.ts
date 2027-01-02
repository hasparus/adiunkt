import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { Harness, MemoryStorage } from "@earendil-works/pi-durable";
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { InspectionError, type Stop } from "../src/inspection.ts";
import { attachments, mediaFor } from "../src/media.ts";
import { inference } from "../src/model.ts";
import {
  archive,
  confirmCaptures,
  overlayHash,
  inspection,
  overlay,
  readCapture,
  verifyCaptures,
} from "../src/preview.ts";
import { allowance } from "../src/replay/live.ts";
import { renderReview } from "../src/review.tsx";
import { tools } from "../src/tools.ts";

const base = "d".repeat(40);
const path = "src/style.css";
const edit = { path, before: "3px", after: "4px" };
const git = {
  async snapshot() {
    return { base, tree: "tree", paths: [path] };
  },
  async read(revision: string, filename: string) {
    assert.equal(revision, base);
    assert.equal(filename, path);
    return "a { padding: 3px }";
  },
};
const job = {
  id: "example",
  sender: "test@example.org",
  subject: "Layout",
  text: "Adjust padding",
};
const item = { id: "1.jpg", label: "Spacing" };
const clip = { id: "1.webm", label: "Hover" };
const result = {
  jpeg: "/9j/",
  screenshot: item.id,
  video: clip.id,
  pathname: "/",
  elements: [{ width: 119.25 }],
  status: 200,
  errors: 0,
  broken: 0,
  blank: false,
  viteError: false,
  overflow: false,
};

for (const limit of [false, true])
  test(
    limit
      ? "Pi stops a batch at the inspection limit without another model call"
      : "Pi runs mobile and desktop inspections in one turn without sharing a busy browser",
    async (t) => {
      let stopped: Stop | undefined;
      const events: string[] = [];
      const registry = tools({
        local: true,
        stopped: () => stopped,
        stop: (_, reason) => {
          stopped = reason;
        },
        session: async () => ({ base, scope: job.id }),
        task: () => job.id,
        read: async () => assert.fail(),
        opened: () => assert.fail(),
        question: () => assert.fail(),
        record: (_, event) => {
          events.push(event.kind);
        },
        preview:
          () =>
          async (_, { width }) => {
            events.push("start " + width);
            if (limit && width === 1280)
              throw new InspectionError("task-limit", "Inspection budget exhausted");
            await setImmediate();
            return result;
          },
      });
      const provider = inference(
        { LIVE: "yes", BILLING: "deepseek", MODEL: "deepseek-flash", DEEPSEEK_API_KEY: "fake" },
        allowance(500_000_000),
      );
      const calls = [390, 1280].map((width, index) => ({
        index,
        id: "call_" + index,
        type: "function",
        function: { name: "inspect", arguments: JSON.stringify({ width }) },
      }));
      let round = 0;
      t.mock.method(globalThis, "fetch", async () => {
        const first = round++ === 0;
        const delta = first ? { tool_calls: calls } : { content: "done" };
        const chunk = {
          choices: [{ index: 0, delta, finish_reason: first ? "tool_calls" : "stop" }],
          usage: { prompt_tokens: 100, completion_tokens: 10, prompt_cache_hit_tokens: 80 },
        };
        return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n", {
          headers: { "content-type": "text/event-stream" },
        });
      });
      const harness = await Harness.open(
        new MemoryStorage(),
        { models: provider.models, registry },
        context,
      );
      t.after(async () => harness.close(context));
      const { model } = provider;
      const conversation = await harness.root(context, {
        agent: { model: { provider: model.provider, modelId: model.id }, maxTurns: 2 },
      });
      const submission = await conversation.submit(
        { type: "input", content: [{ type: "text", text: "Check both sizes" }] },
        context,
      );
      assert.equal((await submission.wait(context)).status, "done");
      if (limit) {
        assert.equal(stopped, "task-limit");
        assert.equal(round, 1);
        assert.deepEqual(events, ["start 390", "inspect", "start 1280", "inspect_failed"]);
        return;
      }
      assert.deepEqual(events, ["start 390", "inspect", "start 1280", "inspect"]);
    },
  );

test("a draft can inspect an edit, receive pixels and measurements, and send only a recording", async () => {
  assert.deepEqual(await overlay(git, base, inspection.parse({ changes: [edit] })), {
    [path]: "a { padding: 4px }",
  });
  const files = await attachments(mediaFor(job.id, [clip]), async (scope, id) => {
    assert.equal(scope, job.id);
    assert.equal(id, clip.id);
    return new ArrayBuffer(4);
  });
  assert.equal(files.length, 1);
  assert.equal(files[0]?.type, "video/webm");
  assert.throws(() => mediaFor(job.id, [clip, clip]));
});

test("questions and nonvisual edits can skip the browser", async () => {
  verifyCaptures([], base, "proposal", []);
  assert.deepEqual(await attachments(mediaFor(job.id), async () => assert.fail()), []);
});

test("a capture matches the resulting files even when the final edit includes more context", async () => {
  const patch = await overlayHash(await overlay(git, base, { changes: [edit] }));
  const history = [{ base, patch, healthy: true, files: [item.id] }];
  const change = { path, before: "padding: 3px", after: "padding: 4px" };
  await confirmCaptures(git, history, base, { changes: [change], attachments: [item] });
  await assert.rejects(
    confirmCaptures(git, history, base, {
      changes: [{ ...change, after: "padding: 5px" }],
      attachments: [item],
    }),
    /Inspect the final edits/,
  );
});

test("a trial capture cannot describe a different draft or revision", () => {
  const history = [
    { base, patch: null, healthy: true, files: ["1.jpg"] },
    { base, patch: "trial", healthy: false, files: ["2.jpg"] },
    { base, patch: "final", healthy: true, files: ["3.jpg", "3.webm"] },
  ];
  verifyCaptures(history, base, "final", ["1.jpg", "3.webm"]);
  assert.throws(() => {
    verifyCaptures(history, base, "trial", []);
  });
  assert.throws(() => {
    verifyCaptures(history, base, "final", ["2.jpg"]);
  });
  assert.throws(() => {
    verifyCaptures(history, base, "final", ["5.jpg"]);
  });
  assert.throws(() => {
    verifyCaptures(history, "other", "final", ["3.jpg"]);
  });
});

test("browser requests are local and cannot modify the launch profile", async () => {
  for (const route of [
    "https://example.org",
    "//example.org",
    String.raw`/\example.org`,
    "/\n/evil",
  ])
    assert.throws(() => inspection.parse({ route }));
  assert.throws(() => inspection.parse({ command: ["test"] }));
  for (const name of ["src/../other.css", ".env", "package.json", "bun.lock"]) {
    await assert.rejects(
      overlay(git, base, inspection.parse({ changes: [{ ...edit, path: name }] })),
      /Unsupported/,
    );
  }
  await assert.rejects(readCapture(new Response("").body), /preview setup/);
  const output = await readCapture(Response.json(result).body);
  assert.equal(output.jpeg, result.jpeg);
  await assert.rejects(readCapture(new Response(new Uint8Array(5_000_001)).body), /too large/);
});

test("only GitHub's API receives the token and archive redirects stay in the repository", async (t) => {
  let location = "https://codeload.github.com/org/repo/legacy.tar.gz/" + base;
  t.mock.method(globalThis, "fetch", (url: string | URL, init: RequestInit) => {
    const headers = new Headers(init.headers);
    if (String(url).startsWith("https://api.github.com/")) {
      assert.equal(init.redirect, "manual");
      assert.equal(headers.get("authorization"), "Bearer example");
      return new Response(null, { status: 302, headers: { location } });
    }
    assert.equal(String(url), location);
    assert.equal(init.redirect, "error");
    assert.equal(headers.has("authorization"), false);
    return new Response("source");
  });
  assert.equal(await new Response(await archive("org/repo", base, "example")).text(), "source");
  for (const bad of [
    "https://example.org/org/repo/file",
    "https://codeload.github.com/org/other/file",
  ]) {
    location = bad;
    await assert.rejects(archive("org/repo", base, "example"), /Invalid archive/);
  }
  await assert.rejects(archive("org/repo", "main", "example"), /Invalid revision/);
});

test("an approved review layout works with zero, one or several files and escapes captions", async () => {
  const state = {
    id: job.id,
    subject: job.subject,
    replyTo: job.sender,
    head: base,
    preview: null,
    ready: true,
  };
  for (const media of [
    [],
    [item],
    [clip],
    [item, clip, { id: "2.jpg", label: '"><script>bad</script>' }],
  ]) {
    const page = await (await renderReview({ ...state, media })).text();
    assert.match(page, /<button(?=[^>]*name="choice")(?=[^>]*value="approve")/);
    assert.doesNotMatch(page, /\/before\?|\/after\?|<script>bad|aria-label="Podgląd"/);
    assert.equal(page.includes("<video"), media.includes(clip));
    assert.equal(page.includes("<figure"), media.includes(item));
    for (const file of media) assert.ok(page.includes("file=" + file.id));
  }
});
