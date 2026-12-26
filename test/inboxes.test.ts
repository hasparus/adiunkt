import { build } from "esbuild";
import { Miniflare, Response } from "miniflare";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";

const text = (value: string) => ({ type: "text", value }) as const;
test("an inbox without a GitHub grant stays pending until access is verified", async (t) => {
  const script = await build({
    entryPoints: ["test/inboxes-worker.ts"],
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
          },
        },
        dev: {
          outboundService: {
            type: "fetcher",
            handler() {
              requests++;
              if (!granted) return new Response(null, { status: 404 });
              return Response.json({
                account: { login: "owner" },
                id: 2,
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
  const row = {
    name: "ivy",
    repository: "owner/library",
    senders: ["a@example.com"],
    policy: "pull-request",
    instructions: "",
    active: true,
    sandbox: false,
    revision: 0,
  };
  const save = async (changes: Partial<typeof row>) =>
    mf.dispatchFetch("https://example.org/", {
      method: "POST",
      body: JSON.stringify({ ...row, ...changes }),
    });

  assert.deepEqual(await (await save({})).json(), {
    ...row,
    active: false,
    installation: null,
    legacy: false,
    revision: 1,
  });
  const pending = requests;
  assert.equal((await mf.dispatchFetch("https://example.org/ivy")).status, 409);
  assert.equal(requests, pending);
  assert.equal((await save({ revision: 1 })).status, 409);

  granted = true;
  assert.deepEqual(await (await save({ revision: 1 })).json(), {
    ...row,
    installation: 2,
    legacy: false,
    revision: 2,
  });
  const verified = requests;
  assert.equal((await save({ revision: 1 })).status, 409);
  assert.equal((await save({ revision: 2, repository: "owner/other" })).status, 409);
  const paused = await (await save({ revision: 2, active: false })).json();
  assert.deepEqual(paused, {
    ...row,
    active: false,
    installation: 2,
    legacy: false,
    revision: 3,
  });
  assert.equal(requests, verified);
});
