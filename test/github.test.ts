import assert from "node:assert/strict";
import test from "node:test";

import { github } from "../src/github.ts";

const git = github("hasparus/iramako", async () => "test", "poppy");
const base = "a".repeat(40),
  head = "b".repeat(40),
  tree = "c".repeat(40),
  next = "d".repeat(40);
const pr = {
  number: 1,
  state: "open",
  base: { ref: "main" },
  head: { ref: "poppy/abc", sha: head, repo: { full_name: "hasparus/iramako" } },
};
const file = {
  filename: "src/a.ts",
  status: "modified",
  changes: 2,
  additions: 1,
  deletions: 1,
  patch: "@@ -1 +1 @@\n-old\n+new",
};
const comparison = {
  status: "ahead",
  base_commit: { sha: base },
  merge_base_commit: { sha: base },
  total_commits: 1,
  commits: [{ sha: head }],
  files: [file],
};
test("approval sees every changed file between the two revisions", async (t) => {
  t.mock.method(globalThis, "fetch", (url: string) => {
    assert.ok(url.endsWith("/compare/" + base + "..." + head));
    return Response.json({ ...comparison, files: [file, { ...file, filename: "src/b.ts" }] });
  });
  assert.equal(
    await git.diff(base, head),
    "modified src/a.ts\n" + file.patch + "\nmodified src/b.ts\n" + file.patch,
  );
});
test("incomplete or unrelated comparisons cannot satisfy a condition", async (t) => {
  for (const override of [
    { total_commits: 2 },
    { truncated: true },
    { files: [{ ...file, truncated: true }] },
    { merge_base_commit: { sha: head } },
    { commits: [{ sha: base }] },
    { files: [] },
    { files: [{ ...file, patch: undefined }] },
    { files: [{ ...file, patch: "@@ -1 +1 @@\n-old" }] },
    { files: [{ ...file, patch: file.patch + "ą".repeat(17_000) }] },
    { files: [{ ...file, filename: ".github/workflows/test.yml" }] },
  ]) {
    const mock = t.mock.method(globalThis, "fetch", () =>
      Response.json({ ...comparison, ...override }),
    );
    await assert.rejects(git.diff(base, head));
    mock.mock.restore();
  }
});
test("another task or fork cannot be reviewed", async (t) => {
  let pull = pr;
  t.mock.method(globalThis, "fetch", () => Response.json(pull));
  await assert.rejects(git.review("other", 1, head), /Unexpected pull/);
  pull = { ...pr, head: { ...pr.head, repo: { full_name: "other/iramako" } } };
  await assert.rejects(git.review("abc", 1, head), /hasparus/);
});
test("terminal failures are distinct from pending checks", async (t) => {
  let conclusion: string | null = null;
  t.mock.method(globalThis, "fetch", (url: string) => {
    if (url.endsWith("/pulls/1")) return Response.json(pr);
    if (url.includes("/check-runs"))
      return Response.json({ total_count: 1, check_runs: [{ conclusion }] });
    if (url.endsWith("/status")) return Response.json({ state: "pending", statuses: [] });
    return Response.json([]);
  });
  assert.equal((await git.review("abc", 1, head)).failed, false);
  conclusion = "timed_out";
  assert.equal((await git.review("abc", 1, head)).failed, true);
});
test("retries reuse only a matching commit and pull request", async (t) => {
  let parent = base;
  let created = false;
  t.mock.method(globalThis, "fetch", (url: string) => {
    if (url.includes("/pulls?")) return Response.json(created ? [pr] : []);
    if (url.endsWith("/pulls/1")) return Response.json(pr);
    if (url.includes("/contents/")) return new Response(null, { status: 404 });
    if (url.endsWith("/git/trees")) return Response.json({ sha: next });
    if (url.endsWith("/git/ref/heads/poppy/abc")) return Response.json({ object: { sha: head } });
    if (url.endsWith("/git/commits/" + head))
      return Response.json({ sha: head, tree: { sha: next }, parents: [{ sha: parent }] });
    assert.ok(url.endsWith("/pulls") && !created);
    created = true;
    return Response.json(pr);
  });
  const changes = [{ path: "src/a.ts", before: null, after: "new" }];
  const expected = { number: 1, head };
  assert.deepEqual(await git.propose("abc", base, tree, changes), expected);
  assert.deepEqual(await git.propose("abc", base, tree, changes), expected);
  assert.deepEqual(await git.propose("abc", base, tree, changes, 1), expected);
  parent = tree;
  await assert.rejects(git.propose("abc", base, tree, changes, 1), /Branch changed/);
});

test("publication retry accepts only the merged task and revision", async (t) => {
  let merged = true;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    assert.ok(url.endsWith("/pulls/1"));
    assert.equal(init.method, "GET");
    return Response.json({ ...pr, state: "closed", merged });
  });
  await git.publish("abc", 1, head);
  await assert.rejects(git.publish("other", 1, head));
  await assert.rejects(git.publish("abc", 1, base));
  await assert.rejects(git.close("abc", 1, head));
  merged = false;
  await assert.rejects(git.publish("abc", 1, head));
});
test("a closed pull request without merge status is inconclusive", async (t) => {
  t.mock.method(globalThis, "fetch", () => Response.json({ ...pr, state: "closed" }));
  await assert.rejects(git.disposition("abc", 1, head), /Missing merge status/);
});
test("closing a task is scoped and safe to retry", async (t) => {
  let state = "open";
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    assert.ok(url.endsWith("/pulls/1"));
    if (init.method === "PATCH") {
      assert.equal(state, "open");
      assert.equal(init.body, JSON.stringify({ state: "closed" }));
      state = "closed";
    }
    return Response.json({ ...pr, state, merged: false });
  });
  await assert.rejects(git.close("abc", 1, base));
  await assert.rejects(git.close("other", 1, head));
  assert.equal(state, "open");
  await git.close("abc", 1, head);
  assert.equal(state, "closed");
  await git.close("abc", 1, head);
});

