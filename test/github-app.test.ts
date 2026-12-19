import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { z } from "zod";

import { issue } from "../src/github-app.ts";
import { github, installationToken } from "../src/github.ts";
import { selectedRepository } from "../src/repositories.ts";

const iramako = selectedRepository("hasparus/iramako");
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
    assert.equal(init.redirect, "manual");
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
  const git = github("hasparus/iramako", async (invalid) => (invalid ? "fresh" : "original"));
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

test("repository selection defaults to the first grant and rejects out-of-scope targets", () => {
  const grants = "example/site, example/blog";
  assert.deepEqual(selectedRepository(grants), { owner: "example", name: "site" });
  assert.deepEqual(selectedRepository(grants, "example/blog"), { owner: "example", name: "blog" });
  for (const target of [
    "another/site",
    "example/other",
    "example/site/../blog",
    "",
    "example/site?",
  ]) {
    assert.throws(() => selectedRepository(grants, target));
  }
  for (const invalid of ["", "example/..", "example/.", "owner/foo/bar", "example/site#"]) {
    assert.throws(() => selectedRepository(invalid));
  }
});

test("secondary grants request exactly one repository and reject targets outside the list", async (t) => {
  const grants = "hasparus/first,hasparus/second";
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    requests.push(url);
    if (url.endsWith("/installation")) return Response.json(installation);
    z.object({ repositories: z.tuple([z.literal("second")]) }).parse(
      JSON.parse(z.string().parse(init.body)),
    );
    return Response.json({
      token: "second",
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    });
  });
  assert.throws(() => selectedRepository(grants, "other/second"));
  await issue(credentials, selectedRepository(grants, "hasparus/second"));
  assert.equal(requests.length, 2);
  assert.equal(requests[0], "https://api.github.com/repos/hasparus/second/installation");
});

test("a replacement installation cannot inherit an inbox grant", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", () =>
    Response.json({ ...installation, id: 100 }),
  );
  await assert.rejects(issue(credentials, iramako, 42), /Installation changed/);
  assert.equal(mock.mock.callCount(), 1);
});
