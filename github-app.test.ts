import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { z } from "zod";

import { issue } from "./github-app.ts";
import { github, installationToken } from "./github.ts";
import { iramako } from "./repositories.ts";

const decode = (s: string) => atob(s.replaceAll("-", "+").replaceAll("_", "/"));
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const credentials = {
  GITHUB_APP_ID: "123",
  GITHUB_APP_PRIVATE_KEY: keys.privateKey.export({ format: "pem", type: "pkcs1" }).toString(),
};
const installation = {
  id: 42,
  account: { login: "hasparus" },
  repository_selection: "selected",
  suspended_at: null,
};

test("one signed exchange per renewal, scoped to Iramako", async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now });
  let issued = 0;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    const auth = new Headers(init.headers).get("Authorization") ?? "";
    const [header = "", payload = "", signature = ""] = auth.slice(7).split(".");
    assert.equal(init.redirect, "error");
    assert.ok(
      verify(
        "RSA-SHA256",
        new TextEncoder().encode(header + "." + payload),
        keys.publicKey,
        Uint8Array.from(decode(signature), (c) => c.codePointAt(0) ?? 0),
      ),
    );
    const seconds = Math.floor(Date.now() / 1000);
    assert.deepEqual(JSON.parse(decode(payload)), {
      iss: "123",
      iat: seconds - 60,
      exp: seconds + 540,
    });
    if (url === "https://api.github.com/repos/hasparus/iramako/installation")
      return Response.json(installation);
    assert.equal(url, "https://api.github.com/app/installations/42/access_tokens");
    assert.deepEqual(JSON.parse(z.string().parse(init.body)), {
      repositories: ["iramako"],
      permissions: {
        contents: "write",
        pull_requests: "write",
        checks: "read",
        statuses: "read",
        deployments: "read",
      },
    });
    return Response.json({
      token: "test-" + ++issued,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    });
  });
  const get = installationToken(async () => issue(credentials, iramako));
  assert.deepEqual(await Promise.all([get(), get()]), ["test-1", "test-1"]);
  t.mock.timers.tick(3_539_000);
  assert.equal(await get(), "test-1");
  t.mock.timers.tick(1000);
  assert.equal(await get(), "test-2");
  assert.equal(await get("test-1"), "test-2");
  assert.equal(await get("test-2"), "test-3");
});

test("reject broad, suspended or foreign installations before token issuance", async (t) => {
  const get = installationToken(async () => issue(credentials, iramako));
  let installed = installation;
  const mock = t.mock.method(globalThis, "fetch", () => Response.json(installed));
  for (const override of [
    { repository_selection: "all" },
    { account: { login: "someone" } },
    { suspended_at: "2026" },
  ]) {
    installed = Object.assign({}, installation, override);
    await assert.rejects(get());
  }
  assert.equal(mock.mock.callCount(), 3);
});

test("retry once on revoked credentials, never on a permission denial", async (t) => {
  const seen: string[] = [];
  let status = 401;
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    seen.push(new Headers(init.headers).get("Authorization") ?? "");
    return new Response(null, { status });
  });
  const git = github(async (invalid) => (invalid ? "fresh" : "original"));
  await assert.rejects(git.snapshot(), /GitHub 401/);
  status = 403;
  await assert.rejects(git.snapshot(), /GitHub 403/);
  assert.deepEqual(seen, ["Bearer original", "Bearer fresh", "Bearer original"]);
});

test("separate agents never share credentials even within one installation", async (t) => {
  const other = { owner: "hasparus", name: "second-fixture" };
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (url.endsWith("/installation")) return Response.json(installation);
    const scope = z
      .object({ repositories: z.tuple([z.string()]) })
      .parse(JSON.parse(z.string().parse(init.body)));
    return Response.json({
      token: scope.repositories[0],
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    });
  });
  const a = installationToken(async () => issue(credentials, iramako));
  const b = installationToken(async () => issue(credentials, other));
  assert.deepEqual(await Promise.all([a(), b(), a()]), ["iramako", "second-fixture", "iramako"]);
});
