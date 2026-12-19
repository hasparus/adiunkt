import assert from "node:assert/strict";
import test from "node:test";

import { plan } from "../src/draft.ts";
import { github } from "../src/github.ts";
import { sourcePath, allowedPath } from "../src/poppy.ts";

const job = { sender: "sender@example.org", id: "123", subject: "title", text: "update" };
const path = "app/(tabs)/index.tsx";
const git = {
  async snapshot() {
    return { base: "base", tree: "tree", paths: [path] };
  },
  async read(base: string, file: string) {
    assert.equal(base, "base");
    assert.equal(file, path);
    return "old";
  },
};
const change = { path, before: "old", after: "new" };
test("assistant reads only the pinned snapshot and sends no envelope metadata", async () => {
  let turn = 0;
  const proposal = await plan(
    { ...job, cc: ["guest@example.org"], context: "earlier question" },
    git,
    async (input) => {
      assert.equal(input.includes(job.sender), false);
      assert.equal(input.includes("guest@example.org"), false);
      assert.ok(input.includes("earlier question"));
      if (turn++ === 0) return JSON.stringify({ read: [path] });
      assert.ok(input.includes(JSON.stringify({ [path]: "old" })));
      return JSON.stringify({ message: "done", changes: [change] });
    },
  );
  assert.deepEqual(proposal.result.changes, [change]);
  assert.equal(turn, 2);
});
test("assistant rejects unknown reads, unread edits and ambiguous changes", async () => {
  await assert.rejects(
    plan(job, git, async () => JSON.stringify({ read: ["src/a.ts"] })),
    /Outside snapshot/,
  );
  await assert.rejects(
    plan(job, git, async () => JSON.stringify({ message: "edit", changes: [change] })),
    /Unread/,
  );
  let turn = 0;
  await assert.rejects(
    plan(job, git, async () =>
      JSON.stringify(
        turn++ === 0
          ? { read: [path] }
          : { message: "edit", changes: [{ ...change, before: "missing" }] },
      ),
    ),
    /Ambiguous/,
  );
});
test("assistant paths keep deployment files out and leave Poppy unchanged", () => {
  assert.equal(allowedPath(path), false);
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
test("a question never requires a write", async () => {
  const { result } = await plan(job, git, async () =>
    JSON.stringify({ message: "answer", changes: [] }),
  );
  assert.equal(result.changes.length, 0);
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
