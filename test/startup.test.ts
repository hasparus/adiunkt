import assert from "node:assert/strict";
import test from "node:test";

import { launch, webSettings } from "../sandbox/protocol.ts";
import { startPreview, type PreviewProject } from "../src/dependencies.ts";
import { github } from "../src/github.ts";
import { registry, tarball } from "../src/registry.ts";

test("the project can seed data and override the default server without a new image", () => {
  const settings = webSettings.parse({});
  const source = JSON.stringify({
    scripts: {
      dev: "vite",
      "adiunkt:preview": "node preview.js",
      "adiunkt:setup": "node seed.js",
    },
  });
  assert.deepEqual(launch(settings, source, true), {
    setup: ["bun", "run", "adiunkt:setup"],
    command: ["bun", "run", "adiunkt:preview"],
  });
  assert.deepEqual(launch(settings, '{"scripts":{"dev":"vite"}}', false), {
    setup: null,
    command: ["npm", "run", "dev", "--", "--host", "127.0.0.1", "--port", "6174"],
  });
  assert.deepEqual(launch(settings, '{"scripts":{"start-web":"expo start --web"}}', true).command, [
    "bun",
    "run",
    "start-web",
    "--port",
    "6174",
  ]);
  assert.throws(() => launch(settings, "{}", true), /Missing preview/);
  const override = webSettings.parse({ command: ["node", "app.js"] });
  assert.deepEqual(launch(override, "{}", false).command, override.command);
});

test("only npm tarball GETs reach the registry, without client headers or redirects", async (t) => {
  const host = "https://" + registry;
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    urls.push(url);
    assert.equal(init.redirect, "error");
    assert.equal(init.headers, undefined);
    return new Response("package");
  });
  const expected = [host + "/vite/-/vite-8.0.1.tgz", host + "/@scope/name/-/name-1.0.0-rc.2.tgz"];
  for (const url of expected) {
    await tarball(new Request(url, { headers: { authorization: "private" } }));
    assert.equal((await tarball(new Request(url, { method: "POST" }))).status, 403);
  }
  for (const url of [
    host + "/package",
    host + "/-/whoami",
    host + "/x/-/x.tgz?q=1",
    "https://elsewhere.test/x/-/x.tgz",
  ]) {
    assert.equal((await tarball(new Request(url))).status, 403);
  }
  assert.deepEqual(urls, expected);
});

const unexpected = () => assert.fail("Unexpected container call");

const deny: Fetcher = { fetch: unexpected, connect: unexpected };
const inputs: PreviewProject = {
  repository: "owner/repo",
  dependencies: { manifest: "{}", lockfile: "bun.lock", lock: "1" },
  cached: undefined,
};

function runtime(failure?: "install" | "save" | "restore") {
  const calls: string[] = [];
  const run = async (project: PreviewProject, image = "image") =>
    startPreview(
      {
        running: true,
        async destroy() {
          calls.push("destroy");
        },
        async setInactivityTimeout(ms) {
          assert.equal(ms, 180_000);
        },
        start(options) {
          assert.equal(options?.enableInternet, false);
          if (options.containerSnapshot) {
            assert.equal(options.image, undefined);
            assert.equal(options.containerSnapshot.id, "immutable");
            calls.push("restore");
          } else {
            assert.equal(options.image, image);
            calls.push("start");
          }
        },
        async interceptOutboundHttps(host, handler) {
          assert.equal(host, registry);
          calls.push(handler === deny ? "deny" : "allow");
        },
        async exec(cmd, options) {
          assert.equal(options?.user, "node");
          if (cmd[0] === "true") {
            if (failure === "restore") throw new Error("Missing snapshot");
          } else {
            calls.push("install");
            assert.deepEqual(cmd, ["node", "/runner/prepare.ts"]);
            assert.equal(options.cwd, "/deps");
            assert.ok(options.stdin && options.stdin !== "pipe");
            assert.deepEqual(await new Response(options.stdin).json(), project.dependencies);
          }
          return {
            exitCode: Promise.resolve(failure === "install" ? 1 : 0),
            pid: 1,
            isPty: false,
            stdin: null,
            stdout: null,
            stderr: null,
            output: unexpected,
            kill: unexpected,
            resize: unexpected,
          };
        },
        async snapshotContainer() {
          calls.push("save");
          if (failure === "save") throw new Error("Unavailable");
          return { id: "immutable", size: 5000 };
        },
      },
      image,
      project,
      { packages: { ...deny }, deny },
      async () => {
        calls.push("reserve");
      },
      AbortSignal.timeout(1000),
    );
  return { run, calls };
}

test("snapshot only after a locked install and registry shutdown, restore offline", async () => {
  const first = runtime();
  const { cached } = await first.run(inputs);
  assert.ok(cached);
  assert.deepEqual(first.calls, ["reserve", "deny", "start", "allow", "install", "deny", "save"]);
  const second = runtime();
  assert.equal((await second.run({ ...inputs, cached })).metrics.cache, "hit");
  assert.deepEqual(second.calls, ["reserve", "restore"]);
  const { dependencies } = inputs;
  for (const change of [
    { repository: "other/repo" },
    { dependencies: { ...dependencies, manifest: '{"name":"new"}' } },
    { dependencies: { ...dependencies, lock: "2" } },
    { dependencies: { ...dependencies, lockfile: "package-lock.json" as const } },
    { cached: { ...cached, used: 0 } },
  ])
    assert.equal((await runtime().run({ ...inputs, cached, ...change })).metrics.cache, "miss");
  assert.equal((await runtime().run({ ...inputs, cached }, "new image")).metrics.cache, "miss");
});

test("a missing snapshot costs a second reservation, an unavailable cache leaves the install usable", async () => {
  const { cached } = await runtime().run(inputs);
  const retry = runtime("restore");
  assert.equal((await retry.run({ ...inputs, cached })).metrics.cache, "rebuild");
  assert.deepEqual(retry.calls.slice(0, 4), ["reserve", "restore", "destroy", "reserve"]);
  const unavailable = await runtime("save").run(inputs);
  assert.equal(unavailable.cached, undefined);
  assert.equal(unavailable.metrics.cache, "unavailable");
  const failed = runtime("install");
  await assert.rejects(failed.run(inputs), /frozen/);
  assert.deepEqual(failed.calls.slice(-3), ["allow", "install", "deny"]);
});

test("dependency inputs are pinned to one revision and never expand agent permissions", async (t) => {
  const base = "a".repeat(40);
  const git = github("owner/repo", async () => "test");
  const mock = t.mock.method(globalThis, "fetch", (url: string) => {
    const target = new URL(url);
    const revision = target.searchParams.get("ref");
    assert.ok(revision === base || revision === "b".repeat(40));
    if (revision === base && target.pathname.endsWith("/bun.lock"))
      return new Response(null, { status: 404 });
    return Response.json({ type: "file", encoding: "base64", content: btoa("{}") });
  });
  assert.equal((await git.dependencies(base)).lockfile, "package-lock.json");
  await git.dependencies(base);
  assert.equal(mock.mock.callCount(), 3);
  await assert.rejects(git.read(base, "package-lock.json"), /Outside/);
  await assert.rejects(git.dependencies("b".repeat(40)), /one bun.lock/);
});
