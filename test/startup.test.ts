import assert from "node:assert/strict";
import test from "node:test";

import { launch, webSettings } from "../sandbox/protocol.ts";
import { install, registry, tarball } from "../src/registry.ts";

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

test("registry access ends before running project code, including on install failure", async () => {
  const deny: Fetcher = { fetch: unexpected, connect: unexpected };
  const packages = { ...deny };
  for (const status of [0, 1, 2, null]) {
    const calls: string[] = [];
    const result = install(
      {
        async interceptOutboundHttps(host, handler) {
          assert.equal(host, registry);
          calls.push(handler === deny ? "deny" : "allow");
        },
        async exec(cmd, options) {
          calls.push("install");
          assert.deepEqual(cmd, ["node", "/runner/prepare.ts"]);
          assert.equal(options?.user, "node");
          assert.equal(options.cwd, "/deps");
          if (status === null) throw new Error("cancelled");
          return {
            exitCode: Promise.resolve(status),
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
      },
      packages,
      deny,
      AbortSignal.timeout(1000),
    );
    const failure = status === 2 ? /lock/ : status === 1 ? /frozen/ : /cancelled/;
    await (status === 0 ? result : assert.rejects(result, failure));
    assert.deepEqual(calls, ["allow", "install", "deny"]);
  }
});
