import { build } from "esbuild";
import { Miniflare, Response } from "miniflare";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";

import { adoptionFlags } from "../src/migration/adoption.ts";

const text = (value: string) => ({ type: "text", value }) as const;
test("a missing GitHub grant leaves only its inbox pending and can be verified after migration", async (t) => {
  const script = await build({
    entryPoints: ["test/migration-worker.ts"],
    bundle: true,
    format: "esm",
    platform: "node",
    external: ["cloudflare:*"],
    write: false,
  });
  const contents = script.outputFiles[0]?.text;
  assert.ok(contents);
  let granted = false;
  let requests = 0;
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
    format: "pem",
    type: "pkcs1",
  });
  const mf = new Miniflare({
    cf: false,
    workers: [
      {
        config: {
          name: "test",
          compatibilityDate: "2026-04-01",
          compatibilityFlags: ["nodejs_compat"],
          manifest: { mainModule: "test.mjs", modules: { "test.mjs": { type: "esm", contents } } },
          exports: { Directory: { type: "durable-object", storage: "sqlite" } },
          env: {
            Directory: { type: "durable-object", worker: "test", exportName: "Directory" },
            GITHUB_APP_ID: text("123"),
            GITHUB_APP_PRIVATE_KEY: text(key),
            POPPY_REPOSITORIES: text("owner/flowers"),
            MUMINEK_REPOSITORIES: text("owner/books"),
            MUSSEL_REPOSITORIES: text("second/library"),
          },
        },
        dev: {
          outboundService: {
            type: "fetcher",
            handler(req) {
              requests++;
              const owner = new URL(req.url).pathname.split("/")[2];
              if (!granted && owner === "second") return new Response(null, { status: 404 });
              return Response.json({
                account: { login: owner },
                id: owner === "second" ? 2 : 1,
                repository_selection: "selected",
                suspended_at: null,
              });
            },
          },
        },
      },
    ],
  });
  t.after(async () => mf.dispose());
  const run = async (path: string) => mf.dispatchFetch("https://example.org/" + path);
  const stage = async (senders: Record<string, string[]>) => {
    const response = await mf.dispatchFetch("https://example.org/stage", {
      method: "POST",
      body: JSON.stringify(senders),
    });
    assert.equal(response.status, 200);
  };
  const state = async () => (await run("state")).json();
  assert.deepEqual(await (await run("run")).json(), { inboxes: [] });
  assert.deepEqual(await state(), []);
  const partial = { poppy: ["a@example.com"], muminek: ["b@example.com"] };
  for (const invalid of [partial, { ...partial, mussel: ["invalid"] }]) {
    await stage(invalid);
    assert.equal((await run("run")).status, 409);
  }
  assert.equal(requests, 0);
  await stage({ ...partial, mussel: ["c@example.com"] });
  const imported = await run("run");
  assert.equal(imported.status, 200);
  assert.deepEqual(await imported.json(), {
    legacy: "poppy",
    inboxes: [
      ["muminek", "owner/books", "b", 1],
      ["mussel", "second/library", "c", null],
      ["poppy", "owner/flowers", "a", 1],
    ].map(([name, repository, user, installation]) => ({
      name,
      repository,
      installation,
      senders: [user + "@example.com"],
      active: installation !== null,
      sandbox: true,
      revision: 1,
      instructions: "",
      policy: name === "poppy" ? "review" : "pull-request",
      legacy: name === "poppy",
    })),
  });
  assert.deepEqual(await state(), [{ ready: 1, cleared: 1 }]);
  const beforeIssue = requests;
  assert.equal((await run("token")).status, 403);
  assert.equal(requests, beforeIssue);
  assert.equal((await run("activate")).status, 409);
  granted = true;
  const activated = await run("activate");
  assert.equal(activated.status, 200);
  assert.deepEqual(await activated.json(), {
    name: "mussel",
    installation: 2,
    active: true,
    revision: 2,
  });
  const beforeRetry = requests;
  const edited = await (await run("pause")).json();
  assert.match(JSON.stringify(edited), /"active":false/);
  assert.deepEqual(await (await run("run")).json(), edited);
  assert.equal(requests, beforeRetry);
});

test("only the original single-version deployments allow the first CLI takeover", () => {
  const broker = { version_id: "6ab98f51-706e-4498-8c7a-55db06c3de2e", percentage: 100 };
  const worker = { version_id: "053f1363-3998-4188-aae2-c245129ca52e", percentage: 100 };
  const history = { deployments: [{ versions: [broker] }] };
  assert.deepEqual(adoptionFlags("adiunkt-github", history), ["--force"]);
  assert.deepEqual(adoptionFlags("adiunkt", history), []);
  assert.deepEqual(adoptionFlags("adiunkt", { deployments: [{ versions: [worker] }] }), [
    "--force",
  ]);
  history.deployments.unshift({ versions: [{ version_id: "new", percentage: 100 }] });
  assert.deepEqual(adoptionFlags("adiunkt-github", history), []);
  assert.throws(() => adoptionFlags("adiunkt", { deployments: [] }));
  assert.throws(() => adoptionFlags("adiunkt", { deployments: [{ versions: [worker, broker] }] }));
});
