import { build } from "esbuild";
import { Miniflare, Response } from "miniflare";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";

const text = (value: string) => ({ type: "text", value }) as const;
test("migration verifies every installation before saving any inbox and never overwrites later edits", async (t) => {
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
            MIGRATION_SENDERS: text(
              JSON.stringify({
                poppy: ["a@example.com"],
                muminek: ["b@example.com"],
                mussel: ["c@example.com"],
              }),
            ),
          },
        },
        dev: {
          outboundService: {
            type: "fetcher",
            handler(req) {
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
  assert.equal((await run("run")).status, 409);
  assert.deepEqual(await (await run("list")).json(), { inboxes: [] });
  granted = true;
  const imported = await run("run");
  assert.equal(imported.status, 200);
  assert.deepEqual(await imported.json(), {
    legacy: "poppy",
    inboxes: [
      ["muminek", "owner/books", "b", 1],
      ["mussel", "second/library", "c", 2],
      ["poppy", "owner/flowers", "a", 1],
    ].map(([name, repository, user, installation]) => ({
      name,
      repository,
      installation,
      senders: [user + "@example.com"],
      active: true,
      sandbox: true,
      revision: 1,
      instructions: "",
      policy: name === "poppy" ? "review" : "pull-request",
      legacy: name === "poppy",
    })),
  });
  const edited = await (await run("pause")).json();
  assert.match(JSON.stringify(edited), /"active":false/);
  assert.deepEqual(await (await run("run")).json(), edited);
});
