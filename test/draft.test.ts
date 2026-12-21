import assert from "node:assert/strict";
import test from "node:test";

import { modelReply } from "../src/conversation.ts";
import { github } from "../src/github.ts";
import { sourcePath, allowedPath } from "../src/project.ts";

const job = { sender: "sender@example.org", id: "123", subject: "title", text: "update" };
const path = "app/(tabs)/index.tsx";
const change = { path, before: "old", after: "new" };
test("every inbox can edit app and website source files", () => {
  assert.equal(allowedPath(path), true);
  assert.equal(allowedPath("src/a.pem"), false);
  for (const name of [
    "package.json",
    "src/.env",
    "app/../file.ts",
    ".github/workflows/test.yml",
    "src/a.pem",
    "app/%2E%2E/file.ts",
  ])
    assert.equal(sourcePath(name), false);
  for (const name of [path, "src/routes/+page.svelte", "messages/pl.json"])
    assert.equal(sourcePath(name), true);
});
test("assistant retries use the agent branch and recover the same pull request", async (t) => {
  const base = "a".repeat(40),
    tree = "b".repeat(40),
    head = "c".repeat(40),
    next = "d".repeat(40);
  const repository = "org/repo";
  const client = github(repository, async () => "token", "mussel");
  t.mock.method(globalThis, "fetch", (url: string, options: RequestInit) => {
    assert.ok(url.startsWith("https://api.github.com/repos/org/repo/"));
    if (url.includes("/pulls?")) {
      assert.ok(url.includes("org%3Amussel%2F123"));
      return Response.json([
        {
          number: 42,
          state: "open",
          base: { ref: "main" },
          head: { ref: "mussel/123", sha: head, repo: { full_name: repository } },
        },
      ]);
    }
    if (url.includes("/contents/"))
      return Response.json({ type: "file", encoding: "base64", content: btoa("old") });
    if (url.endsWith("/git/trees")) return Response.json({ sha: next });
    assert.equal(options.method, "GET");
    assert.ok(url.endsWith("/git/commits/" + head));
    return Response.json({ sha: head, tree: { sha: next }, parents: [{ sha: base }] });
  });
  assert.deepEqual(await client.propose(job.id, base, tree, [change]), { number: 42, head });
});

test("a model reply must be one JSON object, optionally wrapped in a single JSON fence", () => {
  const result = { message: "ok", changes: [] };
  const raw = JSON.stringify(result);
  const wrapped = "```json\n" + raw + "\n```";
  assert.deepEqual(modelReply(raw), result);
  assert.deepEqual(modelReply(wrapped), result);
  for (const invalid of [
    "[]",
    "explanation " + wrapped,
    wrapped + "\n" + wrapped,
    wrapped + " extra",
  ])
    assert.throws(() => modelReply(invalid));
});