test("deployment URL requires a Vercel-authored success for the requested commit and environment", async (t) => {
  const creator = { login: "vercel[bot]" };
  const url = "https://iramako-preview.vercel.app";
  let status = { creator: { login: "other" }, state: "success", environment_url: url };
  t.mock.method(globalThis, "fetch", (route: string) => {
    if (route.includes("/deployments?"))
      return Response.json([
        { id: 1, sha: base, environment: "Preview", creator },
        { id: 2, sha: head, environment: "Production", creator },
        { id: 3, sha: head, environment: "Preview", creator: { login: "other" } },
        { id: 4, sha: head, environment: "Preview", creator },
      ]);
    assert.ok(route.includes("/deployments/4/statuses"));
    return Response.json([status]);
  });
  assert.equal(await git.deploymentUrl(head, "preview"), null);
  status = { creator, state: "pending", environment_url: url };
  assert.equal(await git.deploymentUrl(head, "preview"), null);
  status = { creator, state: "success", environment_url: url + ".example.org" };
  assert.equal(await git.deploymentUrl(head, "preview"), null);
  status = { creator, state: "success", environment_url: url };
  assert.equal(await git.deploymentUrl(head, "preview"), url);
});

test("green checks cannot publish drafts or conflicted pull requests", async (t) => {
  const creator = { login: "vercel[bot]" };
  let draft = true;
  let mergeable: boolean | null = true;
  t.mock.method(globalThis, "fetch", (url: string) => {
    if (url.endsWith("/pulls/1")) return Response.json({ ...pr, draft, mergeable });
    if (url.includes("/check-runs"))
      return Response.json({ total_count: 1, check_runs: [{ conclusion: "success" }] });
    if (url.endsWith("/status")) return Response.json({ state: "pending", statuses: [] });
    if (url.includes("/deployments?"))
      return Response.json([{ id: 4, sha: head, environment: "Preview", creator }]);
    assert.ok(url.includes("/deployments/4/statuses"));
    return Response.json([
      { creator, state: "success", environment_url: "https://preview.vercel.app" },
    ]);
  });
  await assert.rejects(git.publish("abc", 1, head), /Checks pending/);
  draft = false;
  mergeable = false;
  await assert.rejects(git.publish("abc", 1, head), /Checks pending/);
  mergeable = null;
  assert.equal((await git.review("abc", 1, head)).ready, false);
  mergeable = true;
  assert.equal((await git.review("abc", 1, head)).ready, true);
});

test("sandbox reviews require successful checks and no deployment URL", async (t) => {
  const client = github("hasparus/iramako", async () => "test", "poppy", false);
  let conclusion: string | null = null;
  t.mock.method(globalThis, "fetch", (url: string) => {
    if (url.endsWith("/pulls/1")) return Response.json(pr);
    if (url.includes("/check-runs"))
      return Response.json({ total_count: 1, check_runs: [{ conclusion }] });
    if (url.endsWith("/status")) return Response.json({ state: "pending", statuses: [] });
    return assert.fail("Unexpected request " + url);
  });
  assert.equal((await client.review("abc", 1, head)).ready, false);
  conclusion = "failure";
  assert.equal((await client.review("abc", 1, head)).failed, true);
  conclusion = "success";
  const checks = await client.review("abc", 1, head);
  assert.equal(checks.ready, true);
  assert.equal(checks.preview, null);
});

test("the board reads a safe website from GitHub and reuses it between polls", async (t) => {
  let homepage: string | null = "https://example.com/site";
  const fetcher = t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(url, "https://api.github.com/repos/owner/site");
    return Response.json({ homepage });
  });
  const client = () => github("owner/site", async () => "test");
  const repo = client();
  assert.equal((await repo.website())?.href, homepage);
  assert.equal((await repo.website())?.href, homepage);
  assert.equal(fetcher.mock.callCount(), 1);
  for (homepage of [null, "", "javascript:alert(1)", "https://user:pass@example.com"]) {
    assert.equal(await client().website(), null);
  }
});

test("every inbox discovers preview deployments by commit, independent of host", async (t) => {
  let login = "github-actions[bot]";
  let url = "https://pr-17.fly.dev";
  t.mock.method(globalThis, "fetch", (route: string) => {
    const creator = { login };
    if (route.includes("/deployments?"))
      return Response.json([{ id: 7, sha: head, environment: "preview-17", creator }]);
    return Response.json([{ creator, state: "success", environment_url: url }]);
  });
  const client = github("org/demo", async () => "token", "new-inbox");
  assert.equal(await client.deploymentUrl(head, "preview"), url);
  assert.equal(await client.deploymentUrl(base, "preview"), null);
  url = "https://preview.vercel.app";
  assert.equal(await client.deploymentUrl(head, "preview"), null);
  login = "vercel[bot]";
  assert.equal(await client.deploymentUrl(head, "preview"), url);
  url = "https://preview.vercel.app.example.org";
  assert.equal(await client.deploymentUrl(head, "preview"), null);
});
