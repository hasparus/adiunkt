import assert from "node:assert/strict";
import test from "node:test";

import { plan } from "../src/draft.ts";
import { attachments, mediaFor } from "../src/media.ts";
import { archive, inspection, overlay, readCapture, verifyCaptures } from "../src/preview.ts";
import { renderReview } from "../src/review.ts";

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

test("a draft can inspect an edit, receive pixels and measurements, and send only a recording", async () => {
  let turn = 0;
  const proposal = await plan(
    job,
    git,
    async (input, image) => {
      turn++;
      if (turn === 1) return JSON.stringify({ read: [path] });
      if (turn === 2)
        return JSON.stringify({
          inspect: { route: "/search?q=link", selector: "a", video: true, changes: [edit] },
        });
      assert.equal(image, result.jpeg);
      assert.match(input, /119\.25/);
      assert.match(input, /1\.webm/);
      return JSON.stringify({ message: "Done", changes: [edit], attachments: [clip] });
    },
    async (revision, query) => {
      assert.equal(query.video, true);
      assert.deepEqual(await overlay(git, revision, query, false), {
        [path]: "a { padding: 4px }",
      });
      return result;
    },
  );
  const files = await attachments(
    mediaFor(job.id, proposal.result.attachments),
    async (scope, id) => {
      assert.equal(scope, job.id);
      assert.equal(id, clip.id);
      return new ArrayBuffer(4);
    },
  );
  assert.equal(files.length, 1);
  assert.equal(files[0]?.type, "video/webm");
  assert.throws(() => mediaFor(job.id, [clip, clip]));
});

test("questions and nonvisual edits can skip the browser", async () => {
  for (const changes of [[], [edit]]) {
    let turn = 0;
    const { result } = await plan(
      job,
      git,
      async () => JSON.stringify(turn++ ? { message: "Done", changes } : { read: [path] }),
      async () => assert.fail("Unexpected inspection"),
    );
    assert.deepEqual(result.changes, changes);
    verifyCaptures([], base, "proposal", []);
    assert.deepEqual(await attachments(mediaFor(job.id), async () => assert.fail()), []);
  }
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
      overlay(git, base, inspection.parse({ changes: [{ ...edit, path: name }] }), true),
      /Unsupported/,
    );
  }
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
    assert.match(page, /name="choice" value="approve"/);
    assert.doesNotMatch(page, /\/before\?|\/after\?|<script>bad|aria-label="Podgląd"/);
    assert.equal(page.includes("<video"), media.includes(clip));
    assert.equal(page.includes("<figure"), media.includes(item));
    for (const file of media) assert.ok(page.includes("file=" + file.id));
  }
});
