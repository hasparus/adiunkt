import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { registerLazyOAuthFlows } from "@earendil-works/pi-ai/lazy-oauth";
import { createModels } from "@earendil-works/pi-ai/models";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import assert from "node:assert/strict";
import test from "node:test";

import { checkSession, escalationReason, type Notice } from "../src/admin.ts";

const items = (n: number) => 'slug: "sku",'.repeat(n);

test("ordinary edits and category removals stay local, catastrophic losses escalate", () => {
  const before = items(10);
  for (const n of [12, 10, 9, 7, 3])
    assert.equal(escalationReason("routine", before, items(n), "home", "product"), undefined);
  for (const after of [items(2), "", null])
    assert.ok(escalationReason("routine", before, after, "home", "product"));
  assert.ok(escalationReason("routine", before, before, null, "product"));
  assert.ok(escalationReason("routine", before, before, "home", " "));
  for (const risk of ["data", "security", "catalog", "site"] as const)
    assert.ok(escalationReason(risk, before, before, "home", "product"));
});

test("only rejected OAuth renewals trigger a private, credential-free login notice", async (t) => {
  const alerts: Notice[] = [];
  const admin = "owner@example.org";
  const send = async (notice: Notice) => {
    alerts.push(notice);
  };
  registerLazyOAuthFlows();
  const credentials = new InMemoryCredentialStore();
  const models = createModels({ credentials });
  models.setProvider(openaiCodexProvider());
  let status = 503;
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: "PRIVATE" }, { status }));
  await credentials.modify("openai-codex", async () => ({
    type: "oauth",
    refresh: "PRIVATE",
    access: "PRIVATE",
    expires: 0,
  }));
  const resolve = async () => models.getAuth("openai-codex");
  assert.ok(await checkSession(async () => ({}), admin, "v1", send));
  assert.equal(await checkSession(resolve, admin, "v1", send), false);
  status = 429;
  assert.equal(await checkSession(resolve, admin, "v1", send), false);
  status = 401;
  assert.equal(alerts.length, 0);
  assert.equal(await checkSession(resolve, admin, "v1", send), false);
  assert.equal(alerts[0]?.sender, admin);
  assert.equal(alerts[0].id, "login:v1");
  assert.match(alerts[0].text, /nub run login/);
  assert.doesNotMatch(JSON.stringify(alerts), /PRIVATE/);
});
