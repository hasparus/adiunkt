import assert from "node:assert/strict";
import { test } from "node:test";

import { capturePair, geometry, matchesCapture, picture, shotKey } from "../src/shots.ts";

test("only the two validated deployments reach Browser Rendering", async () => {
  const launches: RequestInit["body"][] = [];
  const binding = {
    async fetch(_url: Request | string | URL, init?: RequestInit) {
      launches.push(init?.body);
      return new Response("", { status: 403 });
    },
  };
  let reserved = 0;
  const reserve = () => ++reserved === 1;
  const before = "https://before.vercel.app";
  const after = "https://after.vercel.app";
  await assert.rejects(
    capturePair(binding, before, after, "//other.site", "", reserve),
    /Invalid capture URL/,
  );
  await assert.rejects(
    capturePair(binding, before, "https://other.site", "/", "", reserve),
    /Invalid capture URL/,
  );
  assert.equal(await capturePair(binding, before, after, "/", "", () => false), null);
  assert.equal(launches.length, 0);
  assert.equal(reserved, 0);
  await assert.rejects(
    capturePair(binding, before, after, "/", "", reserve),
    /Unable to create new browser/,
  );
  assert.deepEqual(launches, [
    JSON.stringify({ guardrails: { allowedDomains: ["before.vercel.app", "after.vercel.app"] } }),
  ]);
});

test("missing pictures never fall back to another revision or side", async () => {
  const head = "b".repeat(40);
  const keys: string[] = [];
  const bucket = {
    async get(key: string) {
      keys.push(key);
      return null;
    },
  };
  await assert.rejects(picture(bucket, "../other", "before"), /Invalid version/);
  assert.equal((await picture(bucket, head, "after")).status, 404);
  assert.deepEqual(keys, [shotKey(head, "after")]);
  assert.notEqual(shotKey(head, "before"), shotKey(head, "after"));
});

test("captures distinguish missing and updated Open Graph descriptions", () => {
  const page = { focused: true, width: 390, text: "UNO", brokenImages: 0 };
  for (const ogDescription of [null, "Botaniczna woda toaletowa"]) {
    assert.equal(geometry.parse({ ...page, ogDescription }).ogDescription, ogDescription);
  }
});

test("a redirect to a different page cannot stand in for the requested product", () => {
  const origin = "https://after.vercel.app";
  const product = origin + "/produkty/uno";
  assert.ok(matchesCapture(product, product + "/"));
  assert.ok(matchesCapture(product, product + "#opis"));
  assert.ok(!matchesCapture(product, origin + "/"));
  assert.ok(!matchesCapture(product, product + "?login"));
  assert.ok(!matchesCapture(product, "https://other.vercel.app/produkty/uno"));
});
